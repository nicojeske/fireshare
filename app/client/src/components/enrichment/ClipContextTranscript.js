import React from 'react'
import { Box, Button, Typography } from '@mui/material'
import SpeakerControl from './SpeakerControl'
import { useClipPlayer, usePlayheadSource } from './clipSeek'
import { buildOffsets, currentPosition, estimateHeight, groupTurns, speakerName, visibleRange } from './clipTranscript'

const VIEWPORT_PX = 360
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
const HIGHLIGHT_GRACE_S = 1 // stop highlighting a word this long after it ended (silence)

const Turn = React.memo(function Turn({ index, turn, name, speaker, current, canSeek, seek, speakerOpen, onToggleSpeaker, control }) {
  return (
    <Box data-index={index} data-testid="transcript-turn" sx={{ pb: 1.25 }}>
      <Typography
        component="button"
        type="button"
        onClick={() => onToggleSpeaker(turn.speaker)}
        data-testid="transcript-speaker"
        sx={{
          all: 'unset',
          fontFamily: 'inherit', // `all: unset` drops the font to the browser's serif default
          cursor: 'pointer',
          fontSize: 12,
          fontWeight: 600,
          color: speaker && speaker.status === 'confirmed' ? 'primary.light' : '#FFFFFFB3',
          '&:hover': { textDecoration: 'underline' },
        }}
      >
        {name}
      </Typography>
      {speakerOpen && <Box sx={{ my: 0.5 }}>{control}</Box>}
      <Typography component="div" sx={{ fontSize: 14, lineHeight: '22px', color: '#fff' }}>
        {turn.words.map((w, i) => {
          const ok = canSeek(w.start)
          return (
            <span
              key={i}
              data-testid={i === current ? 'transcript-current-word' : undefined}
              onClick={ok ? () => seek(w.start) : undefined}
              title={w.unsure ? 'The transcription was unsure about this word' : undefined}
              data-unsure={w.unsure || undefined}
              style={{
                cursor: ok ? 'pointer' : 'default',
                opacity: ok ? 1 : 0.35,
                borderRadius: 3,
                padding: '0 1px',
                background: i === current ? '#3399FF66' : 'transparent',
                ...(w.unsure && { color: '#FFFFFFA6', textDecoration: 'underline dotted #FFFFFF73', textUnderlineOffset: 3 }),
              }}
            >
              {w.text}{' '}
            </span>
          )
        })}
      </Typography>
    </Box>
  )
})

// Transcript tab: turns as paragraphs of word spans, windowed so only turns near the viewport
// render. The current word is highlighted, clicking a word seeks, and the list follows playback
// until the user scrolls by hand.
const ClipContextTranscript = ({ ctx, editing }) => {
  const { seek, canSeek } = useClipPlayer()
  const t = usePlayheadSource()
  const turns = React.useMemo(() => groupTurns(ctx.transcript), [ctx.transcript])
  const anyUnsure = React.useMemo(() => turns.some((turn) => turn.words.some((w) => w.unsure)), [turns])
  const speakerByLabel = React.useMemo(() => new Map(editing.speakers.map((s) => [s.label, s])), [editing.speakers])

  const boxRef = React.useRef(null)
  const measured = React.useRef(new Map())
  const [, bump] = React.useState(0)
  const [scrollTop, setScrollTop] = React.useState(0)
  const [follow, setFollow] = React.useState(true)
  const [openLabel, setOpenLabel] = React.useState(null)

  const width = boxRef.current ? boxRef.current.clientWidth : 0
  const heights = turns.map((turn, i) => measured.current.get(i) ?? estimateHeight(turn, width))
  const offsets = buildOffsets(heights)
  const { from, to } = visibleRange(offsets, scrollTop, VIEWPORT_PX, 3)

  // Measure rendered turns; real heights replace the estimates.
  React.useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    let changed = false
    box.querySelectorAll('[data-index]').forEach((el) => {
      const i = Number(el.dataset.index)
      const h = el.offsetHeight
      if (h && Math.abs((measured.current.get(i) ?? 0) - h) > 1) {
        measured.current.set(i, h)
        changed = true
      }
    })
    if (changed) bump((n) => n + 1)
  })

  const pos = React.useMemo(() => currentPosition(turns, t), [turns, t])
  const curTurn = pos ? pos.turn : -1
  const curWord = pos && t <= turns[pos.turn].words[pos.word].end + HIGHLIGHT_GRACE_S ? pos.word : -1

  // Auto-follow: bring the current turn to the top when it changes.
  React.useEffect(() => {
    const box = boxRef.current
    if (!follow || !box || curTurn < 0) return
    const top = offsets[curTurn]
    if (top < box.scrollTop || top + heights[curTurn] > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - 8)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curTurn, follow])

  const stopFollowing = () => setFollow(false)
  const resume = () => {
    setFollow(true)
    const box = boxRef.current
    if (box && curTurn >= 0) box.scrollTop = Math.max(0, offsets[curTurn] - 8)
  }
  const toggleSpeaker = React.useCallback((label) => setOpenLabel((l) => (l === label ? null : label)), [])

  if (!turns.length) return <Typography sx={{ color: '#FFFFFF80', fontSize: 13 }}>No speech in this Clip.</Typography>

  const control = (label) => {
    const s = speakerByLabel.get(label) || { label, status: 'anonymous' }
    return (
      <SpeakerControl speaker={s} persons={editing.persons} canName={editing.canReview} busy={editing.busy} onSet={editing.onSet} />
    )
  }

  return (
    <Box data-testid="context-transcript" sx={{ position: 'relative' }}>
      <Box
        ref={boxRef}
        data-testid="transcript-scroll"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onWheel={stopFollowing}
        tabIndex={0}
        onKeyDown={(e) => e.target === e.currentTarget && SCROLL_KEYS.has(e.key) && stopFollowing()}
        onTouchMove={stopFollowing}
        onPointerDown={(e) => e.target === e.currentTarget && stopFollowing()}
        sx={{ height: VIEWPORT_PX, overflowY: 'auto', pr: 1 }}
      >
        <Box style={{ height: offsets[from] }} />
        {turns.slice(from, to).map((turn, k) => {
          const i = from + k
          const s = speakerByLabel.get(turn.speaker)
          return (
            <Turn
              key={i}
              index={i}
              turn={turn}
              speaker={s}
              name={speakerName(s, turn.speaker)}
              current={i === curTurn ? curWord : -1}
              canSeek={canSeek}
              seek={seek}
              speakerOpen={openLabel === turn.speaker}
              onToggleSpeaker={toggleSpeaker}
              control={openLabel === turn.speaker ? control(turn.speaker) : null}
            />
          )
        })}
        <Box style={{ height: offsets[turns.length] - offsets[to] }} />
      </Box>
      {anyUnsure && (
        <Typography sx={{ color: '#FFFFFF73', fontSize: 11, mt: 0.5 }} data-testid="transcript-unsure-note">
          Dotted words: the transcription was unsure and may have misheard them.
        </Typography>
      )}
      {editing.error && (
        <Typography variant="caption" color="error">
          {editing.error}
        </Typography>
      )}
      {!follow && (
        <Button size="small" variant="contained" onClick={resume} data-testid="transcript-follow" sx={{ position: 'absolute', right: 16, bottom: 8 }}>
          Follow playback
        </Button>
      )}
    </Box>
  )
}

export default ClipContextTranscript
