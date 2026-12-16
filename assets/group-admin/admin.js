import { changedFields, labels, overlay, payload, restore, stage } from './drafts.js';

const $ = id => document.getElementById(id);
const icons = {
  key: 'M14 8a5 5 0 1 0 10 0 5 5 0 0 0-10 0Zm1 4L5 22H2v-4L13 7',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  arrow: 'M4 12h16m-7-7 7 7-7 7', right: 'm9 6 6 6-6 6', left: 'm15 6-6 6 6 6',
  external: 'M14 4h6v6M20 4 9 15M9 5H4v15h15v-5',
  logout: 'M10 3H4v18h6m5-14 5 5-5 5m5-5H9',
  shield: 'M12 2 3 6v5c0 6 6 10 9 11 3-1 9-5 9-11V6ZM8 12l3 3 5-6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  plus: 'M12 4v16M4 12h16', close: 'm6 6 12 12M6 18 18 6', down: 'm6 9 6 6 6-6',
  graduate: 'M2 9l10-5 10 5-10 5L2 9Zm4 2v5q6 5 12 0v-5m4-2v7', edit: 'M4 16 16 4l4 4L8 20l-5 1zM14 6l4 4',
  restore: 'M3 5v6h6M3 11a9 9 0 1 1 2 7', delete: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7',
  users: 'M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M18 4a4 4 0 0 1 0 8m1 2a5 5 0 0 1 3 5',
};
function icon(key) {
  return '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + icons[key] + '"/></svg>';
}
function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
const config = document.documentElement.dataset;
const site = new URL(config.site, location.href);
document.querySelector('a[data-site]').href = site;
document.querySelector('a[data-group]').href = new URL('people/', site);
$('logout').setAttribute('aria-label', '退出登录');
for (const node of document.querySelectorAll('[data-icon]')) node.outerHTML = icon(node.dataset.icon);

const pageSize = 10;
let session, directory, tab = 'active', page = 1, ascending = true;
let current, photo, toastTimer;
let published, drafts = new Map(), filtered = [], visible = [];
const selected = new Set();
const storageKey = () => 'fastlab:roster:' + session.user.id + ':' + session.user.access;
const hasConflict = () => [...drafts.values()].some(item => item.conflict);
const options = (includeAll = false) => (includeAll ? '<option value="">全部课题组</option>' : '') +
  Object.entries(session.groups).map(([key, name]) => '<option value="' + escape(key) + '">' + escape(name) + '课题组</option>').join('');
const memberName = m => [m.name, m.chinese].filter(Boolean).join(' ');
const groupTitle = key => key === '*' ? '超级管理员' : session.groups[key] + '课题组';
const isOwner = () => session.user.access === '*';
const roleLabel = role => role === 'Master' ? '硕士生' : '博士生';
const graduationNote = '从 Group 和导师 Team 的在读名单移出，保留个人资料和照片，可在「已毕业」中恢复在读。';

async function api(route, payload) {
  const response = await fetch('/api/' + route, payload ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  } : {});
  const data = await response.json();
  if (response.status === 401 && !['login', 'password'].includes(route)) location.reload();
  if (!response.ok) throw new Error(data.error);
  return data;
}
function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, 3800);
}
async function run(work, control) {
  $('error').hidden = true;
  const dialog = document.querySelector('dialog[open]');
  if (dialog) dialog.querySelector('.warning').textContent = '';
  if (control) control.disabled = true;
  try {
    await work();
  } catch (error) {
    const warning = document.querySelector('dialog[open] .warning, #signin:not([hidden]) .warning') || $('error');
    warning.textContent = error.message;
    warning.hidden = false;
    if (warning === $('error')) setTimeout(() => warning.hidden = true, 6500);
  } finally {
    if (control) control.disabled = false;
  }
}

