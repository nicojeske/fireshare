// Notices about edits that could not be saved after their editor was gone. LostEditNotices shows
// them, on whatever page the person is by then.

export const createNoticeBoard = () => {
  let notices = []
  let nextId = 0
  const listeners = new Set()
  const set = (next) => {
    notices = next
    listeners.forEach((listener) => listener())
  }
  return {
    post(text) {
      if (!notices.some((n) => n.text === text)) set([...notices, { id: (nextId += 1), text }])
    },
    dismiss: (id) => set(notices.filter((n) => n.id !== id)),
    list: () => notices,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const lostEdits = createNoticeBoard()
