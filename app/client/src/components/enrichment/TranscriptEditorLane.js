import React from 'react'
import { Box, Tooltip, Typography } from '@mui/material'
import { speakerColour } from './speakerStyle'
import { drawSpan, planGroupMove, planRetime, RETIME } from './correctionModel'
import { contextMenuTarget } from './contextMenu'
import { dropRowAt, gestureFor, laneLayout, LAUGH_H, RULER_H, ROW_H, rowAtY, WAVE_H, wordsInRect, zoneAt } from './laneLayout'
import WordField from './WordField'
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

const RULER = RULER_H
const WAVE = WAVE_H
const LAUGH = LAUGH_H
const BLOCK_INSET = 6 // a word block sits this far in from its row's top and bottom
const HANDLE_PX = 6 // a word block's edge handle
const TEXT_MIN_PX = 28 // a block this wide shows its text
const LABEL_W = 160
const NEW_SPEAKER = '\0new' // a label no word has: the target of a drop below the last row
const DRAW_MIN_S = 0.02 // a drag on empty row space shorter than this is a click
const FIELD_W = 180 // room kept for the floating field at the track's right end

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

// Speakers lane: a row per Speaker (numbered for the 1–9 keys) holding that Speaker's word blocks over
// its turns as a faint background; unsure words are yellow, added ones dashed, laughter is read-only.
// Row layout and pointer routing are pure (laneLayout.js); see onPointerDown for the gestures:
// a drag in the ruler or waveform selects a time range (onRange({a, b})); Shift+drag selects the
// blocks a rectangle touches (onSelectIds); Shift+click toggles a word (onToggleWord); a click on a
// turn background selects it and seeks; clicking elsewhere clears the selection and seeks. A plain
// drag on empty row space (or across a turn's background) draws a word for that row's Speaker:
// onDraw(label, start, end) with the span clamped to the Speaker's free gap; under 20 ms it is a click.
// Double-clicking a block calls onEditWord(id). Right-click calls onContextMenu({x, y, target: 'word' | 'empty', wordId, label, t})
// (client coordinates; label = the row's Speaker, t = the time) and the browser's own menu never opens in the lane. `field` ({kind:'word', id, initial?} or
// {kind:'draw', label, start, end}) is the floating text field shown over its block, finished with
// onFieldDone(text | null, step) (WordField's contract). Dragging the line between two turns of different Speakers calls
// onBoundary(before, after, at).
// Words are blocks: a click selects one and seeks, dragging its body moves it freely, with the selection it belongs to:
// sideways in time, up or down to another Speaker's row, below the last row to a new Speaker
// (onMoveWords(ids, dt, row | null) once, on drop; the blocks show the clamped live result in the row
// under the pointer). Dragging an edge handle resizes the word (onRetime(id, RETIME mode, t) once, on drop).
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
    onToggleWord,
    onSelectIds,
    onRetime,
    onMoveWords,
    onDraw,
    onEditWord,
    onContextMenu,
    field,
    onFieldDone,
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
  const [dragG, setDragG] = React.useState(null) // {ids, dt, row}: words being moved freely; row null keeps each Speaker
  const [drawing, setDrawing] = React.useState(null) // {label, start, end}: the span a draw would make
  const [marquee, setMarquee] = React.useState(null) // {a, b, y0, y1}: a Shift+drag selection rectangle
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
  const layout = laneLayout(labels.length)
  // A free move's live preview: the whole group at the clamped shift, in the row under the pointer
  // (a row past the last is a new Speaker, drawn below the rows). `blocked`: no room, shown unmoved.
  const liveRow = {} // word id -> row while a free move is dragged
  let blocked = false
  if (dragG) {
    const label = dragG.row === null ? null : labels[dragG.row] || NEW_SPEAKER
    const shift = planGroupMove(words, dragG.ids, dragG.dt, label, duration)
    blocked = shift === null
    for (const u of words)
      if (dragG.ids.includes(u.id)) {
        if (!blocked) live[u.id] = { start: u.start + shift, end: u.end + shift }
        if (dragG.row !== null) liveRow[u.id] = dragG.row
      }
  }
  const { waveY, laughY, height } = layout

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

  // The block the floating field sits over: the word being edited, or the span being drawn (text '').
  const fieldBlock = !field
    ? null
    : field.kind === 'word'
      ? words.find((u) => u.id === field.id) || null
      : { text: '', start: field.start, end: field.end, speaker: field.label }

  const trackY = (clientY) => clientY - trackRef.current.getBoundingClientRect().top

  // Pointer gestures, by gestureFor's name. Each takes what the pointer-down hit and returns
  // {move(ev), up(ev, moved)}: `move` runs once the pointer has travelled past the click threshold, `up`
  // on release (ev.type is 'pointercancel' when the browser aborted the drag, which must change nothing).
  const selectTimeRange = (t0) => ({
    move: (ev) => onRange({ a: Math.min(t0, timeAt(ev.clientX)), b: Math.max(t0, timeAt(ev.clientX)) }),
    up: (ev, moved) => {
      if (moved || ev.type !== 'pointerup') return
      onRange(null)
      onSeek(t0)
    },
  })
  // Drawing a word: a drag from empty row space (or a turn's background) clamps to the row's free gap.
  // Released under DRAW_MIN_S it is a click: a turn background selects the turn, empty space seeks.
  const drawGesture = (h) => {
    const label = labels[rowAtY(layout, h.y0)]
    const span = (ev) => drawSpan(words, label, h.t0, timeAt(ev.clientX), duration)
    return {
      move: (ev) => {
        const sp = Math.abs(timeAt(ev.clientX) - h.t0) >= DRAW_MIN_S && span(ev)
        setDrawing(sp ? { label, ...sp } : null)
      },
      up: (ev, moved) => {
        setDrawing(null)
        if (ev.type !== 'pointerup') return
        if (moved && Math.abs(timeAt(ev.clientX) - h.t0) >= DRAW_MIN_S) {
          const sp = span(ev)
          if (sp) onDraw(label, sp.start, sp.end)
          return
        }
        if (h.turnIdx !== undefined) onSelectTurn(turns[h.turnIdx])
        else {
          onRange(null)
          onSeek(h.t0)
        }
      },
    }
  }
  const gestures = {
    range: (h) => selectTimeRange(h.t0),
    'row-empty': drawGesture,
    turn: (h) => drawGesture({ ...h, turnIdx: Number(h.turnIdx) }),
    toggle: (h) => ({
      move: () => {},
      up: (ev, moved) => {
        if (!moved && ev.type === 'pointerup') onToggleWord(h.word)
      },
    }),
    marquee: (h) => {
      const rect = (ev) => ({ a: h.t0, b: timeAt(ev.clientX), y0: h.y0, y1: trackY(ev.clientY) })
      return {
        move: (ev) => setMarquee(rect(ev)),
        up: (ev, moved) => {
          setMarquee(null)
          if (moved && ev.type === 'pointerup') onSelectIds(wordsInRect(words, labels, layout, rect(ev)))
        },
      }
    },
    boundary: (h) => ({
      move: (ev) => setDragB({ i: h.bIdx, t: timeAt(ev.clientX) }),
      up: (ev, moved) => {
        setDragB(null)
        if (moved && ev.type === 'pointerup') onBoundary(turns[h.bIdx], turns[h.bIdx + 1], timeAt(ev.clientX))
      },
    }),
    // A word block: its body moves it (a selection it belongs to moves along) in time and between
    // rows; an edge handle (data-handle) retimes one edge. A click selects the word.
    word: (h) => {
      if (!h.handle) {
        const ids = selected.has(h.word.id) && selected.size > 1 ? [...selected] : [h.word.id]
        const at = (ev) => {
          const row = dropRowAt(layout, trackY(ev.clientY))
          return { ids, dt: timeAt(ev.clientX) - h.t0, row: row === rowOf(h.word.speaker) ? null : row }
        }
        return {
          move: (ev) => setDragG(at(ev)),
          up: (ev, moved) => {
            setDragG(null)
            if (ev.type !== 'pointerup') return
            if (moved) {
              const d = at(ev)
              onMoveWords(d.ids, d.dt, d.row)
            } else onSelectWord(h.word)
          },
        }
      }
      const mode = h.handle
      const from = mode === RETIME.END ? h.word.end : h.word.start
      const dropAt = (ev) => from + timeAt(ev.clientX) - h.t0 // the dragged word's new edge
      return {
        move: (ev) => setDragW({ id: h.word.id, mode, t: dropAt(ev) }),
        up: (ev, moved) => {
          setDragW(null)
          if (ev.type !== 'pointerup') return
          if (moved) onRetime(h.word.id, mode, dropAt(ev))
          else onSelectWord(h.word)
        },
      }
    },
  }
  gestures.handle = gestures.word

  const onPointerDown = (e) => {
    if (e.button !== 0) return
    const target = e.currentTarget
    const x0 = e.clientX
    const t0 = timeAt(x0)
    const y0 = trackY(e.clientY)
    const wordId = e.target.closest('[data-word]')?.dataset.word
    const word = wordId !== undefined ? words.find((u) => u.id === wordId) : null
    const bIdx = e.target.dataset.boundary
    const turnIdx = e.target.closest('[data-turn]')?.dataset.turn
    const kind = gestureFor({
      zone: zoneAt(layout, y0).zone,
      shift: e.shiftKey,
      boundary: bIdx !== undefined,
      onWord: Boolean(word),
      handle: e.target.dataset.handle,
      onTurn: turnIdx !== undefined,
    })
    const g = gestures[kind]({ t0, y0, word, handle: e.target.dataset.handle, bIdx: Number(bIdx), turnIdx })
    target.setPointerCapture(e.pointerId)
    let moved = false
    const move = (ev) => {
      if (Math.abs(ev.clientX - x0) > 3 || Math.abs(ev.clientY - e.clientY) > 3) moved = true
      if (moved) g.move(ev)
    }
    const up = (ev) => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      g.up(ev, moved)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const onContextMenuAt = (e) => {
    const y = trackY(e.clientY)
    const wordId = e.target.closest('[data-word]')?.dataset.word
    const target = contextMenuTarget({ zone: zoneAt(layout, y).zone, onWord: wordId !== undefined })
    if (target) onContextMenu({ x: e.clientX, y: e.clientY, target, wordId, label: labels[rowAtY(layout, y)], t: timeAt(e.clientX) })
  }

  return (
    <Box onContextMenu={(e) => e.preventDefault()} sx={{ height: '100%', overflowY: 'auto', overflowX: 'hidden' }}>
    <Box sx={{ display: 'flex', alignItems: 'flex-start', userSelect: 'none' }} data-testid="editor-speakers-lane">
      <Box sx={{ width: LABEL_W, flex: 'none', height, fontSize: 12 }}>
        <Box sx={{ height: RULER }} />
        {labels.map((l, i) => (
          <Box key={l} sx={{ height: ROW_H, display: 'flex', alignItems: 'center', gap: 0.75, pr: 1, overflow: 'hidden', whiteSpace: 'nowrap' }}>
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
        <Box sx={{ height: LAUGH, color: '#FFFFFF66', fontSize: 10.5, display: 'flex', alignItems: 'center' }}>
          Laughter
        </Box>
      </Box>
      <Box ref={scrollerRef} onScroll={onScroll} sx={{ flex: 1, minWidth: 0, overflowX: 'auto', overflowY: 'hidden' }}>
        <Box
          ref={trackRef}
          onPointerDown={onPointerDown}
          onContextMenu={onContextMenuAt}
          onDoubleClick={(e) => {
            const id = e.target.closest('[data-word]')?.dataset.word
            if (id !== undefined) onEditWord(id)
          }}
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
                top: layout.rowTop(i),
                height: ROW_H,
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
                    top: layout.rowTop(rowOf(tu.speaker)) + 2,
                    height: ROW_H - 4,
                    bgcolor: speakerColour(tu.speaker),
                    opacity: 0.18,
                    borderRadius: '4px',
                    cursor: 'pointer',
                    '&:hover': { opacity: 0.3 },
                  }}
                />
              </Tooltip>
            )
          })}
          {words.map((raw) => {
            const w = live[raw.id] ? { ...raw, ...live[raw.id] } : raw
            const px = (w.end - w.start) * pps
            const dragging = (dragW && dragW.id === w.id) || Boolean(dragG && dragG.ids.includes(w.id))
            const row = liveRow[w.id] !== undefined ? liveRow[w.id] : rowOf(w.speaker)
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
                  top: layout.rowTop(row) + BLOCK_INSET,
                  height: ROW_H - 2 * BLOCK_INSET,
                  borderRadius: '2px',
                  boxSizing: 'border-box',
                  bgcolor: w.unsure ? '#FFD54F' : row >= labels.length ? '#B0BEC5' : speakerColour(labels[row]),
                  cursor: 'grab',
                  overflow: 'hidden',
                  zIndex: dragging ? 4 : 1,
                  // added: typed in this session, not yet placed
                  outline: dragging && blocked ? '2px solid #F44336' : selected.has(w.id) ? '2px solid #fff' : w.added ? '1px dashed #FFB74D' : 'none',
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
                      lineHeight: `${ROW_H - 2 * BLOCK_INSET}px`,
                      color: '#111',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      pointerEvents: 'none',
                    }}
                  >
                    {dragW && dragW.id === w.id ? `${w.start.toFixed(2)}–${w.end.toFixed(2)}` : w.text}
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
                  top: layout.rowTop(Math.min(ra, rb)) + 3,
                  height: (Math.abs(ra - rb) + 1) * ROW_H - 6,
                  cursor: 'ew-resize',
                  zIndex: 2,
                  borderLeft: '2px solid',
                  borderColor: dragging ? '#fff' : '#FFFFFF55',
                  '&:hover': { borderColor: '#fff' },
                }}
              />
            )
          })}
          {range && !range.ids && (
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
          {marquee && (
            <Box
              sx={{
                position: 'absolute',
                left: x(Math.min(marquee.a, marquee.b)),
                width: x(Math.abs(marquee.b - marquee.a)),
                top: Math.min(marquee.y0, marquee.y1),
                height: Math.abs(marquee.y1 - marquee.y0),
                bgcolor: '#3399FF22',
                border: '1px dashed #3399FF',
                pointerEvents: 'none',
                zIndex: 5,
              }}
            />
          )}
          {drawing && (
            <Box
              data-testid="editor-draw-preview"
              sx={{
                position: 'absolute',
                left: x(drawing.start),
                width: `max(2px, ${x(drawing.end - drawing.start)})`,
                top: layout.rowTop(rowOf(drawing.label)) + BLOCK_INSET,
                height: ROW_H - 2 * BLOCK_INSET,
                borderRadius: '2px',
                bgcolor: `${speakerColour(drawing.label)}99`,
                outline: '1px dashed #FFB74D',
                pointerEvents: 'none',
                zIndex: 4,
              }}
            />
          )}
          {fieldBlock && (
            <Box
              data-testid="editor-word-field"
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
              sx={{
                position: 'absolute',
                left: `${Math.max(0, Math.min(fieldBlock.start * pps, duration * pps - FIELD_W))}px`,
                top: Math.max(0, layout.rowTop(rowOf(fieldBlock.speaker)) + BLOCK_INSET - 26),
                zIndex: 6,
                cursor: 'text',
              }}
            >
              {/* a new element per target, so Tab onto the next word starts a fresh field */}
              <WordField
                key={field.kind === 'word' ? field.id : `draw:${field.label}:${field.start}`}
                word={fieldBlock}
                initial={field.initial}
                onDone={onFieldDone}
                label="Edit word on the lane"
                style={{ fontSize: 13, padding: '2px 4px', boxShadow: '0 2px 8px #0008', background: '#1b3a5c' }}
              />
            </Box>
          )}
          <Playhead playhead={playhead} toSource={toSource} duration={duration} pxPerSecond={pps} />
        </Box>
      </Box>
    </Box>
    </Box>
  )
})

export default TranscriptEditorLane
