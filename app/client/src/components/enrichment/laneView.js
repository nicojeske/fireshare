// The Speakers lane's viewport: pure maths, no React or DOM.
//
// A view is {start, pxPerSecond}: `start` is the source second at the track's left edge, so a time t
// sits at (t - start) * pxPerSecond pixels from it. A Clip has a `duration` in seconds and the track a
// pixel `width`; the track shows `width / pxPerSecond` seconds.

export const MAX_PX_PER_SECOND = 300

export const fitView = (duration, width) => ({ start: 0, pxPerSecond: width / duration })

export const timeToPx = (view, t) => (t - view.start) * view.pxPerSecond
export const pxToTime = (view, px) => view.start + px / view.pxPerSecond
