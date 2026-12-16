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
  const actions = button('edit', '编辑', 'edit') + (member.archived
    ? button('restore', '恢复在读', 'restore') + button('delete', '删除', 'delete', true)
    : button('archive', '设为已毕业', 'graduate'));
  return '<tr data-id="' + escape(member.id) + '"><td><div class="person">' + avatar(member.name, member.photo) +
    '<div><strong>' + escape(member.chinese || member.name) + '</strong><small>' + (member.chinese ? escape(member.name) : '') +
    '</small></div></div></td><td><span class="badge ' + (member.role === 'Master' ? '' : 'phd') + '">' + roleLabel(member.role) +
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
  $('rows').innerHTML = list.slice((page - 1) * pageSize, page * pageSize).map(row).join('');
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
  page = 1;
  $('search').value = '';
  render();
}
$('group').onchange = resetList;
$('search').oninput = () => { page = 1; render(); };
$('tabs').onclick = event => {
  const btn = event.target.closest('button');
  if (!btn) return;
  tab = btn.dataset.key;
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
$('rows').onclick = event => {
  const btn = event.target.closest('button');
  if (!btn) return;
  const m = directory.members.find(m => m.id === btn.closest('tr').dataset.id);
  const action = btn.dataset.action;
  if (action === 'edit') return editMember(m);
  const [label, description] = {
    archive: ['设为已毕业', graduationNote],
    restore: ['恢复在读', '将恢复为' + groupTitle(m.advisor) + '的' + roleLabel(m.role) + '。'],
    delete: ['永久删除', '将删除该成员的个人资料和头像，后台无法撤销。'],
  }[action];
  ask(label + ' · ' + memberName(m), description, session.preview ? label : '提交审核',
    () => change({ id: m.id, action }), action === 'delete');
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
  $('save').textContent = session.preview ? '保存到本地预览' : '提交审核';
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
  photo = src.split(',')[1];
  $('portrait').innerHTML = avatar('', src);
  $('remove').hidden = false;
}, $('save'));
$('profile').onsubmit = event => {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData($('profile')));
  payload.archived = payload.archived === 'graduated';
  payload.bio = payload.bio.replace(/[\r\n]+/g, ' ');
  run(() => change({ ...payload, advisor: fields.advisor.value, photo, id: current?.id, action: current ? 'edit' : 'add' }), $('save'));
};
async function change(payload) {
  const graduating = payload.action === 'archive' || (payload.archived && !current?.archived);
  const result = await api('members', { ...payload, version: directory.version });
  document.querySelector('dialog[open]')?.close();
  if (result.pull) {
    const link = $('review-notice').querySelector('a');
    link.href = result.pull.url;
    link.textContent = '查看审核请求 #' + result.pull.number + ' ↗';
    toast(graduating ? '状态修改已提交审核，合并后移至「已毕业」' : '已提交审核，当前名单保持不变');
    $('review-notice').scrollIntoView({ block: 'nearest' });
    return;
  }
  toast(graduating ? '已移至「已毕业」' : '已保存到本地预览');
  directory = await api('members');
  const saved = directory.members.find(member => member.id === result.id);
  if (saved) {
    if (saved.archived) tab = 'alumni';
    else if (tab === 'alumni' || (tab === 'master' && saved.role !== 'Master') || (tab === 'phd' && saved.role === 'Master')) tab = 'active';
    if ($('group').value) $('group').value = saved.advisor;
    $('search').value = '';
  }
  render(result.id);
}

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
    directory = await api('members');
    render();
  }
  $('admins').toggleAttribute('aria-current', access);
  $('members').toggleAttribute('aria-current', !access);
  $('page-title').textContent = access ? '管理员权限' : '成员管理';
  $('add').hidden = access;
  $('review-notice').hidden = access || session.preview;
  $('directory').hidden = access;
  $('permissions').hidden = !access;
}
$('members').onclick = () => run(() => view(false));
$('admins').onclick = () => run(() => view(true));
$('logout').onclick = () => run(async () => {
  await api('logout', {});
  location.reload();
}, $('logout'));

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
  fields.advisor.innerHTML = '<option value="">请选择导师</option>' + options();
  $('grant').elements.advisor.innerHTML = fields.advisor.innerHTML;
  $('access-note').textContent = session.passwordLogin ? '每个账号可管理一个课题组。账号以字母或数字开头，长度为 3 至 39 位。' :
    session.preview ? '本地授权使用模拟账号，退出后可选择新身份试用。' : '一个账号只能管理一个课题组。授权绑定 GitHub 用户 ID。';
  await view(false);
  $('loading').hidden = true;
  $('dashboard').hidden = false;
}
run(start);
