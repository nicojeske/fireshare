// What the lane's right-click menu offers, as data (the editor renders it). Every entry that has a key or
// gesture names it (Play and Insert have none); the editor runs the same functions those call, so refusals, flashes and undo agree.

// Where the right-click landed: 'word' (on a block), 'empty' (on a Speaker row), else null (no menu).
export const contextMenuTarget = ({ zone, onWord }) => (zone !== 'row' ? null : onWord ? 'word' : 'empty')

// `count` = the words the menu acts on (the selection; an unselected word was selected first).
// Entries: {id, label, key, submenu?}; a submenu item also carries `speaker` (label, null = New Speaker).
export const contextMenuEntries = ({ target, count, labels, nameOf }) => {
  if (target === 'empty') return [{ id: 'add', label: 'Add word here', key: 'Drag' }]
  if (target !== 'word') return []
  const one = count === 1
  const speakers = labels.map((l, i) => ({ id: l, label: nameOf(l), key: i < 9 ? String(i + 1) : '', speaker: l }))
  return [
    one && { id: 'edit', label: 'Edit text', key: 'Enter' },
    { id: 'delete', label: 'Delete', key: 'Del' },
    { id: 'move', label: 'Move to Speaker', key: '1–9 / N', submenu: [...speakers, { id: 'new', label: 'New Speaker', key: 'N', speaker: null }] },
    one && { id: 'insert', label: 'Insert word after', key: '' },
    { id: 'play', label: 'Play these words', key: '' },
  ].filter(Boolean)
}
