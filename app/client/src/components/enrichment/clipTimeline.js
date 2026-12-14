import { seekTarget } from './clipSeek'

const SOURCE_ORDER = ['ebur128', 'scribe', 'gemini']

// Strip model from a Clip Context: Key Moment span, visual events and one cue lane per source
// (only sources that have cues). Times stay source seconds; `outside` flags items the trimmed
// file does not contain (dimmed, not seekable). The range always spans the whole source.
export const buildTimeline = (ctx, trim) => {
  const outside = (t) => seekTarget(t, trim) === null
  const v = ctx.visual || {}
  const km = v.key_moment
  const keyMoment = km ? { start: km.setup_start, payoff: km.payoff, end: km.reaction_end } : null
  const events = (v.visual_events || []).map((e) => ({ ...e, outside: outside(e.t) }))

  const bySource = {}
  for (const c of ctx.audio_cues || []) {
    ;(bySource[c.source] = bySource[c.source] || []).push({ ...c, outside: outside(c.t) })
  }
  const sources = Object.keys(bySource).sort((a, b) => {
    const ia = SOURCE_ORDER.indexOf(a)
    const ib = SOURCE_ORDER.indexOf(b)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })
  const lanes = sources.map((source) => ({ source, cues: bySource[source] }))

  const times = [
    ...(trim && trim.end != null ? [trim.end] : []),
    ctx.clip && ctx.clip.duration,
    keyMoment && keyMoment.end,
    ...events.map((e) => e.t),
    ...lanes.flatMap((l) => l.cues.map((c) => c.end ?? c.t)),
  ].filter((t) => typeof t === 'number' && Number.isFinite(t))
  return { keyMoment, events, lanes, range: { start: 0, end: Math.max(0, ...times) } }
}
