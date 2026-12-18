import React from 'react'
import { Box, Tooltip, Typography } from '@mui/material'

const RULER = 18
const ROW = 30
const TICKS = 18
const LAUGH = 14
const LABEL_W = 160
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600]

// One colour per Speaker label (speaker_0, speaker_1, ...).
const COLOURS = ['#4FC3F7', '#FFB74D', '#81C784', '#F06292', '#BA68C8', '#FFD54F', '#4DB6AC', '#E57373', '#9575CD']
const labelNumber = (l) => {
  const m = /(\d+)$/.exec(l || '')
  return m ? Number(m[1]) : -1
}
export const speakerColour = (label) => COLOURS[Math.max(0, labelNumber(label)) % COLOURS.length]

// Every Speaker label of the doc and the Clip's Speakers, in label order.
export const laneLabels = (words, speakers) =>
  [...new Set([...speakers.map((s) => s.label), ...words.map((w) => w.speaker)])].sort((a, b) => labelNumber(a) - labelNumber(b))

const Playhead = ({ playhead, toSource, duration }) => {
  const t = toSource(React.useSyncExternalStore(playhead.subscribe, playhead.get))
  return (
    <Box
      sx={{ position: 'absolute', left: `${(Math.min(Math.max(t, 0), duration) / duration) * 100}%`, top: 0, bottom: 0, borderLeft: '2px solid #F44336', pointerEvents: 'none', zIndex: 3 }}
    />
  )
}

// Speakers lane: a row per Speaker with turn bars over word ticks, unsure words marked,
// laughter read-only. Clicking a turn selects it and seeks; clicking elsewhere seeks.
const TranscriptEditorLane = ({ words, turns, labels, nameOf, selected, onSelectTurn, onSeek, playhead, toSource, duration, laughter }) => {
  const trackRef = React.useRef(null)
  const pct = (s) => `${(s / duration) * 100}%`
  const rowOf = (l) => labels.indexOf(l)
  const ticksY = RULER + labels.length * ROW
  const height = ticksY + TICKS + LAUGH + 4
  const step = TICK_STEPS.find((s) => duration / s <= 20) || TICK_STEPS[TICK_STEPS.length - 1]
  const rulerTicks = Array.from({ length: Math.floor(duration / step) + 1 }, (_, k) => k * step)

  const onClick = (e) => {
    const turn = e.target.closest('[data-turn]')
    if (turn) return onSelectTurn(turns[Number(turn.dataset.turn)])
    const r = trackRef.current.getBoundingClientRect()
    onSeek(Math.min(duration, Math.max(0, ((e.clientX - r.left) / r.width) * duration)))
  }

  return (
    <Box sx={{ display: 'flex', userSelect: 'none' }} data-testid="editor-speakers-lane">
      <Box sx={{ width: LABEL_W, flex: 'none', height, fontSize: 12 }}>
        <Box sx={{ height: RULER }} />
        {labels.map((l) => (
          <Box key={l} sx={{ height: ROW, display: 'flex', alignItems: 'center', gap: 0.75, pr: 1, overflow: 'hidden', whiteSpace: 'nowrap' }}>
            <Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: speakerColour(l), flex: 'none' }} />
            <Typography component="span" sx={{ fontSize: 12, fontWeight: 600, color: '#FFFFFFCC', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {nameOf(l)}
            </Typography>
          </Box>
        ))}
        <Box sx={{ height: TICKS, color: '#FFFFFF66', fontSize: 11, display: 'flex', alignItems: 'center' }}>Words</Box>
        <Box sx={{ height: LAUGH, color: '#FFFFFF66', fontSize: 10.5, display: 'flex', alignItems: 'center' }}>Laughter</Box>
      </Box>
      <Box ref={trackRef} onClick={onClick} sx={{ position: 'relative', flex: 1, height, cursor: 'pointer', bgcolor: '#FFFFFF05', borderRadius: 1 }}>
        {rulerTicks.map((s) => (
          <Box key={s} sx={{ position: 'absolute', left: pct(s), top: 0, height, borderLeft: '1px solid #FFFFFF12', pointerEvents: 'none' }}>
            <Typography sx={{ fontSize: 10, color: '#FFFFFF66', pl: 0.5, lineHeight: `${RULER}px` }}>{`${s}s`}</Typography>
          </Box>
        ))}
        {labels.map((l, i) => (
          <Box key={l} sx={{ position: 'absolute', left: 0, right: 0, top: RULER + i * ROW, height: ROW, borderTop: '1px solid #FFFFFF0D', pointerEvents: 'none' }} />
        ))}
        {turns.map((tu, k) => {
          const w = Math.max(0.12, tu.end - tu.start)
          return (
            <Tooltip key={k} title={`${nameOf(tu.speaker)} · ${tu.words.map((x) => x.text).join(' ')}`} disableInteractive>
              <Box
                data-turn={k}
                sx={{
                  position: 'absolute', left: pct(tu.start), width: pct(w), top: RULER + rowOf(tu.speaker) * ROW + 5, height: ROW - 10,
                  bgcolor: speakerColour(tu.speaker), opacity: 0.85, borderRadius: '3px', '&:hover': { opacity: 1 },
                }}
              >
                {tu.words.filter((x) => x.unsure).map((x) => (
                  <Box key={x.id} sx={{ position: 'absolute', left: `${((x.start - tu.start) / w) * 100}%`, top: -3, width: 6, height: 6, borderRadius: '50%', bgcolor: '#FFD54F', border: '1px solid #000', pointerEvents: 'none' }} />
                ))}
              </Box>
            </Tooltip>
          )
        })}
        {words.map((w) => (
          <Box
            key={w.id}
            title={`${w.text} (${w.start.toFixed(2)}–${w.end.toFixed(2)} s)${w.unsure ? ' · unsure' : ''}`}
            sx={{
              position: 'absolute', left: pct(w.start), width: `max(2px, ${pct(w.end - w.start)})`, top: ticksY + 3, height: TICKS - 6, borderRadius: '1px',
              bgcolor: w.unsure ? '#FFD54F' : speakerColour(w.speaker),
              outline: selected.has(w.id) ? '2px solid #fff' : w.touched ? '1px solid #FFB74D' : 'none',
            }}
          />
        ))}
        {laughter.map((l, k) => (
          <Box key={k} title="Laughter (not editable)" sx={{ position: 'absolute', left: pct(l.start), width: `max(2px, ${pct(l.end - l.start)})`, top: ticksY + TICKS + 2, height: LAUGH - 4, bgcolor: '#FFFFFF33', borderRadius: '2px' }} />
        ))}
        <Playhead playhead={playhead} toSource={toSource} duration={duration} />
      </Box>
    </Box>
  )
}

export default TranscriptEditorLane
