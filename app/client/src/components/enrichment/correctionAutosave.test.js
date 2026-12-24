import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAutosaver, outdatedNotice } from './correctionAutosave'

const body = (n) => ({ words: [{ text: `v${n}`, start: 0, end: 1, speaker: 'speaker_0' }], persons: {} })
const refusal = (status, data) => Object.assign(new Error('refused'), { response: { status, data } })

// A send() whose calls stay pending until the test settles them.
const fakeServer = () => {
  const calls = []
  const send = vi.fn((b) => new Promise((resolve, reject) => calls.push({ body: b, resolve, reject })))
  return { send, calls }
}

describe('createAutosaver', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('sends one whole save a while after the last edit, starting a Correction', async () => {
    const { send, calls } = fakeServer()
    const saver = createAutosaver({ send, delay: 1500 })
    saver.edit(body(1))
    await vi.advanceTimersByTimeAsync(1000)
    saver.edit(body(2))
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(calls.map((c) => c.body)).toEqual([{ extends: null, revision: null, ...body(2) }])
  })

  it('states the Correction and revision the editor opened with', async () => {
    const { send, calls } = fakeServer()
    const saver = createAutosaver({ send, correction: { id: 'c0', revision: 4 }, delay: 10 })
    saver.edit(body(1))
    await vi.advanceTimersByTimeAsync(10)
    expect(calls[0].body).toMatchObject({ extends: 'c0', revision: 4 })
    calls[0].resolve({ id: 'c0', revision: 5 })
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.state().status).toBe('saved')
  })

  it('holds an edit made while a save is in flight, then bases it on what that save returned', async () => {
    const { send, calls } = fakeServer()
    const saver = createAutosaver({ send, delay: 10 })
    saver.edit(body(1))
    await vi.advanceTimersByTimeAsync(10)
    saver.edit(body(2))
    await vi.advanceTimersByTimeAsync(50)
    expect(calls).toHaveLength(1)
    calls[0].resolve({ id: 'c1', revision: 1 })
    await vi.advanceTimersByTimeAsync(10)
    expect(calls.map((c) => c.body)).toEqual([
      { extends: null, revision: null, ...body(1) },
      { extends: 'c1', revision: 1, ...body(2) },
    ])
  })

  it('reports a reset refusal once and sends nothing more', async () => {
    const { send, calls } = fakeServer()
    const onReset = vi.fn()
    const saver = createAutosaver({ send, correction: { id: 'c0', revision: 1 }, delay: 10, onReset })
    saver.edit(body(1))
    await vi.advanceTimersByTimeAsync(10)
    saver.edit(body(2))
    calls[0].reject(refusal(409, { error: 'The correction was reset.', code: 'correction_reset' }))
    await vi.advanceTimersByTimeAsync(50)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(saver.state().status).toBe('reset')
    saver.edit(body(3))
    await vi.advanceTimersByTimeAsync(50)
    expect(calls).toHaveLength(1)
  })

  it('reports an outdated refusal with who and when, and sends nothing more', async () => {
    const { send, calls } = fakeServer()
    const onOutdated = vi.fn()
    const onReset = vi.fn()
    const saver = createAutosaver({ send, correction: { id: 'c0', revision: 1 }, delay: 10, onReset, onOutdated })
    saver.edit(body(1))
    await vi.advanceTimersByTimeAsync(10)
    saver.edit(body(2)) // waiting behind the refused save: it goes with it
    const settled = saver.settled()
    const tims = { error: 'Changed.', code: 'correction_outdated', id: 'c0', revision: 2, saved_by: { username: 'tim' }, saved_at: '2026-01-02T03:04:05Z' }
    calls[0].reject(refusal(409, tims))
    await vi.advanceTimersByTimeAsync(50)
    expect(onOutdated.mock.calls).toEqual([[tims]])
    expect(onReset).not.toHaveBeenCalled()
    expect((await settled).status).toBe('outdated')
    saver.edit(body(3)) // an undo of the old version, say
    saver.flush()
    await vi.advanceTimersByTimeAsync(50)
    expect(calls).toHaveLength(1)
  })

  it("shows Fireshare's refusal for missing rights, and saves again on the next edit", async () => {
    const { send, calls } = fakeServer()
    const saver = createAutosaver({ send, delay: 10 })
    saver.edit(body(1))
    await vi.advanceTimersByTimeAsync(10)
    calls[0].reject(refusal(403, { error: 'You can only edit your own uploads.' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.state()).toMatchObject({ status: 'error', error: 'You can only edit your own uploads.' })
    saver.edit(body(2))
    await vi.advanceTimersByTimeAsync(10)
    expect(calls).toHaveLength(2)
  })

  it('flush sends a pending edit at once', async () => {
    const { send, calls } = fakeServer()
    const saver = createAutosaver({ send, delay: 1500 })
    saver.edit(body(1))
    saver.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveLength(1)
  })

  it('settled resolves once the last edit is stored', async () => {
    const { send, calls } = fakeServer()
    const saver = createAutosaver({ send, delay: 10 })
    const done = vi.fn()
    saver.edit(body(1))
    saver.flush()
    saver.settled().then(done)
    await vi.advanceTimersByTimeAsync(0)
    expect(done).not.toHaveBeenCalled()
    calls[0].resolve({ id: 'c1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toHaveBeenCalled()
    const idle = vi.fn()
    saver.settled().then(idle)
    await vi.advanceTimersByTimeAsync(0)
    expect(idle).toHaveBeenCalled()
  })
})

describe('outdatedNotice', () => {
  it('names who changed the Clip and when', () => {
    const notice = outdatedNotice({ saved_by: { display_name: 'Tim', username: 'tim01' }, saved_at: '2026-01-02T03:04:05Z' })
    expect(notice).toContain('Tim changed this clip')
    expect(notice).toContain('2026')
    expect(notice).toContain('last edit was not saved')
  })

  it('says someone when the account is gone', () => {
    expect(outdatedNotice({ saved_by: null, saved_at: null })).toMatch(/^Someone changed this clip\./)
  })
})
