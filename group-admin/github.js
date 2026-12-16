import { Buffer } from 'node:buffer';
import { sign } from 'node:crypto';
import { check, findAvatar, Problem } from './members.js';

async function github(path, token, body) {
  const response = await fetch('https://api.github.com' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'User-Agent': 'FAST-Lab-Group-Admin',
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github+json',
    },
    body: body && JSON.stringify(body),
  });
  if (response.status === 404 && path.startsWith('/users/')) throw new Problem(404, '找不到该 GitHub 账号。');
  check(response.ok, 'GitHub 请求失败，请检查应用授权。', 502);
  const result = await response.json();
  if (result.errors) {
    if (result.errors.some(error => error.type === 'STALE_DATA')) throw new Problem(409, '名单有新修改，请刷新后重试。');
    throw new Problem(502, 'GitHub 操作失败，请刷新后检查分支权限及版本。');
  }
  return result;
}

export async function githubUser(token, login) {
  const user = await github(login ? '/users/' + encodeURIComponent(login) : '/user', token);
  check(user.type === 'User' && user.id && user.login, '需要使用个人 GitHub 账号。');
  return { id: String(user.id), login: user.login };
}

// Use installation credentials only on the server. The user token from OAuth
// is used once to obtain the administrator's immutable numeric GitHub ID.
export async function installationToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const encode = object => Buffer.from(JSON.stringify(object)).toString('base64url');
  const jwt = encode({ alg: 'RS256', typ: 'JWT' }) + '.' +
    encode({ iat: now - 60, exp: now + 540, iss: env.CLIENT_ID });
  const signature = sign('RSA-SHA256', Buffer.from(jwt), env.PRIVATE_KEY).toString('base64url');
  const result = await github('/app/installations/' + env.INSTALLATION_ID + '/access_tokens', jwt + '.' + signature,
    { repositories: [env.REPOSITORY.split('/')[1]], permissions: { contents: 'write', pull_requests: 'write' } });
  return result.token;
}

// Read profiles and their parent commit in one query so the permissions check
// and subsequent commit are based on exactly the same revision.
const readQuery = `query($owner: String!, $name: String!, $ref: String!) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $ref) {
      target {
        ... on Commit {
          oid
          file(path: "content/authors") {
            object { ... on Tree { entries {
              name
              object { ... on Tree { entries {
                name oid
                object { ... on Blob { text isTruncated } }
              } } }
            } } }
          }
        }
      }
    }
  }
}`;
const commitQuery = `mutation($change: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $change) { commit { oid } }
}`;

export function githubRepo(env, token) {
  const [owner, name] = env.REPOSITORY.split('/');
  const branch = env.BRANCH || 'main';
  return {
    async read() {
      const result = await github('/graphql', token, {
        query: readQuery, variables: { owner, name, ref: 'refs/heads/' + branch },
      });
      const commit = result.data.repository?.ref?.target;
      check(commit?.file?.object?.entries, '未找到成员目录，请检查仓库及分支设置。', 502);
      const rows = commit.file.object.entries.map(entry => {
        const id = entry.name;
        const files = entry.object?.entries || [];
        const profileFile = files.find(item => item.name === '_index.md');
        const profile = profileFile?.object;
        check(!profile?.isTruncated, '成员资料不完整，已停止读取。', 502);
        const avatar = findAvatar(files.map(item => item.name));
        const photo = avatar && 'https://raw.githubusercontent.com/' + env.REPOSITORY + '/' + commit.oid +
          '/content/authors/' + encodeURIComponent(id) + '/' + avatar;
        const revision = [profileFile?.oid, files.find(item => item.name === avatar)?.oid].join('/');
        return { id, source: profile?.text, avatar, photo, revision };
      });
      return { version: commit.oid, rows };
    },
    async commit({ changes, version }) {
      const fileChanges = { additions: [], deletions: [] };
      for (const { id, files } of changes) {
        for (const [filename, bytes] of files) {
          const path = 'content/authors/' + id + '/' + filename;
          if (bytes === null) fileChanges.deletions.push({ path });
          else fileChanges.additions.push({ path, contents: bytes.toString('base64') });
        }
      }
      // The website's protected branch requires review for GitHub Apps.
      // Start from the same revision used for authorization and validation.
      const path = '/repos/' + env.REPOSITORY;
      const head = 'codex/group-' + crypto.randomUUID();
      const title = changes.length === 1 ? 'Group: ' + changes[0].action + ' ' + changes[0].id
        : 'Group: update ' + changes.length + ' members';
      const summary = changes.map(({ action, id }) => '- ' + action + ' ' + id).join('\n');
      await github(path + '/git/refs', token, { ref: 'refs/heads/' + head, sha: version });
      const change = {
        branch: { repositoryNameWithOwner: env.REPOSITORY, branchName: head },
        expectedHeadOid: version, fileChanges,
        message: { headline: title },
      };
      const result = await github('/graphql', token, { query: commitQuery, variables: { change } });
      check(result.data.createCommitOnBranch?.commit?.oid, '未收到 GitHub 提交确认，请刷新后检查。', 502);
      const pull = await github(path + '/pulls', token, {
        head, base: branch, title,
        body: 'Submitted through the FAST Lab member directory. Please review the profiles and any photo changes before publishing.\n\n' + summary,
      });
      check(Number.isInteger(pull.number), '未收到 GitHub 的审核请求编号，请检查仓库。', 502);
      return { number: pull.number, url: 'https://github.com/' + env.REPOSITORY + '/pull/' + pull.number };
    },
  };
}