function loginScreen() {
  $('login').hidden = false;
  if (session.passwordLogin) {
    $('signin').hidden = false;
    if (session.preview) $('signin-hint').textContent = '使用本机试用账号登录，修改仅保存在预览副本中。';
    if (location.hash === '#changed') {
      history.replaceState(null, '', location.pathname);
      toast('密码已更新，请重新登录');
    }
    return;
  }
  $('github').hidden = session.preview;
  $('demo').hidden = !session.preview;
  if (!session.preview) {
    if (location.search) {
      $('github').querySelector('p').textContent = '登录失败，请检查账号是否已获授权后重试。';
      history.replaceState(null, '', location.pathname);
    }
    return;
  }
  const order = key => Object.keys(session.groups).indexOf(key);
  for (const account of session.accounts.sort((a, b) => order(a.advisor) - order(b.advisor))) {
    const idx = order(account.advisor);
    const button = document.createElement('button');
    button.className = 'account';
    const label = idx < 0 ? '超级管理员' : session.groups[account.advisor];
    const sub = idx < 0 ? '全部课题组及管理员权限' : account.advisor;
    const picture = idx < 0 ? '<span class="shield">' + icon('shield') + '</span>' :
      '<img alt="" src="./' + account.advisor.toLowerCase().replaceAll(' ', '-') + '.webp">';
    const duplicate = session.accounts.filter(item => item.advisor === account.advisor).length > 1;
    button.innerHTML = picture + '<span><strong>' + escape(label) + '</strong><small>' +
      escape(sub + (duplicate ? ' · @' + account.login : '')) + '</small></span>' + icon('right');
    button.onclick = () => run(async () => {
      await api('preview-login', { id: account.id });
      location.reload();
    }, button);
    $(idx < 0 ? 'owner' : 'accounts').append(button);
  }
}

$('reveal').onclick = () => {
  const show = $('login-password').type === 'password';
  $('login-password').type = show ? 'text' : 'password';
  $('reveal').setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  $('reveal').setAttribute('aria-pressed', String(show));
};
$('signin').onsubmit = event => {
  event.preventDefault();
  $('signin').querySelector('.warning').textContent = '';
  run(async () => {
    const { login, password } = Object.fromEntries(new FormData($('signin')));
    await api('login', { login: login.trim(), password });
    $('signin').reset();
    location.reload();
  }, event.submitter);
};

function avatar(name, src) {
  if (src) return '<span class="avatar"><img alt="" src="' + escape(src) + '"></span>';
  const initials = name.split(' ').map(word => word.charAt(0)).slice(0, 2).join('').toUpperCase();
  return '<span class="avatar t' + (name.charCodeAt(0) % 4) + '">' + (escape(initials) || icon('users')) + '</span>';
}
function button(action, label, symbol, danger = false) {
  return '<button data-action="' + action + '" class="' + (danger ? 'danger' : '') + '">' + icon(symbol) + label + '</button>';
}
function row(member) {
  const draft = drafts.get(member.id);
  const canDelete = draft ? draft.before?.archived : member.archived;
  const actions = button('edit', '编辑', 'edit') + (member.archived
    ? button('restore', '恢复在读', 'restore') + (canDelete ? button('delete', '删除', 'delete', true) : '')
    : button('archive', '设为已毕业', 'graduate'));
  const mark = draft ? '<span class="draft-mark">' + (draft.conflict ? '冲突' : draft.before ? '已修改' : '新增') + '</span>' : '';
  const checkbox = '<input type="checkbox" aria-label="选择 ' + escape(memberName(member)) + '"' +
    (selected.has(member.id) ? ' checked' : '') + '>';
  return '<tr data-id="' + escape(member.id) + '"><td><div class="person">' + checkbox + avatar(member.name, member.photo) +
    '<div><strong>' + escape(member.chinese || member.name) + '</strong><small>' + (member.chinese ? escape(member.name) : '') +
    '</small></div>' + mark + '</div></td><td><span class="badge ' + (member.role === 'Master' ? '' : 'phd') + '">' + roleLabel(member.role) +
    '</span></td><td>' + escape(session.groups[member.advisor]) + '</td><td class="email">' + escape(member.email || '—') +
    '</td><td><div class="actions">' + actions + '</div></td></tr>';
}

