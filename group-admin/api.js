import { check, groups, listMembers, planBatch, Problem } from './members.js';

const json = (value, headers = {}) => Response.json(value, { headers: { 'Cache-Control': 'no-store', ...headers } });
const lifetime = 8 * 3600;

export function cookie(request, name) {
  return request.headers.get('Cookie')?.split(/;\s*/).find(part => part.startsWith(name + '='))?.slice(name.length + 1);
}

export function security(store, owners, preview = false, passwords = null) {
  const key = (preview ? 'fastlab-preview' : '__Host-fastlab') + (passwords ? '-password' : '');
  const attributes = '; HttpOnly; SameSite=Lax; Path=/' + (preview ? '' : '; Secure');
  const query = (sql, ...args) => store.prepare(sql).bind(...args);
  const grants = async () => (await store.prepare('SELECT id, login, advisor FROM grants ORDER BY login').all()).results;
  async function account(user) {
    if (!user) return null;
    const { id, login } = user;
    const access = passwords ? await passwords.access(id) :
      owners.includes(id) ? '*' : (await query('SELECT advisor FROM grants WHERE id=?', id).first())?.advisor;
    if (access !== '*' && !Object.hasOwn(groups, access)) return null;
    return { id, login, access };
  }
  return {
    grants, passwords, preview,
    async grant(user, advisor) {
      check(!owners.includes(user.id), '超级管理员的身份由服务配置管理。');
      check(typeof advisor === 'string' && Object.hasOwn(groups, advisor), '请选择导师。');
      await query('INSERT OR REPLACE INTO grants (id, login, advisor) VALUES (?, ?, ?)', user.id, user.login, advisor).run();
    },
    async revoke(id) {
      await query('DELETE FROM grants WHERE id=?', id).run();
      await query('DELETE FROM sessions WHERE id=?', id).run();
    },
    async login(user) {
      check(await account(user), '此账号没有管理权限。', 403);
      const token = crypto.randomUUID();
      await query('DELETE FROM sessions WHERE expires<=?', Date.now()).run();
      await query('INSERT INTO sessions VALUES (?, ?, ?, ?)', token, user.id, user.login, Date.now() + lifetime * 1000).run();
      return key + '=' + token + '; Max-Age=' + lifetime + attributes;
    },
    async current(request) {
      const token = cookie(request, key);
      if (!token) return null;
      return account(await query('SELECT id, login FROM sessions WHERE token=? AND expires>?', token, Date.now()).first());
    },
    async logout(request) {
      await query('DELETE FROM sessions WHERE token=?', cookie(request, key) || '').run();
      return json({}, { 'Set-Cookie': key + '=; Max-Age=0' + attributes });
    },
  };
}

async function body(request, limit) {
  check(request.headers.get('Origin') === new URL(request.url).origin, '请求来源不匹配。', 403);
  check(request.headers.get('Content-Type') === 'application/json', '请求格式有误。');
  check(Number(request.headers.get('Content-Length')) <= limit, '上传内容过大。', 413);
  const bytes = await request.arrayBuffer();
  check(bytes.byteLength <= limit, '上传内容过大。', 413);
  const input = await new Response(bytes).json().catch(() => null);
  check(input && typeof input === 'object' && !Array.isArray(input), '请求内容有误。');
  return input;
}

export async function api(request, { auth, repository, lookup, demoAccounts }) {
  const { pathname } = new URL(request.url);
  const post = request.method === 'POST';
  check(post || request.method === 'GET', '不支持此方法。', 405);
  const input = post && await body(request, pathname === '/api/members' ? 4 * 1024 * 1024 : 1200000);
  const user = await auth.current(request);
  const passwords = auth.passwords;
  const ip = auth.preview ? 'local' : request.headers.get('CF-Connecting-IP') || 'unknown';
  if (pathname === '/api/session' && !post) {
    return json({ user, groups, preview: auth.preview, passwordLogin: !!passwords,
      accounts: !passwords && demoAccounts && !user ? await demoAccounts() : [] });
  }
  if (post && pathname === '/api/login' && passwords) {
    const identity = await passwords.authenticate(input, ip);
    return json({}, { 'Set-Cookie': await auth.login(identity) });
  }
  if (post && pathname === '/api/preview-login' && demoAccounts && !passwords) {
    const identity = (await demoAccounts()).find(item => item.id === input.id);
    check(identity, '该演示身份已失效。', 403);
    return json({}, { 'Set-Cookie': await auth.login(identity) });
  }
  if (post && pathname === '/api/logout') return auth.logout(request);
  check(user, '登录已过期或权限已变更，请重新登录。', 401);

  if (post && pathname === '/api/password' && passwords) {
    await passwords.change(user, input, ip);
    return auth.logout(request);
  }
  if (pathname === '/api/access') {
    check(user.access === '*', '只有超级管理员可以管理权限。', 403);
    if (passwords) {
      if (post) await passwords.manage(input);
      return json(await passwords.list());
    }
    if (post) {
      if (input.action === 'grant') {
        check(typeof input.login === 'string' && /^[a-z\d][a-z\d-]{0,38}$/i.test(input.login), 'GitHub 用户名格式有误。');
        await auth.grant(await lookup(input.login), input.advisor);
      } else {
        check(input.action === 'revoke' && /^\d+$/.test(input.id), '授权信息有误。');
        await auth.revoke(input.id);
      }
    }
    return json(await auth.grants());
  }
  if (pathname === '/api/members') {
    const repo = await repository();
    const snapshot = await repo.read();
    if (post) {
      const batch = planBatch(snapshot, user.access, input);
      const pull = await repo.commit(batch);
      return json({ ids: batch.changes.map(change => change.id), pull });
    }
    return json({ version: snapshot.version, members: listMembers(snapshot, user.access) });
  }
  throw new Problem(404, '接口不存在。');
}

export function failure(error) {
  if (!(error instanceof Problem)) console.error(error);
  return Response.json({ error: error instanceof Problem ? error.message : '服务暂时不可用，请刷新后重试。' },
    { status: error.status || 500, headers: { 'Cache-Control': 'no-store' } });
}
