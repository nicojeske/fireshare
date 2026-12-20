// The Speakers lane's viewport: pure maths, no React or DOM.
//
// A view is {start, pxPerSecond}: `start` is the source second at the track's left edge, so a time t
// sits at (t - start) * pxPerSecond pixels from it. A Clip has a `duration` in seconds and the track a
// pixel `width`; the track shows `width / pxPerSecond` seconds.

export const MAX_PX_PER_SECOND = 300

export const fitView = (duration, width) => ({ start: 0, pxPerSecond: width / duration })

export const timeToPx = (view, t) => (t - view.start) * view.pxPerSecond
export const pxToTime = (view, px) => view.start + px / view.pxPerSecond

export const minPxPerSecond = (duration, width) => width / duration

export const spanOf = (view, width) => width / view.pxPerSecond

// px per second within the zoom limits: the whole Clip fits at the least, MAX_PX_PER_SECOND at the most.
// null (no zoom yet) is the fit.
export const clampZoom = (pxPerSecond, duration, width) =>
  Math.min(MAX_PX_PER_SECOND, Math.max(minPxPerSecond(duration, width), pxPerSecond ?? 0))

// Pulls a view into its limits: zoom between "whole Clip fits" and MAX_PX_PER_SECOND, and no
// part of the track past either end of the Clip.
export const clampView = (view, duration, width) => {
  const pxPerSecond = clampZoom(view.pxPerSecond, duration, width)
  const start = Math.min(Math.max(0, duration - width / pxPerSecond), Math.max(0, view.start))
  return { start, pxPerSecond }
}

export const panBy = (view, seconds, duration, width) =>
  clampView({ ...view, start: view.start + seconds }, duration, width)

// Zooms by `factor` (>1 in) so that `anchor` stays under the same pixel.
export const zoomAround = (view, factor, anchor, duration, width) => {
  const pxPerSecond = clampZoom(view.pxPerSecond * factor, duration, width)
  return clampView({ start: anchor - timeToPx(view, anchor) / pxPerSecond, pxPerSecond }, duration, width)
}

const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
const MIN_TICK_GAP_PX = 80

export const tickStep = (pxPerSecond) =>
  TICK_STEPS.find((s) => s * pxPerSecond >= MIN_TICK_GAP_PX) || TICK_STEPS[TICK_STEPS.length - 1]

// Multiples of `step` in [from, to], inside the Clip.
export const ticksBetween = (from, to, step, duration) => {
  const out = []
  for (let k = Math.max(0, Math.ceil(from / step - 1e-9)); k * step <= Math.min(to, duration) + 1e-9; k++)
    out.push(Math.round(k * step * 1000) / 1000)
  return out
}

export const tickLabel = (t, step) => {
  if (step >= 1 && t >= 60) return `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`
  return `${step < 1 ? t.toFixed(1) : t}s`
}

const inView = (view, t, width) => t >= view.start && t <= view.start + spanOf(view, width)

// The view that brings t in with the least pan; the same object when t is already visible.
export const revealView = (view, t, duration, width) => {
  if (inView(view, t, width)) return view
  const span = spanOf(view, width)
  return clampView({ ...view, start: t < view.start ? t : t - span }, duration, width)
}

const LEAD = 0.1 // a followed playhead lands this share of a page in from the left edge

// While playing: the same view while t is inside; one page forward once it passes the right
// edge; a jump to t (a little in from the left) when it is elsewhere, e.g. after a seek.
export const followView = (view, t, duration, width) => {
  if (inView(view, t, width)) return view
  const span = spanOf(view, width)
  const page = clampView({ ...view, start: view.start + span }, duration, width)
  if (t > view.start && inView(page, t, width)) return page
  return clampView({ ...view, start: t - span * LEAD }, duration, width)
}

// ---- Waveform ----
// Decoded mono `samples` at `sampleRate` Hz start at source second 0.

// A peak at or below this is no signal at all. A Clip without an audio track gets a generated silent
// extract (digital zeros), so this is far below a quiet recording (a whisper peaks around 0.01).
const SILENCE = 0.0001

export const isSilent = (samples) => {
  for (let i = 0; i < samples.length; i++) if (Math.abs(samples[i]) > SILENCE) return false
  return true
}

// One {min, max} per pixel column of the `width`-px window starting at view.start; null where the
// column lies outside the audio (before 0 or past its end).
export const peakColumns = (samples, sampleRate, view, width) => {
  const EPS = 1e-9
  const cols = new Array(width)
  for (let i = 0; i < width; i++) {
    const t0 = view.start + i / view.pxPerSecond
    const t1 = view.start + (i + 1) / view.pxPerSecond
    const a = Math.max(0, Math.floor(t0 * sampleRate + EPS))
    if (t1 <= 0 || a >= samples.length) {
      cols[i] = null
      continue
    }
    const b = Math.min(samples.length, Math.max(a + 1, Math.ceil(t1 * sampleRate - EPS)))
    let min = samples[a]
    let max = min
    for (let k = a + 1; k < b; k++) {
      const v = samples[k]
      if (v < min) min = v
      else if (v > max) max = v
    }
    cols[i] = { min, max }
  }
  return cols
}
