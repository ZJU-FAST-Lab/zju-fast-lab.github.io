import { Buffer } from 'node:buffer';
import { Document, parseDocument } from 'yaml';
import jpeg from 'jpeg-js';

export const groups = {
  'Chao Xu': '许超', 'Fei Gao': '高飞', 'Yanjun Cao': '曹燕军', 'Shengze Cai': '蔡声泽',
};
const roles = ['Master', 'Ph.D. student'];
const namePattern = /^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/;
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '');
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function check(condition, message, status = 400) {
  if (!condition) throw new Problem(status, message);
}

function readProfile({ id, source, photo, revision }) {
  if (!source || !namePattern.test(id) || Object.hasOwn(groups, id) || id === 'admin') return;
  const parts = source.match(/^---\r?\n([\s\S]*?)^---[ \t]*(\r?\n[\s\S]*|$)/m);
  if (!parts) return;
  const doc = parseDocument(parts[1]);
  check(!doc.errors.length, '无法解析 ' + id + ' 的个人资料，请先检查 YAML 格式。', 500);
  const data = doc.toJS();
  if (!data || data.superuser || data.draft || !Array.isArray(data.user_groups)) return;
  const archived = data.role === 'Alumni' && data.user_groups.includes('Alumni');
  const advisor = archived ? data.alumni_advisor : data.advisor;
  const role = archived ? data.alumni_role : data.role;
  if (!roles.includes(role) || !Object.hasOwn(groups, advisor)) return;
  if (!archived && !data.user_groups.includes('Grad Students')) return;
  const link = icon => data.social?.find(entry => entry.icon === icon)?.link || '';
  const member = {
    id, advisor, role, archived, revision, name: data.title.replace(/\s*\p{Script=Han}+$/u, '').trim(),
    chinese: data.title.match(/\p{Script=Han}+$/u)?.[0] || '',
    bio: data.bio || '', email: data.email || link('envelope').replace(/^mailto:/i, ''),
    homepage: data.homepage || link('globe'), photo,
  };
  return { member, doc, body: parts[2] };
}

