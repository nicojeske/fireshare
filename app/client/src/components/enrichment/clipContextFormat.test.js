import { describe, expect, it } from 'vitest'
import { forceRerunWarning, stepStatus, unfinishedSteps } from './clipContextFormat'

describe('unfinishedSteps / stepStatus', () => {
  it('counts missing known steps as unfinished', () => {
    const steps = { ebur128: { status: 'done' }, scribe: { status: 'done' } }
    expect(unfinishedSteps(steps)).toEqual(['embed', 'gemini'])
    expect(stepStatus(steps)).toEqual({ label: 'In progress: embed, gemini', color: 'info' })
  })
  it('reports failed steps and all-done', () => {
    const done = { ebur128: { status: 'done' }, scribe: { status: 'done' }, embed: { status: 'done' }, gemini: { status: 'done' } }
    expect(stepStatus(done).color).toBe('success')
    expect(stepStatus({ ...done, gemini: { status: 'failed' } })).toEqual({ label: 'Failed: gemini', color: 'error' })
  })
})

describe('forceRerunWarning', () => {
  it('says the Correction is deleted when the Clip has one', () => {
    const w = forceRerunWarning({ transcript: { correction: { id: 'c1' } } })
    expect(w.lost).toBe(true)
    expect(w.body).toMatch(/Correction on this Clip is deleted/)
  })
  it('has nothing to lose without a Correction', () => {
    const w = forceRerunWarning({ transcript: { correction: null } })
    expect(w.lost).toBe(false)
    expect(w.body).not.toMatch(/Correction/)
  })
})
