// Pure helpers for the Transcript tab: grouping words into turns, locating the current word and
// windowing a long list of variable-height turns. Times are source seconds (see clipSeek.js).

// Turns with their words. The flat, time-sorted words are split to turns by time and Speaker (turns
// of different Speakers may overlap: Crosstalk); `unsure` marks a word the transcription may have misheard
// (the server decides the threshold).
export const groupTurns = (transcript) => {
  const turns = (transcript && transcript.turns) || []
  const words = (transcript && transcript.words) || []
  const out = turns.map((t, i) => ({ id: i, speaker: t.speaker, start: t.start, end: t.end, words: [] }))
  const at = new Map() // speaker -> index of the turn the next word of that Speaker is looked for from
  for (const w of words) {
    const mine = out.filter((t) => t.speaker === w.speaker)
    const own = mine.length ? mine : out // a word with no Speaker of its own turns joins by time alone
    let i = at.get(w.speaker) || 0
    while (i < own.length - 1 && w.start > own[i].end + 1e-6) i++
    at.set(w.speaker, i)
    if (own[i]) own[i].words.push({ text: w.text, start: w.start, end: w.end, unsure: !!w.unsure })
  }
  return out
}

// {turn, word} indices of the last word that has started at time t, or null before the first.
export const currentPosition = (turns, t) => {
  let lo = 0
  let hi = turns.length - 1
  let ti = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (turns[mid].words.length && turns[mid].words[0].start <= t) {
      ti = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  while (ti >= 0 && !turns[ti].words.length) ti--
  if (ti < 0) return null
  const ws = turns[ti].words
  lo = 0
  hi = ws.length - 1
  let wi = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (ws[mid].start <= t) {
      wi = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return { turn: ti, word: wi }
}

// Prefix sums of heights: offsets[i] is the top of item i, offsets[n] the total height.
export const buildOffsets = (heights) => {
  const o = [0]
  for (const h of heights) o.push(o[o.length - 1] + h)
  return o
}

// Half-open [from, to) item range intersecting the viewport, widened by `overscan` items.
export const visibleRange = (offsets, scrollTop, viewportH, overscan = 3) => {
  const n = offsets.length - 1
  if (n <= 0) return { from: 0, to: 0 }
  const find = (y) => {
    let lo = 0
    let hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (offsets[mid] <= y) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const first = find(Math.max(0, scrollTop))
  const last = find(Math.max(0, scrollTop + viewportH - 1))
  return { from: Math.max(0, first - overscan), to: Math.min(n, last + 1 + overscan) }
}

const WORD_PX = 48 // rough average width of a word plus its gap
const LINE_PX = 22
const TURN_CHROME_PX = 34 // Speaker label row plus spacing

// Height guess for a turn that has not been measured yet.
export const estimateHeight = (turn, width) => {
  const perLine = Math.max(1, Math.floor((width || 300) / WORD_PX))
  return TURN_CHROME_PX + Math.max(1, Math.ceil(turn.words.length / perLine)) * LINE_PX
}

// "Ana" for a named Speaker, "Speaker N" for anonymous ones (labels are speaker_0, speaker_1, ...).
export const speakerName = (speaker, label) => {
  if (speaker && speaker.status === 'confirmed' && speaker.name) return speaker.name
  const l = (speaker && speaker.label) || label
  const m = /(\d+)$/.exec(l || '')
  return m ? `Speaker ${Number(m[1]) + 1}` : l || 'Speaker'
}
