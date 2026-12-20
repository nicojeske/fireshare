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

// Pulls a view into its limits: zoom between "whole Clip fits" and MAX_PX_PER_SECOND, and no
// part of the track past either end of the Clip.
export const clampView = (view, duration, width) => {
  const pxPerSecond = Math.min(MAX_PX_PER_SECOND, Math.max(minPxPerSecond(duration, width), view.pxPerSecond))
  const start = Math.min(Math.max(0, duration - width / pxPerSecond), Math.max(0, view.start))
  return { start, pxPerSecond }
}

export const panBy = (view, seconds, duration, width) => clampView({ ...view, start: view.start + seconds }, duration, width)

// Zooms by `factor` (>1 in) so that `anchor` stays under the same pixel.
export const zoomAround = (view, factor, anchor, duration, width) => {
  const pxPerSecond = Math.min(MAX_PX_PER_SECOND, Math.max(minPxPerSecond(duration, width), view.pxPerSecond * factor))
  return clampView({ start: anchor - timeToPx(view, anchor) / pxPerSecond, pxPerSecond }, duration, width)
}
