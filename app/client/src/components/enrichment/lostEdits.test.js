import { describe, expect, it, vi } from 'vitest'
import { createNoticeBoard } from './lostEdits'

describe('createNoticeBoard', () => {
  it('keeps posted notices until each is dismissed, and tells listeners', () => {
    const board = createNoticeBoard()
    board.post('before anyone listens')
    const heard = vi.fn()
    const stop = board.subscribe(heard)
    board.post('second')
    expect(board.list().map((n) => n.text)).toEqual(['before anyone listens', 'second'])
    board.dismiss(board.list()[0].id)
    expect(board.list().map((n) => n.text)).toEqual(['second'])
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    board.post('third')
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('shows the same notice once', () => {
    const board = createNoticeBoard()
    board.post('same')
    board.post('same')
    expect(board.list()).toHaveLength(1)
  })
})
