import { unfinishedSteps } from './clipContextFormat'

// Quality flags for a Clip Context, computed in the browser from the context JSON.
// Each flag is {id, label, t?}; `t` (a source second) makes it a time-based flag: it marks the
// strip and jumps there. No language detection.

// Slack before a Key Moment counts as ending too early.
export const KEY_MOMENT_SLACK = 0.5

const lastLaughter = (cues) =>
  cues
    .filter((c) => c.kind === 'laughter')
    .reduce((last, c) => (!last || (c.end ?? c.t) > (last.end ?? last.t) ? c : last), null)

// `speakers` overrides the context's Speakers (live state after naming a Speaker).
export const qualityFlags = (ctx, speakers = ctx?.transcript?.speakers) => {
  const flags = []
  const km = ctx?.visual?.key_moment
  const laugh = lastLaughter(ctx?.audio_cues || [])
  if (km && laugh) {
    const laughEnd = laugh.end ?? laugh.t
    if (laughEnd - km.reaction_end > KEY_MOMENT_SLACK) {
      flags.push({ id: 'key-moment-early', label: 'Key Moment ends before the last laughter', t: laughEnd })
    }
  }
  const anon = (speakers || []).filter((s) => s.status !== 'confirmed').length
  if (anon) flags.push({ id: 'anonymous-speakers', label: `${anon} anonymous Speaker${anon === 1 ? '' : 's'}` })
  const open = unfinishedSteps(ctx?.steps)
  if (open.length) flags.push({ id: 'steps-not-done', label: `Steps not done: ${open.join(', ')}` })
  if (!ctx?.visual?.visual_summary) flags.push({ id: 'no-visual-summary', label: 'No visual summary' })
  return flags
}
