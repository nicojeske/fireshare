import React from 'react'
import { peakColumns } from './laneView'

// Draws the waveform row on a canvas the width of the visible track, from the view's current start.
// `viewRef` holds the lane's view; `draw()` redraws it (after a scroll) and runs by itself whenever
// the audio, the trim, the width or the zoom changes. A source second the trim cuts out is dimmed.
// -> {canvasRef, draw}
export const useWaveformCanvas = ({ waveform, trim, width, pxPerSecond, viewRef, height }) => {
  const canvasRef = React.useRef(null)
  const latest = React.useRef({})
  latest.current = { waveform, trim, width }
  const draw = React.useCallback(() => {
    const canvas = canvasRef.current
    const { waveform: audio, trim: cut, width: w } = latest.current
    const view = viewRef.current
    if (!canvas || !w || !view.pxPerSecond) return
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(height * dpr)
    }
    const ctx = canvas.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, height)
    if (!audio || audio.status !== 'ready') return
    const columns = peakColumns(audio.samples, audio.sampleRate, view, w)
    const middle = height / 2
    columns.forEach((peak, i) => {
      if (!peak) return
      const t = view.start + (i + 0.5) / view.pxPerSecond
      const trimmedOut = cut && (t < cut.start || (cut.end != null && t > cut.end))
      ctx.fillStyle = trimmedOut ? '#FFFFFF2E' : '#7FB4FF'
      const top = middle - Math.min(1, peak.max) * middle
      ctx.fillRect(i, top, 1, Math.max(1, middle - Math.max(-1, peak.min) * middle - top))
    })
  }, [viewRef, height])
  React.useLayoutEffect(draw, [draw, waveform, trim, width, pxPerSecond])
  return { canvasRef, draw }
}
