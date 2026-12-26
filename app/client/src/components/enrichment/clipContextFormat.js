// Pure helpers for the Clip Context card.
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// A Clip without Enrichment has no steps; the card then stays hidden.
export const hasEnrichment = (ctx) => Boolean(ctx && ctx.steps && Object.keys(ctx.steps).length > 0)

// Enrichment steps in pipeline order; one absent from a Clip's steps shows as missing.
export const KNOWN_STEPS = ['ebur128', 'scribe', 'embed', 'gemini']

// Rows for the Details tab: every known step plus any unknown one, {step, status, finished_at, error, warning}.
export const stepRows = (steps) => {
  const have = steps || {}
  const names = [...KNOWN_STEPS, ...Object.keys(have).filter((k) => !KNOWN_STEPS.includes(k))]
  return names.map((step) =>
    have[step]
      ? { step, status: have[step].status, finished_at: have[step].finished_at, error: have[step].error, warning: have[step].warning || null }
      : { step, status: 'missing', finished_at: null, error: null, warning: null }
  )
}

// Names of steps not done: failed, in progress, or known but missing entirely.
export const unfinishedSteps = (steps) => stepRows(steps).filter((r) => r.status !== 'done').map((r) => r.step)

// Header status over all Enrichment steps: {label, color} (MUI chip colours).
export const stepStatus = (steps) => {
  const rows = stepRows(steps)
  const failed = rows.filter((r) => r.status === 'failed').map((r) => r.step)
  if (failed.length) return { label: `Failed: ${failed.join(', ')}`, color: 'error' }
  const open = unfinishedSteps(steps)
  if (open.length) return { label: `In progress: ${open.join(', ')}`, color: 'info' }
  const gaps = rows.filter((r) => r.warning).map((r) => r.step)
  if (gaps.length) return { label: `Done with gaps: ${gaps.join(', ')}`, color: 'warning' }
  return { label: `${rows.length}/${rows.length} steps done`, color: 'success' }
}

// Confirmation shown before a forced transcription re-run; with a Correction it says the Correction is lost.
export const forceRerunWarning = (ctx) => {
  const corrected = Boolean(ctx?.transcript?.correction)
  return {
    title: 'Force transcription re-run?',
    body: corrected
      ? 'The Correction on this Clip is deleted for good and the Clip is transcribed again. The new Transcript is unreviewed, and Gemini waits for your review again.'
      : 'This Clip is transcribed again. The new Transcript is unreviewed, and Gemini waits for your review again.',
    lost: corrected,
  }
}

// The server's Review states (a Clip Context `review.state`).
export const REVIEW_STATE = { AWAITING: 'awaiting_review', REVIEWED: 'reviewed', SKIPPED: 'skipped' }

const REVIEW_LABEL = { [REVIEW_STATE.AWAITING]: 'Awaiting review', [REVIEW_STATE.REVIEWED]: 'Reviewed', [REVIEW_STATE.SKIPPED]: 'Review skipped' }
const REVIEW_COLOR = { [REVIEW_STATE.AWAITING]: 'warning', [REVIEW_STATE.REVIEWED]: 'success', [REVIEW_STATE.SKIPPED]: 'default' }

// Display name of a server user mention ({display_name | name | username}), or null.
export const personName = (u) => (u && (u.display_name || u.name || u.username)) || null

// A server timestamp in the viewer's locale, or null. One without a zone (no Z, no
// +hh:mm offset) is UTC; appending Z to one that has an offset would make it Invalid Date.
const HAS_ZONE = /(Z|[+-]\d{2}:?\d{2})$/i
export const whenText = (iso) => (iso ? new Date(HAS_ZONE.test(iso) ? iso : `${iso}Z`).toLocaleString() : null)

// Review state of a Clip Context `review` section for display:
// {label, color, detail, saved} -> null when the Clip has no Review state and no saved Correction.
// detail: "by Ann, <when>" or "automatically, <when>"; saved: "Last saved by Ann, <when>".
export const reviewSummary = (review) => {
  if (!review) return null
  const label = REVIEW_LABEL[review.state] || null
  const by = personName(review.by)
  const at = whenText(review.at)
  let detail = null
  if (label) {
    const who = by ? `by ${by}` : review.automatic ? 'automatically' : null
    detail = [who, at].filter(Boolean).join(', ') || null
  }
  const savedBy = personName(review.saved_by)
  const savedAt = whenText(review.saved_at)
  const saved = savedAt ? `Last saved ${[savedBy ? `by ${savedBy}` : null, savedAt].filter(Boolean).join(', ')}` : null
  if (!label && !saved) return null
  return { label, color: REVIEW_COLOR[review.state] || 'default', detail, saved }
}
