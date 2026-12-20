// The Speakers lane's vertical layout and pointer routing: pure maths, no React or DOM.
//
// Top to bottom the track is: the ruler, one row per Speaker (ROW_H tall, in label order), the
// waveform, the Laughter row, a little padding and room for the horizontal scrollbar. All y values
// are pixels from the track's top edge.

export const RULER_H = 18
export const ROW_H = 44
export const WAVE_H = 48
export const LAUGH_H = 14
const PAD = 4
const SCROLLBAR = 16
const LANE_CHROME = 64 // the lane card's border, padding and header line, measured in the browser, plus the scroller's own scrollbar
const MIN_LANE_H = 120
const MAX_LANE_SHARE = 0.8 // the stage keeps at least a fifth of the editor
const DEFAULT_LANE_SHARE = 0.6
const STORAGE_KEY = 'fireshare.editor.laneHeight'

export const laneLayout = (rowCount) => {
  const waveY = RULER_H + rowCount * ROW_H
  const laughY = waveY + WAVE_H
  return {
    rowCount,
    rowTop: (i) => RULER_H + i * ROW_H,
    waveY,
    laughY,
    height: laughY + LAUGH_H + PAD + SCROLLBAR,
  }
}

// {zone: 'ruler' | 'row' | 'wave' | 'laugh', row?} at y.
export const zoneAt = (layout, y) => {
  if (y < RULER_H) return { zone: 'ruler' }
  if (y < layout.waveY) return { zone: 'row', row: Math.floor((y - RULER_H) / ROW_H) }
  if (y < layout.laughY) return { zone: 'wave' }
  return { zone: 'laugh' }
}

export const rowAtY = (layout, y) => {
  const z = zoneAt(layout, y)
  return z.zone === 'row' ? z.row : -1
}

// The row a dragged word is dropped on: the row under y, the first row above them, and rowCount
// (a new Speaker) anywhere below the last row.
export const dropRowAt = (layout, y) => {
  if (y < RULER_H) return 0
  return y >= layout.waveY ? layout.rowCount : rowAtY(layout, y)
}

// The lane card's height when the user has not dragged the splitter: every row fits, up to 60% of the editor.
export const defaultLaneHeight = (rowCount, editorHeight) =>
  Math.min(laneLayout(rowCount).height + LANE_CHROME, Math.floor(editorHeight * DEFAULT_LANE_SHARE))

export const clampLaneHeight = (h, editorHeight) =>
  Math.max(MIN_LANE_H, Math.min(Math.floor(editorHeight * MAX_LANE_SHARE), Math.round(h)))

export const loadLaneHeight = (storage) => {
  try {
    const n = Number(storage && storage.getItem(STORAGE_KEY))
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

export const saveLaneHeight = (storage, h) => {
  try {
    if (storage) storage.setItem(STORAGE_KEY, String(Math.round(h)))
  } catch {
    // storage full or blocked: the size just is not remembered
  }
}

// Ids of the word blocks a rectangle touches: {a, b} seconds and {y0, y1} track pixels, each in any
// order. A block touches when it overlaps in time (a shared edge counts) and lies in a row the rectangle spans.
export const wordsInRect = (words, labels, layout, rect) => {
  const t0 = Math.min(rect.a, rect.b)
  const t1 = Math.max(rect.a, rect.b)
  const y0 = Math.min(rect.y0, rect.y1)
  const y1 = Math.max(rect.y0, rect.y1)
  return words
    .filter((w) => {
      const r = labels.indexOf(w.speaker)
      if (r < 0 || w.end < t0 || w.start > t1) return false
      const top = layout.rowTop(r)
      return top < y1 && top + ROW_H > y0
    })
    .map((w) => w.id)
}

// What a pointer-down starts. `zone` comes from zoneAt; the flags say what is under the pointer.
//   boundary   drag a turn boundary          handle   retime a word's edge
//   word       click selects, drag moves     toggle   Shift+click adds or removes the word
//   turn       click selects the turn        marquee  Shift+drag selection rectangle
//   row-empty  drag on empty row space (a drag draws a word; a click seeks)
//   range      drag in the ruler, waveform or Laughter row selects a time range
export const gestureFor = ({ zone, shift, boundary, onWord, handle, onTurn }) => {
  if (boundary) return 'boundary'
  if (onWord) return handle ? 'handle' : shift ? 'toggle' : 'word'
  if (zone !== 'row') return 'range'
  if (shift) return 'marquee'
  return onTurn ? 'turn' : 'row-empty'
}