export function listMembers(snapshot, access) {
  return snapshot.rows.map(readProfile).map(row => row?.member)
    .filter(member => member && (access === '*' || access === member.advisor))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

function setLink(doc, icon, value) {
  const social = doc.get('social');
  const index = social?.items.findIndex(item => item.get('icon') === icon) ?? -1;
  if (index >= 0) {
    if (value) social.items[index].set('link', value);
    else social.delete(index);
  } else if (value) {
    if (!social) doc.set('social', doc.createNode([]));
    doc.addIn(['social'], doc.createNode({ icon, icon_pack: 'fas', link: value }));
  }
}

function text(input, max) {
  check(typeof input === 'string' && input.length <= max && !/[\x00-\x1f<>\u007f]|\{\{/.test(input),
    '请检查字段长度，并使用单行纯文本。');
  return input.trim();
}

function edit(doc, input, previous) {
  const name = text(input.name, 70);
  const chinese = text(input.chinese, 20);
  const email = text(input.email, 254);
  const homepage = text(input.homepage, 500);
  const bio = text(input.bio, 1000);
  check(namePattern.test(name), '英文名可包含英文字母、空格、连字符和单引号。');
  check(!chinese || /^\p{Script=Han}+$/u.test(chinese), '请填写正确的中文名。');
  check(!email || /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(email), '邮箱格式有误。');
  check(!homepage || (/^https?:\/\/[^\s]+$/i.test(homepage) && URL.canParse(homepage)), '主页须为完整的 HTTP 或 HTTPS 网址。');
  check(roles.includes(input.role), '请选择硕士生或博士生。');
  if (name !== previous?.name || chinese !== previous?.chinese) {
    doc.set('title', [name, chinese].filter(Boolean).join(' '));
  }
  if (name !== previous?.name) {
    const parts = name.split(' ');
    doc.set('last_name', parts.length > 1 ? parts.pop() : '');
    doc.set('first_name', parts.join(' '));
  }
  if (email !== (previous?.email || '')) {
    doc.set('email', email);
    setLink(doc, 'envelope', email && 'mailto:' + email);
  }
  if (homepage !== (previous?.homepage || '')) {
    doc.set('homepage', homepage);
    setLink(doc, 'globe', homepage);
  }
  if (bio !== (previous?.bio || '')) doc.set('bio', bio);
}

// Graduates retain their degree and advisor without appearing on the
// public Group or Team lists. Older clients omit archived when editing.
function setEnrollment(doc, previous, { advisor, role, archived = previous?.archived ?? false }) {
  check(typeof archived === 'boolean', '请选择在读或已毕业。');
  if (archived !== previous?.archived) {
    const others = (doc.toJS().user_groups || []).filter(g => g !== 'Grad Students' && g !== 'Alumni');
    doc.set('user_groups', [archived ? 'Alumni' : 'Grad Students', ...others]);
  }
  if (archived) {
    doc.set('alumni_advisor', advisor);
    doc.set('alumni_role', role);
    doc.delete('advisor');
    doc.set('role', 'Alumni');
  } else {
    doc.set('advisor', advisor);
    doc.set('role', role);
    if (previous?.archived) {
      doc.delete('alumni_advisor');
      doc.delete('alumni_role');
    }
  }
}

function decodePhoto(data) {
  check(typeof data === 'string' && data.length <= 1100000, '头像过大。');
  const bytes = Buffer.from(data, 'base64');
  try {
    jpeg.decode(bytes, { maxResolutionInMP: 1, maxMemoryUsageInMB: 48, tolerantDecoding: false });
  } catch {
    throw new Problem(400, '无法读取头像，请更换图片。');
  }
  return bytes;
}

// Both backends receive the exact same constrained write set. Paths never come
// from the client. Existing directories (including faculty) are reserved.
export function planChange(snapshot, access, input, profiles = new Map()) {
  function profile(row) {
    if (!profiles.has(row)) profiles.set(row, readProfile(row));
    return profiles.get(row);
  }
  const { action, advisor } = input;
  const adding = action === 'add';
  const row = !adding && snapshot.rows.find(entry => entry.id === input.id);
  const existing = !adding && row && profile(row);
  check(adding || existing, '找不到该学生。', 404);
  const previous = existing?.member;
  const allowed = group => typeof group === 'string' && Object.hasOwn(groups, group) && (access === '*' || access === group);
  check(!previous || allowed(previous.advisor), '无权修改其他组的成员。', 403);
  check(snapshot.version === input.version, '名单已更新，请刷新页面后重新操作。', 409);
  const id = adding ? text(input.name, 70) : row.id;
  if (adding || action === 'edit') {
    const name = text(input.name, 70);
    check(namePattern.test(name), '请填写正确的英文姓名。');
    const conflict = snapshot.rows.some(entry => entry.id !== previous?.id &&
      (slug(entry.id) === slug(name) || slug(profile(entry)?.member.name || '') === slug(name)));
    check(!conflict && !Object.hasOwn(groups, name), '该英文名对应的个人页已存在，请检查是否重名。', 409);
  }
  const files = new Map();
  const removePhoto = () => {
    if (row?.avatar && !adding) files.set(row.avatar, null);
  };
  const doc = existing?.doc || new Document();
  if (action === 'delete') {
    check(previous.archived, '请先将学生设为已毕业，再进行永久删除。');
    files.set('_index.md', null);
    removePhoto();
  } else {
    if (adding || action === 'edit') {
      check(allowed(advisor), '无权将成员分配到这个组。', 403);
      edit(doc, input, previous);
      setEnrollment(doc, previous, input);
      if (adding) {
        doc.set('organizations', [{ name: 'Zhejiang University' }]);
      }
      if (input.photo !== undefined) {
        removePhoto();
        if (input.photo !== null) files.set('avatar.jpg', decodePhoto(input.photo));
      }
    } else if ((action === 'archive' && !previous.archived) || (action === 'restore' && previous.archived)) {
      setEnrollment(doc, previous, { ...previous, archived: action === 'archive' });
    } else {
      throw new Problem(400, '不支持此操作。');
    }
    const source = '---\n' + doc.toString({ lineWidth: 0 }) + '---' + (existing?.body ?? '\n');
    files.set('_index.md', Buffer.from(source));
  }
  return { id, action, files, version: snapshot.version };
}

// Resolve every permission and path against the original revision. Each
// document may be changed only once, including transfers and deletions.
export function planBatch(snapshot, access, { version, changes }) {
  check(Array.isArray(changes) && changes.length > 0 && changes.length <= 100,
    '每次请提交 1 至 100 人的修改。旧版页面请刷新后重试。');
  check(snapshot.version === version, '名单版本已变化，请刷新页面核对草稿后再提交。', 409);
  const profiles = new Map();
  const ids = new Set();
  const names = new Set();
  const planned = changes.map((input, index) => {
    try {
      check(input && typeof input === 'object' && !Array.isArray(input), '成员操作格式有误。');
      const change = planChange(snapshot, access, { ...input, version }, profiles);
      check(!ids.has(change.id), '同一成员只能提交一次。', 409);
      ids.add(change.id);
      if (change.action === 'add' || change.action === 'edit') {
        const key = slug(input.name);
        check(!names.has(key), '草稿中有重复的英文姓名。', 409);
        names.add(key);
      }
      return change;
    } catch (error) {
      if (error instanceof Problem) error.message = '第 ' + (index + 1) + ' 项：' + error.message;
      throw error;
    }
  });
  return { version, changes: planned };
}

export function findAvatar(names) {
  return names.find(name => /^avatar\.(jpe?g|png|webp)$/i.test(name));
}
