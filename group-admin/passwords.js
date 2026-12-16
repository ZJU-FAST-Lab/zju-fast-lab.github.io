import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { check, groups } from './members.js';

function derive(password, salt) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 16384, r: 8, p: 5 }, (err, hash) => err ? reject(err) : resolve(hash));
  });
}

export async function hashPassword(password) {
  check(typeof password === 'string' && password.trim().length >= 12 && password.length <= 128,
    '请设置 12 至 128 位密码。');
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(password, salt)).toString('hex');
}

function username(value) {
  check(typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{2,38}$/i.test(value),
    '账号需为 3 至 39 位，可使用英文字母、数字、下划线和连字符，首位须为字母或数字。');
  return value.toLowerCase();
}

export function passwordAccounts(db) {
  const query = (sql, ...args) => db.prepare(sql).bind(...args);

  // Reserve attempts before doing expensive work, including concurrent requests.
  async function limit(key, maximum) {
    const row = await query(`INSERT INTO login_attempts VALUES (?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`,
      key, Date.now() + 5 * 60_000).first();
    check(row.attempts <= maximum, '尝试次数过多，请在 5 分钟后重试。', 429);
  }

  async function authenticate(input, ip) {
    const login = username(input.login);
    check(typeof input.password === 'string' && input.password.length <= 128, '账号或密码错误。', 401);
    await query('DELETE FROM login_attempts WHERE expires <= ?', Date.now()).run();
    await limit('ip:' + ip, 40);
    await limit('login:' + login, 6);
    const record = await query('SELECT id, password_hash FROM lab_accounts WHERE login=?', login).first();
    const [salt, hash] = record?.password_hash.split(':') || ['0'.repeat(32), '0'.repeat(64)];
    const match = timingSafeEqual(await derive(input.password, salt), Buffer.from(hash, 'hex'));
    check(match && record, '账号或密码错误。', 401);
    await query('DELETE FROM login_attempts WHERE key=?', 'login:' + login).run();
    return { id: record.id, login };
  }

  async function replacePassword(id, password) {
    const changed = await query(`UPDATE lab_accounts SET password_hash=?, id=? WHERE id=? RETURNING login`,
      await hashPassword(password), crypto.randomUUID(), id).first();
    check(changed, '账号已发生变化，请刷新后重试。', 409);
    await query('DELETE FROM sessions WHERE id=?', id).run();
    await query('DELETE FROM login_attempts WHERE key=?', 'login:' + changed.login).run();
  }

  return {
    authenticate,
    async access(id) {
      return (await query('SELECT advisor FROM lab_accounts WHERE id=?', id).first())?.advisor;
    },
    async change(user, input, ip) {
      const current = await authenticate({ login: user.login, password: input.current }, ip);
      check(user.id === current.id, '登录已失效，请重新登录。', 401);
      check(input.current !== input.password, '新密码不能与当前密码相同。');
      await replacePassword(user.id, input.password);
    },
    async manage(input) {
      if (input.action === 'create') {
        const login = username(input.login);
        check(login !== 'lab-admin' && typeof input.advisor === 'string' && Object.hasOwn(groups, input.advisor),
          '请使用普通管理员账号并选择导师。');
        const result = await query(`INSERT INTO lab_accounts (id, login, advisor, password_hash)
          VALUES (?, ?, ?, ?) ON CONFLICT(login) DO NOTHING RETURNING id`,
          crypto.randomUUID(), login, input.advisor, await hashPassword(input.password)).first();
        check(result, '该账号名已存在。', 409);
      } else if (input.action === 'reset' || input.action === 'revoke') {
        check(typeof input.id === 'string' && await query("SELECT id FROM lab_accounts WHERE id=? AND advisor<>'*'", input.id).first(),
          '未找到普通管理员账号。', 404);
        if (input.action === 'reset') await replacePassword(input.id, input.password);
        else {
          await query('DELETE FROM lab_accounts WHERE id=?', input.id).run();
          await query('DELETE FROM sessions WHERE id=?', input.id).run();
        }
      } else check(false, '不支持此操作。');
    },
    async list() {
      return (await db.prepare("SELECT id, login, advisor FROM lab_accounts WHERE advisor<>'*' ORDER BY login").all()).results;
    },
  };
}
