import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { planBatch, planChange, listMembers } from './members.js';
import { overlay, payload, restore, stage } from '../assets/group-admin/drafts.js';
import { githubRepo } from './github.js';
import worker from './worker.js';

const group = 'Fei Gao';
const other = 'Yanjun Cao';
const profile = {
  version: 'abc', name: 'Demo Student', chinese: '测试同学',
  advisor: group, role: 'Master', bio: 'Robotics', email: 'demo@example.org', homepage: 'https://example.org/',
};
const add = { ...profile, action: 'add' };
const empty = { version: 'abc', rows: [] };
const asSnapshot = ({ id, files }) => ({ ...empty, rows: [{ id, source: files.get('_index.md').toString() }] });
const existing = asSnapshot(planChange(empty, group, add));
const action = name => ({ action: name, id: profile.name, version: 'abc' });

test('new profile, contacts and degree edits round trip', () => {
  const [member] = listMembers(existing, group);
  assert.equal(member.email, add.email);
  assert.equal(member.homepage, add.homepage);
  assert.equal(member.chinese, add.chinese);
  const changed = planChange(existing, group, { ...profile, ...action('edit'), role: 'Ph.D. student', email: '' });
  const [edited] = listMembers(asSnapshot(changed), group);
  assert.equal(edited.role, 'Ph.D. student');
  assert.equal(edited.email, '');
  assert.equal(edited.homepage, add.homepage);
});

test('only the owner can transfer, and archived records retain their original access scope', () => {
  assert.deepEqual(listMembers(existing, other), []);
  for (const op of ['edit', 'archive', 'restore', 'delete']) {
    assert.throws(() => planChange(existing, other, { ...profile, ...action(op), advisor: other }), { status: 403 });
  }
  const transfer = { ...profile, ...action('edit'), advisor: other };
  assert.throws(() => planChange(existing, group, transfer), { status: 403 });
  assert.throws(() => planChange(empty, other, add), { status: 403 });
  const moved = asSnapshot(planChange(existing, '*', transfer));
  assert.equal(listMembers(moved, other).length, 1);
  assert.throws(() => planChange(existing, group, action('delete')), { status: 400 });
  const archived = asSnapshot(planChange(existing, group, action('archive')));
  assert.doesNotMatch(archived.rows[0].source, /^advisor:/m);
  assert.equal(listMembers(archived, group)[0].archived, true);
  assert.throws(() => planChange(archived, other, action('delete')), { status: 403 });
  const restored = asSnapshot(planChange(archived, group, action('restore')));
  assert.deepEqual(listMembers(restored, group), listMembers(existing, group));
  assert.equal(planChange(archived, group, action('delete')).files.get('_index.md'), null);
});

test('graduation is editable with the degree and preserves membership, photos and access when restored', () => {
  const input = { ...profile, ...action('edit'), role: 'Ph.D. student', archived: true };
  const source = existing.rows[0].source.replace('- Grad Students', '- Grad Students\n  - Volunteers') + '\nBiography\n';
  const snapshot = { ...empty, rows: [{ id: profile.name, source, avatar: 'avatar.jpg' }] };
  const change = planChange(snapshot, group, input);
  assert.deepEqual([...change.files.keys()], ['_index.md']);
  const graduated = asSnapshot(change);
  assert.match(graduated.rows[0].source, /^role: Alumni$/m);
  assert.doesNotMatch(graduated.rows[0].source, /^advisor:|Grad Students/m);
  assert.match(graduated.rows[0].source, /Volunteers/);
  const [student] = listMembers(graduated, group);
  assert.equal(student.archived, true);
  assert.equal(student.role, input.role);
  assert.equal(student.advisor, group);
  assert.deepEqual(listMembers(graduated, other), []);
  assert.throws(() => planChange(graduated, other, { ...input, advisor: other, archived: false }), { status: 403 });
  assert.throws(() => planChange(graduated, group, { ...input, advisor: other }), { status: 403 });
  assert.throws(() => planChange(existing, group, { ...input, archived: 'false' }), { status: 400 });
  const update = { ...profile, ...action('edit'), bio: 'Edited after graduation' };
  const edited = asSnapshot(planChange(graduated, group, update));
  assert.equal(listMembers(edited, group)[0].archived, true);
  const restored = asSnapshot(planChange(edited, group, { ...update, archived: false }));
  assert.doesNotMatch(restored.rows[0].source, /alumni_(role|advisor)|Alumni/);
  assert.match(restored.rows[0].source, /Volunteers/);
  assert.match(restored.rows[0].source, /Biography/);
  assert.deepEqual(listMembers(restored, group)[0], { ...listMembers(existing, group)[0], bio: update.bio });
});

