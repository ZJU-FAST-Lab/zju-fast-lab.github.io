// This entry point is never bundled into the Worker. All changes, including
// uploaded photos, stay in a temporary copy of the Hugo site.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { api, failure, security } from './api.js';
import { check, findAvatar, groups, listMembers } from './members.js';
import { hashPassword, passwordAccounts } from './passwords.js';

const passwordMode = process.argv.includes('--password');
const port = Number(process.env.PORT || (passwordMode ? 8788 : 8787));
const host = '127.0.0.1:' + port;
const root = mkdtempSync(join(tmpdir(), 'fastlab-preview-'));
const authors = join(root, 'content/authors');
const original = resolve(import.meta.dirname, '..');
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(join(import.meta.dirname, 'schema.sql'), 'utf8'));
// Match the subset of D1 used for sessions and administrator assignments.
const storage = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      all: () => ({ results: stmt.all() }),
      bind: (...args) => ({ first: () => stmt.get(...args), run: () => stmt.run(...args) }),
    };
  },
};
const auth = security(storage, ['1'], true, passwordMode ? passwordAccounts(storage) : null);

const owner = { id: '1', login: 'lab-admin', advisor: '*' };
const identities = new Map([[owner.login, owner]]);
const lookup = login => {
  login = login.toLowerCase();
  if (!identities.has(login)) identities.set(login, { id: String(identities.size + 1), login });
  return identities.get(login);
};
process.on('exit', () => rmSync(root, { force: true, recursive: true }));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit());

if (passwordMode) {
  // Local-only credentials. Keep them outside Hugo's public output.
  const file = join(root, 'preview-accounts.txt');
  const info = ['FAST Lab 本机试用账号（重启后失效，请勿复用真实密码）', '管理范围\t账号\t初始密码'];
  for (const advisor of ['*', ...Object.keys(groups)]) {
    const login = advisor === '*' ? 'lab-admin' : advisor.toLowerCase().replace(' ', '-');
    const password = randomBytes(12).toString('base64url');
    db.prepare('INSERT INTO lab_accounts (id, login, advisor, password_hash) VALUES (?, ?, ?, ?)')
      .run(crypto.randomUUID(), login, advisor, await hashPassword(password));
    info.push([groups[advisor] || '超级管理员', login, password].join('\t'));
  }
  writeFileSync(file, info.join('\n') + '\n', { mode: 0o600 });
  console.log('体验账号文件 ' + file);
} else {
  for (const advisor of Object.keys(groups)) {
    await auth.grant(lookup(advisor.toLowerCase().replace(' ', '-')), advisor);
  }
}

for (const path of ['assets', 'config', 'content', 'layouts', 'static', 'go.mod', 'go.sum', 'resources']) {
  const src = join(original, path);
  if (existsSync(src)) cpSync(src, join(root, path), {
    recursive: true, dereference: true,
    filter: file => file !== join(original, 'content/authors/Template'),
  });
}

let version = 0;
let output;
function build() {
  const next = join(root, 'public-' + (version + 1));
  execFileSync('hugo', ['--baseURL', 'http://' + host + '/', '--destination', next], {
    cwd: root, env: { ...process.env, HUGO_PARAMS_GROUPADMIN: '/admin/group/' }, stdio: 'inherit',
  });
  if (output) rmSync(output, { recursive: true });
  output = next;
  version++;
}

const repository = {
  read() {
    const rows = readdirSync(authors, { withFileTypes: true }).map(entry => {
      const id = entry.name;
      const dir = join(authors, id);
      const profile = join(dir, '_index.md');
      if (!entry.isDirectory() || !existsSync(profile)) return { id };
      const avatar = findAvatar(readdirSync(dir));
      const photo = avatar && '/api/photo/' + encodeURIComponent(id) + '?v=' + version;
      const source = readFileSync(profile, 'utf8');
      const hash = createHash('sha256').update(source);
      if (avatar) hash.update(readFileSync(join(dir, avatar)));
      return { id, avatar, photo, source, revision: hash.digest('hex') };
    });
    return { version, rows };
  },
  commit(batch) {
    check(version === batch.version, '名单已更新，请刷新后重试。', 409);
    const backup = join(root, 'backup-' + crypto.randomUUID());
    const dirs = batch.changes.map(({ id }) => [join(authors, id), join(backup, id)]);
    for (const [dir, copy] of dirs) {
      if (existsSync(dir)) cpSync(dir, copy, { recursive: true });
    }
    try {
      for (const { id, files } of batch.changes) {
        const dir = join(authors, id);
        mkdirSync(dir, { recursive: true });
        for (const [name, bytes] of files) {
          if (bytes === null) rmSync(join(dir, name));
          else writeFileSync(join(dir, name), bytes);
        }
        if (!readdirSync(dir).length) rmSync(dir, { recursive: true });
      }
      build();
    } catch (err) {
      for (const [dir, copy] of dirs) {
        rmSync(dir, { force: true, recursive: true });
        if (existsSync(copy)) cpSync(copy, dir, { recursive: true });
      }
      rmSync(join(root, 'public-' + (version + 1)), { force: true, recursive: true });
      throw err;
    } finally {
      rmSync(backup, { force: true, recursive: true });
    }
  },
};

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
  '.pdf': 'application/pdf', '.xml': 'application/xml', '.gif': 'image/gif', '.mp4': 'video/mp4',
};
function file(path) {
  return new Response(readFileSync(path), { headers: {
    'Content-Type': types[extname(path).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store',
  } });
}
async function handle(req) {
  check([host, 'localhost:' + port].includes(req.headers.host), '只允许本机访问。', 403);
  const url = new URL(req.url, 'http://' + req.headers.host);
  check(url.host === req.headers.host, '请求地址无效。');
  const path = decodeURIComponent(url.pathname);
  if (path.startsWith('/api/')) {
    const request = new Request(url, {
      method: req.method, headers: req.headers, body: req.method === 'POST' ? req : undefined, duplex: 'half',
    });
    if (path.startsWith('/api/photo/')) {
      const user = await auth.current(request);
      check(user, '请登录。', 401);
      const row = repository.read().rows.find(item => item.id === path.slice('/api/photo/'.length));
      check(row?.avatar && listMembers({ rows: [row] }, user.access).length, '找不到照片。', 404);
      return file(join(authors, row.id, row.avatar));
    }
    return api(request, {
      auth, repository: () => repository, lookup,
      demoAccounts: async () => [owner, ...await auth.grants()],
    });
  }
  let target = resolve(output, '.' + path);
  check(target.startsWith(output + '/') || target === output, '地址无效。');
  if (existsSync(target) && statSync(target).isDirectory()) {
    if (!path.endsWith('/')) return Response.redirect(url.href.split('?')[0] + '/');
    target = join(target, 'index.html');
  }
  check(existsSync(target), '页面不存在。', 404);
  return file(target);
}
build();
createServer(async (req, res) => {
  const response = await handle(req).catch(failure);
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log('FAST Lab 预览 http://' + host + '/admin/group/'));
