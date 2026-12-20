import React from 'react'
import { Box, Tooltip, Typography } from '@mui/material'
import { speakerColour } from './speakerStyle'
import { planRetime, RETIME } from './correctionModel'
import {
  clampView,
  clampZoom,
  fitView,
  followView,
  pxToTime,
  revealView,
  spanOf,
  tickLabel,
  ticksBetween,
  tickStep,
  zoomAround,
} from './laneView'
import { useWaveformCanvas } from './useWaveformCanvas'

const RULER = 18
const ROW = 30
const WAVE = 48 // the waveform row, above Words
const WORDS_H = 34 // the Words row: a word track of blocks
const LAUGH = 14
const PAD = 4
const HANDLE_PX = 6 // a word block's edge handle
const TEXT_MIN_PX = 28 // a block this wide shows its text
const LABEL_W = 160

// Every row's top edge and the lane's height, from the row heights above, in one place.
const geometry = (rowCount) => {
  const waveY = RULER + rowCount * ROW // the waveform row
  const ticksY = waveY + WAVE // the Words row
  return { waveY, ticksY, laughY: ticksY + WORDS_H, height: ticksY + WORDS_H + LAUGH + PAD }
}

const Playhead = ({ playhead, toSource, duration, pxPerSecond }) => {
  const t = toSource(React.useSyncExternalStore(playhead.subscribe, playhead.get))
  return (
    <Box
      sx={{
        position: 'absolute',
        left: `${Math.min(Math.max(t, 0), duration) * pxPerSecond}px`,
        top: 0,
        bottom: 0,
        borderLeft: '2px solid #F44336',
        pointerEvents: 'none',
        zIndex: 3,
      }}
    />
  )
}