function render(focusId) {
  const members = directory.members.filter(m => !$('group').value || m.advisor === $('group').value);
  const active = members.filter(m => !m.archived);
  const tabs = [
    ['active', '全部在读', active],
    ['phd', '博士生', active.filter(m => m.role === 'Ph.D. student')],
    ['master', '硕士生', active.filter(m => m.role === 'Master')],
    ['alumni', '已毕业', members.filter(m => m.archived)],
  ];
  $('tabs').innerHTML = tabs.map(([key, label, list]) => '<button data-key="' + key + '" aria-pressed="' + (tab === key) +
    '">' + label + '<span>' + list.length + '</span></button>').join('');
  const search = $('search').value.toLowerCase().replace(/\s/g, '');
  const list = tabs.find(([key]) => key === tab)[2].filter(m =>
    (memberName(m) + m.email).toLowerCase().replace(/\s/g, '').includes(search));
  if (!ascending) list.reverse();
  const pages = Math.ceil(list.length / pageSize);
  const idx = list.findIndex(m => m.id === focusId);
  if (idx !== -1) page = Math.floor(idx / pageSize) + 1;
  page = Math.max(1, Math.min(page, pages));
  filtered = list;
  visible = list.slice((page - 1) * pageSize, page * pageSize);
  $('rows').innerHTML = visible.map(row).join('');
  updateSelection();
  $('empty').hidden = list.length > 0;
  $('paging').hidden = !list.length;
  $('empty').querySelector('strong').textContent = search ? '没有找到匹配的成员' : tab === 'alumni' ? '暂无已毕业学生' : '暂无在读成员';
  const action = $('empty').querySelector('button');
  action.hidden = !search && tab === 'alumni';
  action.textContent = search ? '清空搜索' : '添加成员';
  action.onclick = () => search ? resetList() : editMember();
  $('page').textContent = page + ' / ' + pages;
  $('total').textContent = '共 ' + list.length + ' 名成员';
  $('prev').disabled = page === 1;
  $('next').disabled = page >= pages;
}
function resetList() {
  selected.clear();
  page = 1;
  $('search').value = '';
  render();
}
$('group').onchange = resetList;
$('search').oninput = () => { selected.clear(); page = 1; render(); };
$('tabs').onclick = event => {
  const btn = event.target.closest('button');
  if (!btn) return;
  tab = btn.dataset.key;
  selected.clear();
  page = 1;
  render();
  $('tabs').querySelector('[aria-pressed=true]').focus();
};
$('sort').onclick = () => {
  ascending = !ascending;
  $('sort').classList.toggle('reverse', !ascending);
  page = 1;
  render();
};
function turnPage(delta) {
  page += delta;
  render();
  window.scrollTo(0, 0);
}
$('prev').onclick = () => turnPage(-1);
$('next').onclick = () => turnPage(1);
function updateSelection() {
  const count = visible.filter(m => selected.has(m.id)).length;
  $('select-page').disabled = !visible.length;
  $('select-page').checked = count > 0 && count === visible.length;
  $('select-page').indeterminate = count > 0 && count < visible.length;
  $('bulk').hidden = !selected.size;
  $('selected-count').textContent = '已选 ' + selected.size + ' 人';
  $('select-filtered').hidden = filtered.length === selected.size;
  $('select-filtered').textContent = '全选筛选结果（' + filtered.length + '）';
  $('bulk-status').textContent = tab === 'alumni' ? '恢复在读' : '设为已毕业';
}
function selectRows(rows, checked) {
  for (const m of rows) checked ? selected.add(m.id) : selected.delete(m.id);
  render();
}
$('rows').onchange = event => {
  const id = event.target.closest('tr').dataset.id;
  event.target.checked ? selected.add(id) : selected.delete(id);
  updateSelection();
};
$('select-page').onchange = event => selectRows(visible, event.target.checked);
$('select-filtered').onclick = () => selectRows(filtered, true);
$('unselect').onclick = () => { selected.clear(); render(); };
function bulk(control, patch, note = '') {
  const rows = filtered.filter(m => selected.has(m.id));
  ask(control.textContent + ' · ' + rows.length + ' 人', note + rows.map(memberName).join('、'),
    '加入草稿', () => stageUpdates(rows.map(m => [m.id, { ...m, ...patch }])));
}
$('bulk-status').onclick = event => bulk(event.currentTarget, { archived: tab !== 'alumni' },
  tab !== 'alumni' ? graduationNote : '将重新显示在 Group 和导师 Team 中。');
