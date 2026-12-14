// Pure helpers for the Clip Context card.
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// A Clip without Enrichment has no steps; the card then stays hidden.
export const hasEnrichment = (ctx) => Boolean(ctx && ctx.steps && Object.keys(ctx.steps).length > 0)

// Enrichment steps in pipeline order; one absent from a Clip's steps shows as missing.
export const KNOWN_STEPS = ['ebur128', 'scribe', 'embed', 'gemini']

// Rows for the Details tab: every known step plus any unknown one, {step, status, finished_at, error}.
export const stepRows = (steps) => {
  const have = steps || {}
  const names = [...KNOWN_STEPS, ...Object.keys(have).filter((k) => !KNOWN_STEPS.includes(k))]
  return names.map((step) =>
    have[step]
      ? { step, status: have[step].status, finished_at: have[step].finished_at, error: have[step].error }
      : { step, status: 'missing', finished_at: null, error: null }
  )
}

// Header status over all Enrichment steps: {label, color} (MUI chip colours).
export const stepStatus = (steps) => {
  const all = Object.entries(steps || {})
  const failed = all.filter(([, s]) => s.status === 'failed').map(([k]) => k)
  if (failed.length) return { label: `Failed: ${failed.join(', ')}`, color: 'error' }
  const open = all.filter(([, s]) => s.status !== 'done')
  if (open.length) return { label: `In progress: ${open.map(([k]) => k).join(', ')}`, color: 'info' }
  return { label: `${all.length}/${all.length} steps done`, color: 'success' }
}
