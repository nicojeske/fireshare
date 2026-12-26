import { describe, expect, it } from 'vitest'
import { forceRerunWarning, reviewSummary, stepRows, stepStatus, unfinishedSteps, personName, REVIEW_STATE, whenText } from './clipContextFormat'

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

describe('a done step that left something out', () => {
  it('shows in the header and in its row', () => {
    const steps = { ebur128: { status: 'done' }, scribe: { status: 'done', warning: 'No laughter' }, embed: { status: 'done' }, gemini: { status: 'done' } }
    expect(stepStatus(steps)).toEqual({ label: 'Done with gaps: scribe', color: 'warning' })
    expect(stepRows(steps)[1].warning).toBe('No laughter')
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

describe('reviewSummary', () => {
  it('is null without state or save', () => {
    expect(reviewSummary(null)).toBeNull()
    expect(reviewSummary({ state: null, by: null, at: null, automatic: false, saved_by: null, saved_at: null })).toBeNull()
  })
  it('names who and when for a manual mark, plus the last save', () => {
    const s = reviewSummary({ state: 'reviewed', by: { display_name: 'Ann' }, at: '2026-01-02T03:04:05', automatic: false, saved_by: { username: 'bob' }, saved_at: '2026-01-02T03:00:00' })
    expect(s.label).toBe('Reviewed')
    expect(s.color).toBe('success')
    expect(s.detail).toMatch(/^by Ann, /)
    expect(s.saved).toMatch(/^Last saved by bob, /)
  })
  it('says automatically for automatic states', () => {
    const s = reviewSummary({ state: 'awaiting_review', by: null, at: '2026-01-02T03:04:05', automatic: true, saved_by: null, saved_at: null })
    expect(s.label).toBe('Awaiting review')
    expect(s.detail).toMatch(/^automatically, /)
    expect(s.saved).toBeNull()
  })
})

describe('personName', () => {
  it('prefers display name, then name, then username', () => {
    expect(personName({ display_name: 'Ann', name: 'a', username: 'ann1' })).toBe('Ann')
    expect(personName({ username: 'ann1' })).toBe('ann1')
    expect(personName(null)).toBeNull()
    expect(personName({})).toBeNull()
  })
})

describe('whenText', () => {
  it('reads a timestamp without Z as UTC, like one with it', () => {
    expect(whenText('2026-01-02T03:04:05')).toBe(whenText('2026-01-02T03:04:05Z'))
    expect(whenText(null)).toBeNull()
  })
  it('reads a timestamp with a UTC offset as that instant, not Invalid Date', () => {
    expect(whenText('2026-12-18T17:28:54.062604+00:00')).toBe(whenText('2026-12-18T17:28:54.062Z'))
    expect(whenText('2026-12-18T18:28:54+01:00')).toBe(whenText('2026-12-18T17:28:54Z'))
    expect(whenText('2026-12-18T17:28:54.062604+00:00')).not.toMatch(/Invalid/)
  })
})

describe('REVIEW_STATE', () => {
  it('matches the server states', () => {
    expect(Object.values(REVIEW_STATE).sort()).toEqual(['awaiting_review', 'reviewed', 'skipped'])
  })
})