// Speakers lane: a row per Speaker (numbered for the 1–9 keys) with turn bars over word ticks,
// unsure words marked, laughter read-only. Dragging selects a range (onRange({a, b})); clicking a
// turn selects it and seeks; clicking elsewhere clears the selection and seeks. Dragging the line
// between two turns of different Speakers calls onBoundary(before, after, at).
// Words are blocks: a click selects one and seeks, dragging its body moves it, dragging an edge handle
// resizes it (onRetime(id, RETIME mode, t) once, on drop; the block shows the live result).
// The track zooms and scrolls (see laneView.js): Ctrl/Cmd+wheel and pinch zoom around the pointer,
// Shift+wheel, a sideways swipe and the scrollbar pan. While the video plays the view follows the
// playhead a page at a time; a manual pan or zoom pauses that until the next play or seek, and a
// seek out of view brings the time into view. The ref offers {zoomBy(factor), fit()} for the keys.
const TranscriptEditorLane = React.forwardRef((props, ref) => {
  const {
    words,
    turns,
    labels,
    nameOf,
    selected,
    range,
    onRange,
    onSelectTurn,
    onSeek,
    onBoundary,
    onSelectWord,
    onRetime,
    playhead,
    toSource,
    duration,
    laughter,
    videoRef,
    waveform,
    trim,
  } = props
  const scrollerRef = React.useRef(null)
  const trackRef = React.useRef(null) // the full-length track inside the scroller
  const [dragB, setDragB] = React.useState(null) // {i, t}: a boundary being dragged
  const [dragW, setDragW] = React.useState(null) // {id, mode, t}: a word being retimed
  const [width, setWidth] = React.useState(0) // the visible track, px
  const [zoom, setZoom] = React.useState(null) // px per second; null = the whole Clip fits
  const [page, setPage] = React.useState(0) // which screenful the view is on (ruler ticks render around it)
  const minPps = width ? width / duration : 0
  const pps = clampZoom(zoom, duration, width)
  const fitted = pps === minPps
  const x = (sec) => `${sec * pps}px`
  const rowOf = (l) => labels.indexOf(l)
  const live = {} // word id -> {start, end} while a retime is dragged
  if (dragW) for (const c of planRetime(words, dragW.id, dragW.mode, dragW.t, duration)) live[c.id] = c
  const { waveY, ticksY, laughY, height } = geometry(labels.length)

  // The view as last set; its start follows the scroller's scrollLeft.
  const viewRef = React.useRef({ start: 0, pxPerSecond: 0 })
  const pendingStart = React.useRef(null) // a start to scroll to once a new zoom has rendered
  const followRef = React.useRef(true)
  const latest = React.useRef({})
  latest.current = { duration, width, toSource, playhead, videoRef }

  // The waveform row's canvas, redrawn from the view's current start on every zoom, pan and resize.
  const { canvasRef: waveRef, draw: drawWave } = useWaveformCanvas({
    waveform,
    trim,
    width,
    pxPerSecond: pps,
    viewRef,
    height: WAVE,
  })

  React.useLayoutEffect(() => {
    const el = scrollerRef.current
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  React.useLayoutEffect(() => {
    const el = scrollerRef.current
    if (!pps) return
    const start = pendingStart.current ?? viewRef.current.start
    pendingStart.current = null
    el.scrollLeft = start * pps
    viewRef.current = { start: el.scrollLeft / pps, pxPerSecond: pps }
    setPage(Math.floor(viewRef.current.start / (width / pps)))
    drawWave()
  }, [pps, width, drawWave])

  const applyView = React.useCallback((next, manual) => {
    if (manual) followRef.current = false
    const el = scrollerRef.current
    const { width: w } = latest.current
    next = clampView(next, latest.current.duration, w)
    if (Math.abs(next.pxPerSecond - viewRef.current.pxPerSecond) > 1e-9) {
      pendingStart.current = next.start
      viewRef.current = next
      setZoom(next.pxPerSecond)
    } else {
      viewRef.current = next
      el.scrollLeft = next.start * next.pxPerSecond
      setPage(Math.floor(next.start / (w / next.pxPerSecond)))
    }
  }, [])

  const onScroll = () => {
    const el = scrollerRef.current
    const v = viewRef.current
    if (!v.pxPerSecond) return
    if (Math.abs(el.scrollLeft - v.start * v.pxPerSecond) < 1.5) return drawWave() // our own scroll: draw only
    followRef.current = false
    viewRef.current = { ...v, start: el.scrollLeft / v.pxPerSecond }
    setPage(Math.floor(viewRef.current.start / (width / v.pxPerSecond)))
    drawWave()
  }

  React.useImperativeHandle(
    ref,
    () => ({
      zoomBy: (factor) => {
        const { duration: d, width: w, toSource: ts, playhead: ph } = latest.current
        const v = viewRef.current
        if (!v.pxPerSecond) return
        const t = ts(ph.get())
        // Around the playhead; off-screen, around the view's centre (zooming on something unseen would be odd).
        const anchor = t >= v.start && t <= v.start + spanOf(v, w) ? t : v.start + spanOf(v, w) / 2
        applyView(zoomAround(v, factor, anchor, d, w), true)
      },
      fit: () => applyView(fitView(latest.current.duration, latest.current.width), true),
    }),
    [applyView],
  )

  // Ctrl/Cmd+wheel (and a trackpad pinch, which arrives as one) zooms around the pointer; Shift+wheel pans.
  React.useEffect(() => {
    const el = scrollerRef.current
    const onWheel = (e) => {
      const { duration: d, width: w } = latest.current
      const v = viewRef.current
      if (!v.pxPerSecond) return
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const dy = Math.max(-50, Math.min(50, e.deltaY))
        const anchor = pxToTime(v, e.clientX - el.getBoundingClientRect().left)
        applyView(zoomAround(v, Math.exp(-dy * 0.01), anchor, d, w), true)
      } else if (e.shiftKey) {
        e.preventDefault()
        el.scrollLeft += (e.deltaX || e.deltaY) * (e.deltaMode === 1 ? 16 : 1)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [applyView])

  // Follow the playhead while playing; bring a seek's target into view. A seek or a play resumes following.
  React.useEffect(() => {
    const sync = () => {
      if (!followRef.current) return
      const { duration: d, width: w, toSource: ts, playhead: ph, videoRef: vr } = latest.current
      const v = viewRef.current
      if (!v.pxPerSecond) return
      const playing = vr && vr.current && !vr.current.paused
      const next = (playing ? followView : revealView)(v, ts(ph.get()), d, w)
      if (next !== v) applyView(next, false)
    }
    const resume = () => {
      followRef.current = true
      sync()
    }
    const video = videoRef && videoRef.current
    const unsub = playhead.subscribe(sync)
    if (video) {
      video.addEventListener('play', resume)
      video.addEventListener('seeking', resume)
    }
    return () => {
      unsub()
      if (video) {
        video.removeEventListener('play', resume)
        video.removeEventListener('seeking', resume)
      }
    }
  }, [playhead, videoRef, applyView])

  const span = pps ? width / pps : 0
  const step = tickStep(pps)
  const rulerTicks = pps ? ticksBetween((page - 1) * span, (page + 2) * span, step, duration) : []

  const timeAt = (clientX) => {
    const r = trackRef.current.getBoundingClientRect()
    return Math.min(duration, Math.max(0, (clientX - r.left) / pps))
  }
  const boundaries = turns.slice(0, -1).flatMap((a, i) => {
    const b = turns[i + 1]
    return a.speaker !== b.speaker ? [{ i, a, b, at: (a.end + b.start) / 2 }] : []
  })

  const onPointerDown = (e) => {
    if (e.button !== 0) return
    const target = e.currentTarget
    const x0 = e.clientX
    const t0 = timeAt(x0)
    const bIdx = e.target.dataset.boundary
    const wordEl = e.target.closest('[data-word]')
    const wordId = wordEl?.dataset.word
    const handle = e.target.dataset.handle // 'start' | 'end' on a word's edge
    const turnIdx = e.target.closest('[data-turn]')?.dataset.turn
    target.setPointerCapture(e.pointerId)
    const word = wordId !== undefined ? words.find((u) => u.id === wordId) : null
    const mode = handle || RETIME.MOVE
    const from = word ? (mode === RETIME.END ? word.end : word.start) : 0
    const dropAt = (ev) => from + timeAt(ev.clientX) - t0 // the dragged word's new edge or start
    let moved = false
    const move = (ev) => {
      if (Math.abs(ev.clientX - x0) > 3) moved = true
      if (!moved) return
      if (word) setDragW({ id: word.id, mode, t: dropAt(ev) })
      else if (bIdx !== undefined) setDragB({ i: Number(bIdx), t: timeAt(ev.clientX) })
      else onRange({ a: Math.min(t0, timeAt(ev.clientX)), b: Math.max(t0, timeAt(ev.clientX)) })
    }
    const up = (ev) => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      if (word) {
        setDragW(null)
        if (ev.type !== 'pointerup') return
        if (moved) onRetime(word.id, mode, dropAt(ev))
        else onSelectWord(word)
        return
      }
      if (bIdx !== undefined) {
        setDragB(null)
        const i = Number(bIdx)
        if (moved && ev.type === 'pointerup') onBoundary(turns[i], turns[i + 1], timeAt(ev.clientX))
        return
      }
      if (moved || ev.type !== 'pointerup') return
      if (turnIdx !== undefined) onSelectTurn(turns[Number(turnIdx)])
      else {
        onRange(null)
        onSeek(t0)
      }
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', userSelect: 'none' }} data-testid="editor-speakers-lane">
      <Box sx={{ width: LABEL_W, flex: 'none', height, fontSize: 12 }}>
        <Box sx={{ height: RULER }} />
        {labels.map((l, i) => (
          <Box key={l} sx={{ height: ROW, display: 'flex', alignItems: 'center', gap: 0.75, pr: 1, overflow: 'hidden', whiteSpace: 'nowrap' }}>
            {i < 9 && (
              <Box component="kbd" title={`Press ${i + 1} to move the selected words to this Speaker`} sx={{ fontFamily: 'monospace', fontSize: 11, px: 0.5, border: '1px solid #FFFFFF33', borderRadius: 0.5, color: '#FFFFFFB3', flex: 'none' }}>
                {i + 1}
              </Box>
            )}
            <Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: speakerColour(l), flex: 'none' }} />
            <Typography component="span" sx={{ fontSize: 12, fontWeight: 600, color: '#FFFFFFCC', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {nameOf(l)}
            </Typography>
          </Box>
        ))}
        <Box sx={{ height: WAVE, color: '#FFFFFF66', fontSize: 11, display: 'flex', alignItems: 'center' }}>
          Waveform
        </Box>
        <Box sx={{ height: WORDS_H, color: '#FFFFFF66', fontSize: 11, display: 'flex', alignItems: 'center' }}>
          Words
        </Box>
        <Box sx={{ height: LAUGH, color: '#FFFFFF66', fontSize: 10.5, display: 'flex', alignItems: 'center' }}>
          Laughter
        </Box>
      </Box>
      <Box ref={scrollerRef} onScroll={onScroll} sx={{ flex: 1, minWidth: 0, overflowX: 'auto', overflowY: 'hidden' }}>
        <Box
          ref={trackRef}
          onPointerDown={onPointerDown}
          sx={{
            position: 'relative',
            // A formatting context of its own: the waveform row's margin-top must not collapse through the
            // track's top edge and push the whole track down against the labels column.
            display: 'flow-root',
            width: fitted ? '100%' : `${duration * pps}px`,
            height,
            cursor: 'crosshair',
            bgcolor: '#FFFFFF05',
            borderRadius: 1,
            touchAction: 'none',
          }}
        >
          {rulerTicks.map((sec) => (
            <Box
              key={sec}
              sx={{
                position: 'absolute',
                left: x(sec),
                top: 0,
                height,
                borderLeft: '1px solid #FFFFFF12',
                pointerEvents: 'none',
              }}
            >
              <Typography
                sx={{ fontSize: 10, color: '#FFFFFF66', pl: 0.5, lineHeight: `${RULER}px`, whiteSpace: 'nowrap' }}
              >
                {tickLabel(sec, step)}
              </Typography>
            </Box>
          ))}
          {labels.map((l, i) => (
            <Box
              key={l}
              sx={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: RULER + i * ROW,
                height: ROW,
                borderTop: '1px solid #FFFFFF0D',
                pointerEvents: 'none',
              }}
            />
          ))}
          <Box
            sx={{
              position: 'sticky',
              left: 0,
              mt: `${waveY}px`,
              width: width ? `${width}px` : '100%',
              height: WAVE,
              pointerEvents: 'none',
              borderTop: '1px solid #FFFFFF0D',
            }}
          >
            <canvas ref={waveRef} style={{ display: 'block', width: '100%', height: WAVE }} />
            {waveform && waveform.status !== 'ready' && (
              <Typography
                sx={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 11,
                  color: '#FFFFFF73',
                }}
              >
                {
                  { loading: 'Loading audio…', silent: 'No audio track', error: 'Unable to load the audio waveform' }[
                    waveform.status
                  ]
                }
              </Typography>
            )}
          </Box>
          {turns.map((tu, k) => {
            const w = Math.max(0.12, tu.end - tu.start)
            return (
              <Tooltip
                key={k}
                title={`${nameOf(tu.speaker)} · ${tu.words.map((u) => u.text).join(' ')}`}
                disableInteractive
              >
                <Box
                  data-turn={k}
                  sx={{
                    position: 'absolute',
                    left: x(tu.start),
                    width: x(w),
                    top: RULER + rowOf(tu.speaker) * ROW + 5,
                    height: ROW - 10,
                    bgcolor: speakerColour(tu.speaker),
                    opacity: 0.85,
                    borderRadius: '3px',
                    cursor: 'pointer',
                    '&:hover': { opacity: 1 },
                  }}
                >
                  {tu.words
                    .filter((u) => u.unsure)
                    .map((u) => (
                      <Box
                        key={u.id}
                        sx={{
                          position: 'absolute',
                          left: `${((u.start - tu.start) / w) * 100}%`,
                          top: -3,
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          bgcolor: '#FFD54F',
                          border: '1px solid #000',
                          pointerEvents: 'none',
                        }}
                      />
                    ))}
                </Box>
              </Tooltip>
            )
          })}
          {words.map((raw) => {
            const w = live[raw.id] ? { ...raw, ...live[raw.id] } : raw
            const px = (w.end - w.start) * pps
            const dragging = dragW && dragW.id === w.id
            const hw = Math.min(HANDLE_PX, px / 3)
            const handleSx = {
              position: 'absolute',
              top: 0,
              bottom: 0,
              width: `${hw}px`,
              cursor: 'ew-resize',
              '&:hover': { bgcolor: '#00000040' },
            }
            return (
              <Box
                key={w.id}
                data-word={w.id}
                title={
                  px < TEXT_MIN_PX
                    ? `${w.text} (${w.start.toFixed(2)}–${w.end.toFixed(2)} s)${w.unsure ? ' · unsure' : ''}`
                    : undefined
                }
                sx={{
                  position: 'absolute',
                  left: x(w.start),
                  width: `max(2px, ${x(w.end - w.start)})`,
                  top: ticksY + 3,
                  height: WORDS_H - 6,
                  borderRadius: '2px',
                  boxSizing: 'border-box',
                  bgcolor: w.unsure ? '#FFD54F' : speakerColour(w.speaker),
                  cursor: 'grab',
                  overflow: 'hidden',
                  zIndex: dragging ? 4 : 1,
                  // added: typed in this session, not yet placed
                  outline: selected.has(w.id) ? '2px solid #fff' : w.added ? '1px dashed #FFB74D' : 'none',
                }}
              >
                <Box data-handle={RETIME.START} data-word={w.id} sx={{ ...handleSx, left: 0 }} />
                <Box data-handle={RETIME.END} data-word={w.id} sx={{ ...handleSx, right: 0 }} />
                {px >= TEXT_MIN_PX && (
                  <Typography
                    component="span"
                    sx={{
                      display: 'block',
                      px: `${hw}px`,
                      fontSize: 11,
                      lineHeight: `${WORDS_H - 6}px`,
                      color: '#111',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      pointerEvents: 'none',
                    }}
                  >
                    {dragging ? `${w.start.toFixed(2)}–${w.end.toFixed(2)}` : w.text}
                  </Typography>
                )}
              </Box>
            )
          })}
          {laughter.map((l, k) => (
            <Box
              key={k}
              title="Laughter (not editable)"
              sx={{
                position: 'absolute',
                left: x(l.start),
                width: `max(2px, ${x(l.end - l.start)})`,
                top: laughY + 2,
                height: LAUGH - 4,
                bgcolor: '#FFFFFF33',
                borderRadius: '2px',
              }}
            />
          ))}
          {boundaries.map(({ i, a, b, at }) => {
            const ra = rowOf(a.speaker)
            const rb = rowOf(b.speaker)
            const dragging = dragB && dragB.i === i
            return (
              <Box
                key={`b${i}`}
                data-boundary={i}
                title="Drag to move words across this turn boundary"
                sx={{
                  position: 'absolute',
                  left: x(dragging ? dragB.t : at),
                  ml: '-3px',
                  width: 6,
                  top: RULER + Math.min(ra, rb) * ROW + 3,
                  height: (Math.abs(ra - rb) + 1) * ROW - 6,
                  cursor: 'ew-resize',
                  zIndex: 2,
                  borderLeft: '2px solid',
                  borderColor: dragging ? '#fff' : '#FFFFFF55',
                  '&:hover': { borderColor: '#fff' },
                }}
              />
            )
          })}
          {range && (
            <Box
              sx={{
                position: 'absolute',
                left: x(range.a),
                width: x(range.b - range.a),
                top: RULER,
                height: height - RULER,
                bgcolor: '#3399FF33',
                border: '1px solid #3399FF',
                pointerEvents: 'none',
              }}
            />
          )}
          <Playhead playhead={playhead} toSource={toSource} duration={duration} pxPerSecond={pps} />
        </Box>
      </Box>
    </Box>
  )
})

export default TranscriptEditorLane