$('bulk-master').onclick = event => bulk(event.currentTarget, { role: 'Master' });
$('bulk-phd').onclick = event => bulk(event.currentTarget, { role: 'Ph.D. student' });
$('rows').onclick = event => {
  const btn = event.target.closest('button');
  if (!btn) return;
  const m = directory.members.find(m => m.id === btn.closest('tr').dataset.id);
  const action = btn.dataset.action;
  if (action === 'edit') return editMember(m);
  const [label, description] = {
    archive: ['设为已毕业', graduationNote],
    restore: ['恢复在读', '将恢复为' + groupTitle(m.advisor) + '的' + roleLabel(m.role) + '。'],
    delete: ['永久删除', '发布后会删除该成员的个人资料和头像。提交前可在修改明细中撤销。'],
  }[action];
  ask(label + ' · ' + memberName(m), description, '加入草稿',
    () => stageUpdates([[m.id, action === 'delete' ? null : { ...m, archived: action === 'archive' }]]), action === 'delete');
};

function ask(title, message, label, submit, danger = false) {
  $('question').textContent = title;
  $('explain').textContent = message;
  $('proceed').classList.toggle('danger', danger);
  $('proceed').textContent = label;
  $('confirm').querySelector('.warning').textContent = '';
  $('confirm').querySelector('form').onsubmit = event => {
    event.preventDefault();
    run(submit, $('proceed'));
  };
  $('confirm').showModal();
}
for (const btn of document.querySelectorAll('[data-close]')) btn.onclick = () => btn.closest('dialog').close();
const fields = $('profile').elements;
function describeStatus() {
  $('status-note').textContent = fields.archived.value === 'graduated' ? graduationNote
    : '显示在 Group 和导师 Team 的在读名单中。';
}
$('profile').querySelector('.enrollment').onchange = describeStatus;
function editMember(m) {
  current = m;
  photo = undefined;
  $('profile').reset();
  $('editor-title').textContent = m ? '编辑成员' : '添加成员';
  $('editor').querySelector('.warning').textContent = '';
  fields.advisor.value = m?.advisor || (isOwner() ? $('group').value : session.user.access);
  fields.advisor.disabled = !isOwner();
  fields.role.value = m?.role || (tab === 'phd' ? 'Ph.D. student' : 'Master');
  fields.archived.value = m?.archived ? 'graduated' : 'active';
  describeStatus();
  for (const key of ['name', 'chinese', 'bio', 'homepage', 'email']) fields[key].value = m?.[key] || '';
  $('portrait').innerHTML = avatar(m?.name || '', m?.photo);
  $('remove').hidden = !m?.photo;
  $('editor').showModal();
  fields.name.focus();
}
$('add').onclick = () => editMember();
$('choose').onclick = () => $('file').click();
$('remove').onclick = () => {
  photo = null;
  $('file').value = '';
  $('portrait').innerHTML = avatar(fields.name.value);
  $('remove').hidden = true;
};
$('file').onchange = () => run(async () => {
  const file = $('file').files[0];
  if (!file) return;
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 8 * 1024 * 1024) throw new Error('请上传 8 MB 以内的 JPG 或 PNG 照片。');
  const img = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 840 / Math.max(img.width, img.height));
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  const src = canvas.toDataURL('image/jpeg', .9);
  photo = src;
  $('portrait').innerHTML = avatar('', src);
  $('remove').hidden = false;
}, $('save'));
$('profile').onsubmit = event => {
  event.preventDefault();
  run(() => {
    const values = Object.fromEntries(new FormData($('profile')));
    for (const key of Object.keys(values)) values[key] = values[key].trim();
    values.archived = values.archived === 'graduated';
    values.advisor = fields.advisor.value;
    values.bio = values.bio.replace(/[\r\n]+/g, ' ');
    if (values.chinese && !/^\p{Script=Han}+$/u.test(values.chinese)) throw new Error('请填写正确的中文名。');
    if (values.homepage && !/^https?:\/\//i.test(values.homepage)) throw new Error('主页须为 HTTP 或 HTTPS 网址。');
    const id = current?.id || '+' + crypto.randomUUID();
    const after = { ...current, ...values, id, photo: photo === undefined ? current?.photo : photo };
    stageUpdates([[id, after]], after);
  }, $('save'));
};

function updateDirectory(next, focusId) {
  const count = next.size;
  let saved = true;
  try {
    if (count) sessionStorage.setItem(storageKey(), JSON.stringify([...next]));
    else sessionStorage.removeItem(storageKey());
  } catch {
    try { sessionStorage.removeItem(storageKey()); } catch {}
    saved = false;
  }
  drafts = next;
  directory = { members: overlay(published.members, drafts) };
  selected.clear();
  $('draft-count').textContent = count ? '待提交 · ' + count + ' 人' : '暂无待提交修改';
  $('draft-bar').classList.toggle('pending', !!count);
  $('draft-note').textContent = !count ? '勾选成员可批量操作，修改先存为草稿。'
    : !saved ? '浏览器无法保存草稿，刷新页面会丢失修改。'
    : hasConflict() ? '有成员资料已更新，请在修改明细中撤销冲突项后重新编辑。'
    : '草稿仅保存在当前标签页，退出登录或关闭标签页会清空。';
  $('discard').hidden = !count;
  $('review-list').disabled = !count;
  render(focusId);
}

function stageUpdates(updates, focus) {
  const next = stage(published.members, drafts, updates);
  if (new Blob([JSON.stringify(payload(published.version, next))]).size > 4 * 1024 * 1024) {
    throw new Error('这批修改已超过 4 MB，请缩小照片或分批提交。');
  }
  if (focus) {
    if (focus.archived) tab = 'alumni';
    else if (tab === 'alumni' || (tab === 'master' && focus.role !== 'Master') || (tab === 'phd' && focus.role === 'Master')) tab = 'active';
    if ($('group').value) $('group').value = focus.advisor;
    $('search').value = '';
  }
  updateDirectory(next, focus?.id);
  document.querySelector('dialog[open]')?.close();
  toast(next.size ? '草稿已更新，共 ' + next.size + ' 人待提交' : '与原名单一致，无需提交');
}
$('discard').onclick = () => ask('清空全部草稿？', '将撤销 ' + drafts.size + ' 人的待提交修改，已发布名单不受影响。',
  '清空草稿', () => {
    updateDirectory(new Map());
    $('confirm').close();
  }, true);

function fieldValue(key, member) {
  if (!member) return '—';
  if (key === 'photo') return member.photo ? avatar(member.name, member.photo) : '无照片';
  if (key === 'role') return roleLabel(member.role);
  if (key === 'archived') return member.archived ? '已毕业' : '在读';
  if (key === 'advisor') return escape(groupTitle(member.advisor));
  return escape(member[key] || '—');
}
function changeDetails() {
  return [...drafts].map(([id, { before, after, conflict }], index) => {
    const who = after || before;
    const operation = !after ? '永久删除' : !before ? '新增' : before.archived === after.archived ? '编辑'
      : after.archived ? '设为已毕业' : '恢复在读';
    const rows = changedFields(before, after).map(key =>
      '<div class="difference"><span>' + labels[key] + '</span><div>' + fieldValue(key, before) +
      '</div>' + icon('arrow') + '<div>' + fieldValue(key, after) + '</div></div>').join('');
    return '<section class="change"><div class="change-head"><strong>' + (index + 1) + '. ' + escape(memberName(who)) +
      '</strong><span class="' + (!after || conflict ? 'change-alert' : 'badge') + '">' +
      (conflict ? '版本冲突，请撤销后重新编辑' : operation) +
      '</span><button data-undo="' + escape(id) + '">' + icon('restore') + '撤销</button></div>' + rows + '</section>';
  }).join('') || '<p class="empty">暂无待提交修改</p>';
}

// The two views mirror the student sections of the Hugo templates. They
// share the public stylesheet but render only the user's permitted profiles.
function publicName(m) {
  return '<span>' + escape(m.name) + '</span>' +
    (m.chinese ? ' <span class="fastlab-name-native">' + escape(m.chinese) + '</span>' : '');
}
function groupPreview(active) {
  return [['Ph.D. student', 'PhD Students'], ['Master', 'Master Students']].map(([role, title]) => {
    const members = active.filter(m => m.role === role);
    if (!members.length) return '';
    const groups = [...new Set(members.map(m => m.advisor))].sort().map(advisor => {
      const names = members.filter(m => m.advisor === advisor).map(m => '<li>' + publicName(m) + '</li>').join('');
      return '<div class="fastlab-advisor-group"><h3>' + escape(advisor) + ' Group</h3>' +
        '<ul class="fastlab-students-grid">' + names + '</ul></div>';
    }).join('');
    return '<section class="fastlab-students-section"><h2 class="fastlab-directory-heading">' + title + '</h2>' + groups + '</section>';
  }).join('');
}
function teamPreview(active) {
  const cards = active.map(m => {
    const image = m.photo ? '<div class="fastlab-member-photo"><img loading="lazy" alt="" src="' + escape(m.photo) + '"></div>' : '';
    return '<article class="fastlab-member-card">' + image +
      '<div class="fastlab-member-text"><h3 class="fastlab-member-name">' + publicName(m) +
      '</h3><p>' + escape(m.role) + '</p></div></article>';
  }).join('');
  return '<section class="fastlab-profile-panel"><h2 class="fastlab-section-title">Students</h2>' +
    '<div class="fastlab-member-grid">' + cards + '</div></section>';
}
let mode, beforeView, submitting = false;
function drawReview(reset = true) {
  const details = mode === 'changes';
  const team = mode === 'team';
  const count = drafts.size;
  const members = beforeView ? published.members : directory.members;
  const active = members.filter(m => !m.archived && (!team || m.advisor === $('team').value));
  $('review-title').textContent = '名单预览' + (count ? ' · ' + count + ' 人待提交' : '');
  for (const btn of $('mode').children) btn.setAttribute('aria-pressed', btn.dataset.mode === mode);
  for (const btn of $('compare').children) btn.setAttribute('aria-pressed', btn.dataset.before === String(beforeView));
  $('team').hidden = !team || !isOwner();
  $('compare').hidden = details || !count;
  $('review-hint').textContent = details ? '每人合并为一项，撤销会移除该成员的全部修改。'
    : (team ? groupTitle($('team').value) : '可管理课题组') + ' · ' + active.length + ' 人在读 · 仅预览官网名单区域';
  $('review-content').innerHTML = details ? changeDetails() : !active.length ? '<p class="empty">暂无在读成员</p>'
    : team ? teamPreview(active) : groupPreview(active);
  if (reset) $('review-content').scrollTop = 0;
  $('review').querySelector('.warning').textContent = '';
  $('submit-batch').hidden = !count;
  $('submit-batch').disabled = details && hasConflict();
  $('submit-batch').textContent = !details ? '核对修改' : session.preview ? '应用到本地预览' : '提交审核（' + count + ' 人）';
  $('submit-note').textContent = !count ? '' : !details ? '预览不会提交修改。' : hasConflict() ? '请先处理版本冲突。'
    : session.preview ? '仅更新本地副本。' : '将创建 1 个公开审核请求，合并后更新官网。';
}
function openReview(initial) {
  mode = initial;
  beforeView = false;
  const first = drafts.values().next().value;
  $('team').value = isOwner() ? first?.after?.advisor || first?.before?.advisor || $('group').value || Object.keys(session.groups)[0]
    : session.user.access;
  drawReview();
  $('review').showModal();
}
$('preview-list').onclick = () => openReview('group');
$('review-list').onclick = () => openReview('changes');
$('mode').onclick = event => {
  if (!event.target.dataset.mode) return;
  mode = event.target.dataset.mode;
  drawReview();
};
$('compare').onclick = event => {
  if (!event.target.dataset.before) return;
  beforeView = event.target.dataset.before === 'true';
  drawReview(false);
};
$('team').onchange = () => drawReview();
$('review-content').onclick = event => {
  const btn = event.target.closest('[data-undo]');
  if (!btn || submitting) return;
  const next = new Map(drafts);
  next.delete(btn.dataset.undo);
  updateDirectory(next);
  if (next.size) drawReview(false);
  else $('review').close();
};
$('review').oncancel = event => { if (submitting) event.preventDefault(); };
$('submit-batch').onclick = () => {
  if (mode !== 'changes') {
    mode = 'changes';
    drawReview();
    return;
  }
  if (submitting || !drafts.size || hasConflict()) return;
  run(async () => {
    submitting = true;
    const controls = $('review').querySelectorAll('button,select');
    controls.forEach(btn => btn.disabled = true);
    $('submit-batch').textContent = '正在提交…';
    try {
      const result = await api('members', payload(published.version, drafts));
      $('review').close();
      updateDirectory(new Map());
      if (result.pull) {
        const link = $('review-notice').querySelector('a');
        link.href = result.pull.url;
        link.textContent = '查看审核请求 #' + result.pull.number + ' ↗';
        $('review-notice').hidden = false;
        $('review-notice').scrollIntoView({ block: 'nearest' });
        toast('已合并为一个审核请求，当前显示已发布名单');
      } else {
        await view(false);
        toast('已更新本地预览');
      }
    } finally {
      submitting = false;
      controls.forEach(btn => btn.disabled = false);
      if ($('review').open) drawReview(false);
    }
  });
};

function showGrants(grants) {
  const list = $('access-list');
  list.replaceChildren();
  for (const grant of grants) {
    const tr = list.insertRow();
    tr.insertCell().textContent = '@' + grant.login;
    tr.insertCell().textContent = groupTitle(grant.advisor);
    tr.insertCell().innerHTML = '<div class="actions">' +
      (session.passwordLogin ? button('reset', '重置密码', 'key') : '') +
      button('revoke', '撤销授权', 'close', true) + '</div>';
    if (session.passwordLogin) tr.querySelector('[data-action="reset"]').onclick = () => passwordDialog('reset', grant);
    tr.querySelector('[data-action="revoke"]').onclick = () => ask('撤销 @' + grant.login + ' 的权限？',
      session.passwordLogin ? '将删除该管理员账号并使其退出登录。学生资料会保留。' :
      '该账号将无法继续管理' + groupTitle(grant.advisor) + '的成员。', '撤销权限',
      () => updateGrants({ action: 'revoke', id: grant.id }), true);
  }
}
async function updateGrants(input) {
  showGrants(await api('access', input));
  $('confirm').close();
  $('grant').reset();
  toast('已更新管理员权限');
}
$('grant').onsubmit = event => {
  event.preventDefault();
  const { login, advisor } = Object.fromEntries(new FormData($('grant')));
  if (session.passwordLogin) return passwordDialog('create', { login: login.toLowerCase(), advisor });
  ask('授权给 @' + login + '？', '该账号将能管理' + groupTitle(advisor) + '的全部学生。已有授权会被替换。',
    '确认授权', () => updateGrants({ action: 'grant', login, advisor }));
};

$('change-password').onclick = () => passwordDialog('change', session.user);
function passwordDialog(action, account) {
  const dialog = $('credentials');
  const form = dialog.querySelector('form');
  const self = action === 'change';
  form.reset();
  form.elements.login.value = account.login;
  form.elements.current.disabled = !self;
  form.elements.current.closest('label').hidden = !self;
  $('credentials-title').textContent = { create: '创建管理员账号', reset: '重置密码', change: '修改密码' }[action];
  $('password-note').textContent = action === 'create' ? '该账号仅可管理' + groupTitle(account.advisor) + '。' :
    '保存后，该账号需在所有设备上重新登录。';
  dialog.querySelector('.warning').textContent = '';
  form.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const { current, password, repeat } = Object.fromEntries(new FormData(form));
      if (password !== repeat) throw new Error('两次输入的新密码不一致。');
      if (self) {
        await api('password', { current, password });
        location.hash = 'changed';
        location.reload();
      } else {
        await updateGrants({ action, ...account, password });
      }
      dialog.close();
    }, $('set-password'));
  };
  dialog.onclose = () => form.reset();
  dialog.showModal();
  (self ? form.elements.current : form.elements.password).focus();
}
async function view(access) {
  if (access) showGrants(await api('access'));
  else {
    const fresh = await api('members');
    let entries = drafts;
    if (!published) {
      try { entries = JSON.parse(sessionStorage.getItem(storageKey()) || '[]'); } catch {}
    }
    published = fresh;
    updateDirectory(restore(fresh.members, entries));
  }
  $('admins').toggleAttribute('aria-current', access);
  $('members').toggleAttribute('aria-current', !access);
  $('page-title').textContent = access ? '管理员权限' : '成员管理';
  $('add').hidden = access;
  $('draft-bar').hidden = access;
  $('review-notice').hidden = access || !$('review-notice').querySelector('a').href;
  $('directory').hidden = access;
  $('permissions').hidden = !access;
}
$('members').onclick = () => run(() => view(false));
$('admins').onclick = () => run(() => view(true));
async function logout() {
  await api('logout', {});
  try { sessionStorage.removeItem(storageKey()); } catch {}
  location.reload();
}
$('logout').onclick = () => drafts.size
  ? ask('退出并清空草稿？', '还有 ' + drafts.size + ' 人的修改尚未提交。退出后将清空当前草稿。', '清空并退出', logout, true)
  : run(logout, $('logout'));

