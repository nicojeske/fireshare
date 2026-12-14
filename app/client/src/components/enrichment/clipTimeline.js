import { seekTarget } from './clipSeek'
import { mmss } from './clipContextFormat'

const SOURCE_ORDER = ['ebur128', 'scribe', 'gemini']

// Strip model from a Clip Context: Key Moment span, visual events and one cue lane per source
// (only sources that have cues). Times stay source seconds; `outside` flags items the trimmed
// file does not contain (dimmed, not seekable). The range always spans the whole source.
export const buildTimeline = (ctx, trim) => {
  const outside = (t) => seekTarget(t, trim) === null
  const v = ctx.visual || {}
  const km = v.key_moment
  const keyMoment = km
    ? {
        start: km.setup_start,
        payoff: km.payoff,
        end: km.reaction_end,
        outside: outside(km.setup_start),
        payoffOutside: outside(km.payoff),
      }
    : null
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

// Narrow-screen strip: every source in one time-sorted row. Items {kind: key|payoff|event|cue,
// source (cues), t, end, title, outside}; the title doubles as the tap detail line.
export const mergeLanes = ({ keyMoment, events, lanes }) => {
  const items = []
  if (keyMoment) {
    items.push({
      kind: 'key',
      t: keyMoment.start,
      end: keyMoment.end,
      title: `Key Moment ${mmss(keyMoment.start)} - ${mmss(keyMoment.end)}`,
      outside: keyMoment.outside,
    })
    items.push({ kind: 'payoff', t: keyMoment.payoff, title: `Payoff ${mmss(keyMoment.payoff)}`, outside: keyMoment.payoffOutside })
  }
  for (const e of events) {
    items.push({ kind: 'event', t: e.t, title: `${mmss(e.t)} ${e.type ? `${e.type}: ` : ''}${e.desc || ''}`, outside: e.outside })
  }
  for (const lane of lanes) {
    for (const c of lane.cues) {
      items.push({
        kind: 'cue',
        source: lane.source,
        t: c.t,
        end: c.end,
        title: `${mmss(c.t)} ${c.kind}${c.desc ? `: ${c.desc}` : ''}`,
        outside: c.outside,
      })
    }
  }
  const rank = { key: 0, payoff: 1, event: 2, cue: 3 }
  return items.sort((a, b) => a.t - b.t || rank[a.kind] - rank[b.kind])
}

// Item to select for a tap at source second `t`; null when nothing is within `tolerance` seconds.
// Point items (cues, events, payoff) beat spans (Key Moment, laughter spans): the Key Moment
// would otherwise swallow every tap inside it. Among equals the closest wins.
export const nearestItem = (items, t, tolerance) => {
  let best = null
  let bestKey = null
  for (const it of items) {
    const span = it.end != null && it.end > it.t
    const end = span ? it.end : it.t
    const dist = t < it.t ? it.t - t : t > end ? t - end : 0
    if (dist > tolerance) continue
    const key = [span ? 1 : 0, dist]
    if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
      best = it
      bestKey = key
    }
  }
  return best
}