test('YAML comments, other social links, and Markdown body survive an edit', () => {
  const id = profile.name;
  const source = existing.rows[0].source.replace('title:', '# Display name\ntitle:')
    .replace('social:', 'social:\n  - icon: github\n    link: https://github.com/example') + '\n**Biography**\n';
  const snapshot = { ...empty, rows: [{ id, source }] };
  const [member] = listMembers(snapshot, '*');
  const edit = planChange(snapshot, '*', { ...member, ...action('edit'), id, bio: 'New biography', photo: undefined });
  const result = edit.files.get('_index.md').toString();
  assert.match(result, /# Display name/);
  assert.match(result, /icon: github/);
  assert.equal(result.split('\n---\n').at(-1), source.split('\n---\n').at(-1));
  assert.equal(listMembers(asSnapshot(edit), '*')[0].bio, 'New biography');
});

test('protects other profiles and rejects invalid paths, unsafe links, bad images, and stale saves', () => {
  const reserved = { ...empty, rows: [{ id: 'Chao Xu' }, ...existing.rows] };
  for (const name of ['../abc', 'chao-xu', 'Demo Student', 'A/B', 'A\nB']) {
    assert.throws(() => planChange(reserved, group, { ...add, name }));
  }
  assert.throws(() => planChange(reserved, '*', { ...action('archive'), id: 'Chao Xu' }), { status: 404 });
  assert.throws(() => planChange(empty, group, { ...add, homepage: 'javascript:alert(1)' }), { status: 400 });
  assert.throws(() => planChange(empty, group, { ...add, photo: 'broken' }), { status: 400 });
  assert.throws(() => planChange(empty, group, { ...add, version: 'old' }), { status: 409 });
});

test('a draft combines repeated edits, preserves photo edits and cancels reversals', () => {
  const members = listMembers(existing, group);
  const [original] = members;
  const id = original.id;
  const photo = 'data:image/jpeg;base64,abcd';
  const changed = { ...original, photo, role: 'Ph.D. student' };
  let drafts = stage(members, new Map(), [[id, changed]]);
  const graduate = { ...overlay(members, drafts)[0], archived: true };
  const added = { ...original, name: 'New Student', id: '+temp' };
  drafts = stage(members, drafts, [[id, graduate], [added.id, added]]);
  const saved = JSON.parse(JSON.stringify([...drafts]));
  const restored = restore(members, saved);
  assert.equal(overlay(members, restored).length, 2);
  const { changes } = payload('abc', restored);
  assert.deepEqual(changes.map(c => c.action), ['edit', 'add']);
  assert.equal(changes[0].photo, 'abcd');
  assert.equal(changes[0].archived, true);
  assert.equal(changes[0].role, 'Ph.D. student');
  assert.ok(!('id' in changes[1]));
  assert.equal(stage(members, restored, [[id, original], [added.id, null]]).size, 0);
  const conflict = restore([{ ...original, revision: 'other' }], saved);
  assert.equal(conflict.get(id).conflict, true);
  assert.throws(() => stage(members, conflict, [[id, original]]));
  const moved = stage(members, new Map(), [[id, { ...original, archived: true }]]);
  assert.deepEqual(payload('abc', moved).changes, [{ id, action: 'archive' }]);
  assert.equal(stage(members, moved, [[id, original]]).size, 0);
});

test('batch rejects stale, oversized, repeated, conflicting, invalid or unauthorized entries', () => {
  const valid = { ...add, name: 'First Student' };
  const plan = changes => planBatch(existing, group, { version: 'abc', changes });
  for (const changes of [[], [null], Array(101).fill(valid)]) {
    assert.throws(() => plan(changes), { status: 400 });
  }
  assert.throws(() => planBatch(existing, group, { version: 'old', changes: [valid] }), { status: 409 });
  assert.throws(() => plan([action('archive'), action('archive')]), { status: 409 });
  assert.throws(() => plan([valid, { ...valid, name: 'First-Student' }]), { status: 409 });
  assert.throws(() => plan([valid, { ...valid, ...action('edit') }]), { status: 409 });
  assert.throws(() => plan([valid, { ...profile, ...action('edit'), advisor: other }]), { status: 403 });
  assert.throws(() => plan([valid, { ...add, name: 'Invalid Student', photo: 'broken' }]), { status: 400 });
  const batch = plan([valid, action('archive')]);
  assert.equal(batch.changes.length, 2);
  assert.ok(listMembers(asSnapshot(batch.changes[1]), group)[0].archived);
});

test('GitHub opens one review with one version-checked commit for multiple profiles and photos', async t => {
  const source = existing.rows[0].source;
  let submitted, head;
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    if (url === 'https://api.github.com/repos/test/site/git/refs') {
      assert.equal(body.sha, 'abc');
      assert.match(body.ref, /^refs\/heads\/codex\/group-/);
      head = body.ref.slice('refs/heads/'.length);
      return Response.json({ ref: body.ref });
    }
    if (url === 'https://api.github.com/repos/test/site/pulls') {
      assert.equal(body.base, 'main');
      assert.equal(body.head, head);
      assert.equal(submitted.branch.branchName, head);
      assert.match(body.body, /edit Demo Student/);
      assert.match(body.body, /add New Student/);
      return Response.json({ number: 42 });
    }
    assert.equal(url, 'https://api.github.com/graphql');
    const { change } = body.variables;
    if (change) {
      submitted = change;
      return Response.json({ data: { createCommitOnBranch: { commit: { oid: 'def' } } } });
    }
    const entries = [{ name: profile.name, object: { entries: [
      { name: '_index.md', object: { text: source } }, { name: 'avatar.png' },
    ] } }];
    const target = { oid: 'abc', file: { object: { entries } } };
    return Response.json({ data: { repository: { ref: { target } } } });
  });
  const repo = githubRepo({ REPOSITORY: 'test/site' }, 'test');
  const image = jpeg.encode({ width: 32, height: 32, data: Buffer.alloc(32 * 32 * 4, 170) }).data;
  const edit = { ...profile, ...action('edit'), photo: image.toString('base64') };
  const change = planBatch(await repo.read(), group, { version: 'abc', changes: [edit, { ...add, name: 'New Student' }] });
  const pull = await repo.commit(change);
  assert.equal(calls.mock.callCount(), 4); // snapshot, branch, commit, PR
  assert.deepEqual(pull, { number: 42, url: 'https://github.com/test/site/pull/42' });
  assert.equal(submitted.expectedHeadOid, 'abc');
  assert.deepEqual(submitted.fileChanges.deletions, [{ path: 'content/authors/Demo Student/avatar.png' }]);
  assert.equal(submitted.fileChanges.additions.length, 3);
  assert.equal(submitted.fileChanges.additions[2].path, 'content/authors/New Student/_index.md');
  assert.equal(submitted.fileChanges.additions[0].contents, edit.photo);
});

test('production has no demo sign-in and rejects invalid OAuth state and cross-origin writes', async () => {
  const url = 'https://admin.example.com';
  const call = (path, options) => worker.fetch(new Request(url + path, options), { OWNER_IDS: '1' });
  const session = await (await call('/api/session')).json();
  assert.equal(session.preview, false);
  assert.deepEqual(session.accounts, []);
  const post = { method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: '{"id":"1"}' };
  assert.equal((await call('/api/preview-login', post)).status, 401);
  assert.equal((await call('/api/members')).status, 401);
  assert.equal((await call('/api/members', { ...post, headers: { Origin: 'https://elsewhere.example' } })).status, 403);
  const callback = await call('/auth/callback?code=test&state=fake');
  assert.equal(callback.headers.get('location'), '/?error=login');
});
