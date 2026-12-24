import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReviewing, reviewingText } from './reviewing'

const tim = { username: 'tim', display_name: 'Tim' }
const ana = { username: 'ana', display_name: null, name: 'Ana' }

describe('reviewingText', () => {
  it('names everybody who is reviewing', () => {
    expect(reviewingText([tim])).toBe('Tim is reviewing')
    expect(reviewingText([tim, ana])).toBe('Tim and Ana are reviewing')
    expect(reviewingText([tim, ana, { username: 'bo' }])).toBe('Tim, Ana and bo are reviewing')
  })
  it('is null when nobody is, or the server does not say', () => {
    expect(reviewingText([])).toBeNull()
    expect(reviewingText(undefined)).toBeNull()
  })
})

describe('createReviewing', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  // A server whose report calls stay pending until the test settles them.
  const setup = () => {
    const calls = []
    const report = vi.fn((onlyIfFree) => new Promise((resolve, reject) => calls.push({ onlyIfFree, resolve, reject })))
    const leave = vi.fn(() => Promise.resolve())
    const states = []
    const r = createReviewing({ report, leave, onChange: (s) => states.push(s) })
    const settle = async (how, value) => {
      calls[calls.length - 1][how](value)
      await vi.advanceTimersByTimeAsync(0)
    }
    return { r, calls, leave, settle, last: () => states[states.length - 1] }
  }
  const free = { reported: true, reviewing: [] }
  const taken = { reported: false, reviewing: [tim] }

  it('reports a free clip, renews every 30 seconds and withdraws on leaving', async () => {
    const { r, calls, leave, settle, last } = setup()
    r.start()
    expect(calls.map((c) => c.onlyIfFree)).toEqual([true])
    await settle('resolve', free)
    expect(last()).toEqual({ status: 'open', others: [] })
    await vi.advanceTimersByTimeAsync(30000)
    expect(calls.map((c) => c.onlyIfFree)).toEqual([true, false])
    await settle('resolve', free)
    r.stop()
    await vi.advanceTimersByTimeAsync(120000)
    expect(leave).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(2)
  })

  it('asks when someone else has the clip, and reports nothing until that is answered', async () => {
    const { r, calls, leave, settle, last } = setup()
    r.start()
    await settle('resolve', taken)
    expect(last()).toEqual({ status: 'taken', others: [tim] })
    await vi.advanceTimersByTimeAsync(120000)
    expect(calls).toHaveLength(1)
    r.openAnyway()
    expect(last()).toEqual({ status: 'open', others: [tim] })
    expect(calls.map((c) => c.onlyIfFree)).toEqual([true, false])
    await settle('resolve', { reported: true, reviewing: [tim] })
    r.stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it('withdraws nothing after Cancel: the same account may have the clip open elsewhere', async () => {
    const { r, leave, settle } = setup()
    r.start()
    await settle('resolve', taken)
    r.stop()
    r.leaveNow()
    await vi.advanceTimersByTimeAsync(60000)
    expect(leave).not.toHaveBeenCalled()
  })

  it('shows who joins and who leaves again, without asking', async () => {
    const { r, settle, last } = setup()
    r.start()
    await settle('resolve', free)
    await vi.advanceTimersByTimeAsync(30000)
    await settle('resolve', { reported: true, reviewing: [ana] })
    expect(last()).toEqual({ status: 'open', others: [ana] })
    await vi.advanceTimersByTimeAsync(30000)
    await settle('resolve', free)
    expect(last()).toEqual({ status: 'open', others: [] })
  })

  it('opens the clip when the report fails, and tries again at the next renewal', async () => {
    const { r, calls, settle, last } = setup()
    r.start()
    await settle('reject', new Error('502'))
    expect(last()).toEqual({ status: 'open', others: [] })
    await vi.advanceTimersByTimeAsync(30000)
    expect(calls).toHaveLength(2)
    await settle('reject', new Error('502'))
    await vi.advanceTimersByTimeAsync(30000)
    await settle('resolve', { reported: true, reviewing: [tim] })
    expect(last()).toEqual({ status: 'open', others: [tim] })
  })

  it('withdraws only after a report still on its way has arrived', async () => {
    const { r, leave, settle } = setup()
    r.start()
    r.stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(leave).not.toHaveBeenCalled()
    await settle('resolve', free)
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it('withdraws at once when the page goes away', async () => {
    const { r, leave, settle } = setup()
    r.start()
    await settle('resolve', free)
    r.leaveNow()
    expect(leave).toHaveBeenCalledTimes(1)
  })
})