async function start() {
  if (!config.admin) {
    $('loading').textContent = '成员管理服务尚未启用。';
    return;
  }
  const service = new URL(config.admin, location.href);
  if (location.origin !== service.origin) {
    location.replace(service);
    return;
  }
  session = await api('session');
  $('preview').hidden = !session.preview;
  if (!session.user) {
    $('loading').hidden = true;
    loginScreen();
    return;
  }
  $('identity').textContent = '@' + session.user.login;
  $('scope').textContent = isOwner() ? '超级管理员' : groupTitle(session.user.access) + '管理员';
  $('brand').hidden = true;
  $('admins').hidden = !isOwner();
  $('members').hidden = false;
  $('logout').hidden = false;
  if (session.passwordLogin) {
    $('change-password').hidden = false;
    $('login-label').textContent = $('account-column').textContent = '实验室账号';
    $('grant').elements.login.pattern = '[a-zA-Z0-9][a-zA-Z0-9_\\-]{2,38}';
    $('grant').querySelector('button').textContent = '创建账号';
  } else if (session.preview) {
    $('logout').lastElementChild.textContent = '切换身份';
    $('logout').setAttribute('aria-label', '切换身份');
  }
  $('group').hidden = !isOwner();
  $('group').innerHTML = options(true);
  $('team').innerHTML = options();
  fields.advisor.innerHTML = '<option value="">请选择导师</option>' + options();
  $('grant').elements.advisor.innerHTML = fields.advisor.innerHTML;
  $('access-note').textContent = session.passwordLogin ? '每个账号可管理一个课题组。账号以字母或数字开头，长度为 3 至 39 位。' :
    session.preview ? '本地授权使用模拟账号，退出后可选择新身份试用。' : '一个账号只能管理一个课题组。授权绑定 GitHub 用户 ID。';
  await view(false);
  $('loading').hidden = true;
  $('dashboard').hidden = false;
}
run(start);
