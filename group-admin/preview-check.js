// End-to-end check in a separate temporary preview. Never use the user's
// interactive session or a production URL.
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { readFileSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import jpeg from 'jpeg-js';

const port = 15000 + Math.floor(Math.random() * 20000);
const url = 'http://127.0.0.1:' + port;
const passwordMode = process.argv.includes('--password');
const server = spawn(process.execPath, passwordMode ? ['preview.js', '--password'] : ['preview.js'], {
  cwd: import.meta.dirname, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout });
const timeout = setTimeout(() => server.kill(), 90000);

function client() {
  let cookie = '';
  return async (path, payload, status = 200) => {
    const response = await fetch(url + '/api/' + path, {
      method: payload ? 'POST' : 'GET',
      headers: { Origin: url, Cookie: cookie, 'Content-Type': 'application/json' },
      body: payload && JSON.stringify(payload),
    });
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error || response.status));
    if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0];
    return data;
  };
}
const page = async path => (await fetch(url + path)).text();
async function verifyPasswords(file) {
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal((await fetch(url + '/preview-accounts.txt')).status, 404);
  const initial = readFileSync(file, 'utf8').trim().split('\n').slice(2).map(line => {
    const [, login, password] = line.split('\t');
    return { login, password };
  });
  assert.equal(initial.length, 5);
  const owner = client();
  const session = await owner('session');
  assert.equal(session.passwordLogin, true);
  assert.deepEqual(session.accounts, []);
  await owner('preview-login', { id: '1' }, 401);
  await owner('login', { login: 'lab-admin', password: 'wrong-password' }, 401);
  await owner('login', initial[0]);
  assert.equal((await owner('session')).user.access, '*');
  const all = (await owner('members')).members;
  for (const account of initial.slice(1)) {
    const admin = client();
    await admin('login', account);
    const { user } = await admin('session');
    assert.equal(user.access.toLowerCase().replace(' ', '-'), account.login);
    assert.deepEqual((await admin('members')).members, all.filter(m => m.advisor === user.access));
    await admin('access', undefined, 403);
    await admin('logout', {});
    await admin('members', undefined, 401);
  }
  const login = 'temp-junior';
  const secret = () => randomBytes(16).toString('base64url');
  const password = secret();
  const create = { action: 'create', login, password, advisor: 'Yanjun Cao' };
  await owner('access', { ...create, advisor: '*' }, 400);
  await owner('access', { ...create, login: 'lab-admin' }, 400);
  const grants = await owner('access', create);
  assert.ok(!JSON.stringify(grants).includes(password));
  await owner('access', create, 409);
  const admin = client();
  const other = client();
  await admin('login', { login, password });
  await other('login', { login, password });
  const next = secret();
  await admin('password', { current: 'wrong-password', password: next }, 401);
  await admin('password', { current: password, password: next });
  await other('members', undefined, 401);
  await admin('login', { login, password }, 401);
  await admin('login', { login, password: next });
  const id = (await owner('access')).find(a => a.login === login).id;
  const reset = secret();
  const updated = await owner('access', { action: 'reset', id, password: reset });
  await admin('members', undefined, 401);
  await admin('login', { login, password: next }, 401);
  await admin('login', { login, password: reset });
  await owner('access', { action: 'revoke', id: updated.find(a => a.login === login).id });
  await admin('members', undefined, 401);
  await admin('login', { login, password: reset }, 401);
  console.log('Passed: five isolated lab accounts, secret file, login, logout, creation, change, reset, revocation and invalidated sessions.');
}
async function verify() {
  const owner = client();
  const group = client();
  const { accounts } = await owner('session');
  await owner('preview-login', { id: accounts.find(a => a.advisor === '*').id });
  await group('preview-login', { id: accounts.find(a => a.advisor === 'Yanjun Cao').id });
  const { members, version } = await owner('members');
  const local = (await group('members')).members;
  assert.ok(local.every(m => m.advisor === 'Yanjun Cao'));
  const outside = members.find(m => m.advisor === 'Fei Gao');
  await group('members', { action: 'archive', version, id: outside.id }, 400);
  await group('access', undefined, 403);

  const image = jpeg.encode({ width: 48, height: 48, data: Buffer.alloc(48 * 48 * 4, 210) }).data;
  const profile = { name: 'Example Testmember', chinese: '临时样例', role: 'Master', advisor: 'Yanjun Cao',
    bio: 'Local check', email: 'test@example.com', homepage: 'https://example.com', photo: image.toString('base64') };
  const submit = (version, ...changes) => group('members', { version, changes });
  const create = { ...profile, action: 'add' };
  const second = { ...create, name: 'Second Testmember', chinese: '第二样例', photo: undefined };
  await group('members', { version, changes: [create, { action: 'archive', id: outside.id }] }, 403);
  assert.deepEqual(await owner('members'), { version, members });
  const { ids: [id, secondId] } = await submit(version, create, second);
  const saved = await group('members');
  assert.equal(saved.version, version + 1);
  assert.ok((await page('/people/')).includes(second.chinese));
  const entry = saved.members.find(m => m.id === id);
  assert.ok(entry.photo);
  assert.ok((await page('/people/')).includes(profile.chinese));
  assert.ok((await page('/author/yanjun-cao-曹燕军/')).includes(profile.chinese));
  await owner('members', { version, changes: [{ action: 'archive', id }] }, 409);
  const edit = { ...profile, action: 'edit', id, photo: undefined, role: 'Ph.D. student' };
  await submit(saved.version, { ...edit, archived: true }, { action: 'archive', id: secondId });
  assert.ok(!(await page('/people/')).includes(profile.chinese));
  assert.ok(!(await page('/author/yanjun-cao-曹燕军/')).includes(profile.chinese));
  const graduated = await group('members');
  assert.equal(graduated.version, saved.version + 1);
  assert.ok(!(await page('/people/')).includes(second.chinese));
  const alum = graduated.members.find(m => m.id === id);
  assert.ok(alum.archived && alum.photo);
  assert.equal(alum.role, edit.role);
  await submit(graduated.version, { ...edit, archived: false }, { action: 'delete', id: secondId });
  assert.ok((await page('/people/')).includes(profile.chinese));
  assert.ok((await page('/author/yanjun-cao-曹燕军/')).includes(profile.chinese));
  await submit((await group('members')).version, { action: 'archive', id });
  await submit((await group('members')).version, { action: 'delete', id });
  assert.equal((await owner('members')).members.length, members.length);
  const grant = { action: 'grant', login: 'example-admin', advisor: 'Chao Xu' };
  const assigned = (await owner('access', grant)).find(a => a.login === grant.login);
  await group('preview-login', { id: assigned.id });
  assert.equal((await group('session')).user.access, grant.advisor);
  await owner('access', { action: 'revoke', id: assigned.id });
  await group('members', undefined, 401);
  console.log('Passed: isolated Hugo preview, group and Team, photo, access control, conflict and revocation.');
}

try {
  let ready = false;
  let accountFile;
  for await (const line of lines) {
    if (line.startsWith('体验账号文件 ')) accountFile = line.slice('体验账号文件 '.length);
    if (line.includes(url + '/admin/group/')) {
      ready = true;
      for (const path of ['/', '/people/', '/author/yanjun-cao-曹燕军/', '/publication/', '/post/', '/404.html']) {
        const html = await page(path);
        const footer = html.match(/<footer class="(?:fastlab|site)-footer">[\s\S]*?<\/footer>/)?.[0];
        assert.match(footer || '', /class="fastlab-admin-link" href="\/admin\/group\/"/, path);
        assert.equal(html.match(/href="\/admin\/group\/"/g)?.length, 1, path);
      }
      if (passwordMode) await verifyPasswords(accountFile);
      else await verify();
      break;
    }
  }
  assert.ok(ready, 'Preview did not start');
} finally {
  clearTimeout(timeout);
  if (server.exitCode === null && !server.signalCode) {
    server.kill();
    await once(server, 'exit');
  }
}
