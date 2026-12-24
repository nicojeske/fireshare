import { groupTurns } from '../enrichment/clipTranscript'

// Pure helpers for the review page.

// Any one of these gives an account Clips to review. The server decides Clip by Clip
// (`User.can_review`); this only decides who is offered the review page.
export const REVIEW_PERMISSIONS = ['upload', 'edit_own', 'edit_any']

// Filter chips above the list. `me` is the signed-in username.
export const FILTERS = [
  { key: 'all', label: 'All I may review', keep: () => true },
  { key: 'mine', label: 'My uploads', keep: (c, me) => !!me && c.uploader?.username === me },
  { key: 'started', label: 'Started', keep: (c) => !!c.saved_at },
]

const waited = (a, b) => (a.held_at || '').localeCompare(b.held_at || '') || a.video_id.localeCompare(b.video_id)

// Queue entries -> {groups: [{key, title, items}], flat}. Started (a Correction was saved) comes
// first, each group longest waiting first; `flat` is the drawn order, so J/K walks it. Empty groups are dropped.
export const groupQueue = (items, filterKey, me) => {
  const filter = FILTERS.find((f) => f.key === filterKey) || FILTERS[0]
  const shown = items.filter((c) => filter.keep(c, me)).sort(waited)
  const groups = [
    { key: 'started', title: 'Started', items: shown.filter((c) => c.saved_at) },
    { key: 'not_started', title: 'Not started', items: shown.filter((c) => !c.saved_at) },
  ].filter((g) => g.items.length)
  return { groups, flat: groups.flatMap((g) => g.items) }
}

// The id J (+1) or K (-1) moves the selection to; the first clip when `id` is not in the list.
export const neighbour = (flat, id, delta) => {
  if (!flat.length) return null
  const i = flat.findIndex((c) => c.video_id === id)
  if (i < 0) return flat[0].video_id
  return flat[Math.min(flat.length - 1, Math.max(0, i + delta))].video_id
}

// The first `maxTurns` turns of a Clip Context transcript as lines {speaker, words: [{text, unsure}]},
// the Transcript's word and unsure counts, and whether the excerpt is cut short.
export const excerpt = (transcript, maxTurns = 4) => {
  const turns = groupTurns(transcript).filter((t) => t.words.length)
  const all = turns.flatMap((t) => t.words)
  return {
    lines: turns.slice(0, maxTurns).map((t) => ({ speaker: t.speaker, words: t.words.map((w) => ({ text: w.text, unsure: w.unsure })) })),
    words: all.length,
    unsure: all.filter((w) => w.unsure).length,
    more: turns.length > maxTurns,
  }
}
