// One entry per person. Always keep the original record for comparison,
// even if the same person is renamed, transferred and graduated in turn.
export const labels = {
  name: '英文姓名', chinese: '中文姓名', advisor: '导师', role: '培养层次',
  archived: '学生状态', email: '邮箱', homepage: '个人主页', bio: '简短介绍', photo: '照片',
};
export const changedFields = (before, after) => Object.keys(labels)
  .filter(key => (before?.[key] ?? '') !== (after?.[key] ?? ''));
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '');

export function overlay(members, drafts) {
  const result = new Map(members.map(m => [m.id, m]));
  for (const [id, { after }] of drafts) {
    if (after) result.set(id, after);
    else result.delete(id);
  }
  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

export function stage(members, drafts, updates) {
  const next = new Map(drafts);
  for (const [id, after] of updates) {
    if (drafts.get(id)?.conflict) throw new Error('这名学生已有其他修改。请在修改明细中撤销冲突项后重新编辑。');
    const before = members.find(m => m.id === id) || null;
    if (!changedFields(before, after).length) next.delete(id);
    else next.set(id, { before, after });
  }
  const names = new Set();
  for (const [id, { after }] of next) {
    if (!after) continue;
    if (!/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(after.name)) throw new Error('请填写正确的英文姓名。');
    const key = slug(after.name);
    if (names.has(key) || members.some(m => m.id !== id && (slug(m.name) === key || slug(m.id) === key))) {
      throw new Error('英文姓名重复，请核对 ' + after.name + '。');
    }
    names.add(key);
  }
  if (next.size > 100) throw new Error('每批最多修改 100 人，请先提交已有草稿。');
  return next;
}

export function payload(version, drafts) {
  const changes = Array.from(drafts, ([id, { before, after }]) => {
    if (!after) return { id, action: 'delete' };
    const fields = changedFields(before, after);
    if (before && fields.length === 1 && fields[0] === 'archived') {
      return { id, action: after.archived ? 'archive' : 'restore' };
    }
    const input = before ? { id, action: 'edit' } : { action: 'add' };
    for (const key of Object.keys(labels)) {
      if (key !== 'photo') input[key] = after[key];
    }
    if (fields.includes('photo')) input.photo = after.photo ? after.photo.split(',')[1] : null;
    return input;
  });
  return { version, changes };
}

// A new commit can be unrelated to the roster. Keep untouched profiles
// editable but never silently overwrite concurrent changes to a student.
export function restore(members, entries) {
  const drafts = new Map();
  for (const [id, draft] of entries) {
    const { before, after } = draft;
    const fresh = members.find(m => m.id === id);
    if (!before) {
      const conflict = members.some(m => [slug(m.name), slug(m.id)].includes(slug(after.name)));
      drafts.set(id, { ...draft, conflict });
    } else if (!fresh || before.revision !== fresh.revision || changedFields(before, fresh).some(k => k !== 'photo')) {
      drafts.set(id, { ...draft, conflict: true });
    } else {
      const keepPhoto = after && after.photo === before.photo;
      drafts.set(id, { before: fresh, after: keepPhoto ? { ...after, photo: fresh.photo } : after });
    }
  }
  return drafts;
}
