import React from 'react'
import { Box, Tooltip, Typography } from '@mui/material'
import { mmss } from './clipContextFormat'
import { usePlayheadSource, useClipPlayer } from './clipSeek'
import { buildTimeline } from './clipTimeline'

const LANE_LABEL = { ebur128: 'Loudness', scribe: 'Laughter', gemini: 'Gemini cues' }
const KEY_COLOR = '#FFB300'
const EVENT_COLOR = '#4FC3F7'
const CUE_COLOR = '#81C784'

// Playhead line: the only part that re-renders on playback.
const Playhead = ({ range }) => {
  const t = usePlayheadSource()
  const span = range.end - range.start
  if (span <= 0 || t < range.start || t > range.end) return null
  return (
    <Box
      data-testid="timeline-playhead"
      sx={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: `${((t - range.start) / span) * 100}%`,
        width: '2px',
        bgcolor: '#fff',
        pointerEvents: 'none',
        zIndex: 2,
      }}
    />
  )
}

const Lane = ({ label, children, testId }) => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }} data-testid={testId}>
    <Typography sx={{ fontSize: 10, color: '#FFFFFF80', width: 64, flexShrink: 0 }}>{label}</Typography>
    <Box sx={{ position: 'relative', flex: 1, height: 18, bgcolor: '#FFFFFF0A', borderRadius: 0.5 }}>{children}</Box>
  </Box>
)

// A clickable item on a lane at source second `t` (optionally a span to `end`).
const Item = ({ t, end, range, color, outside, title, onSeek, testId }) => {
  const span = range.end - range.start
  const left = ((t - range.start) / span) * 100
  const width = end != null && end > t ? ((end - t) / span) * 100 : 0
  return (
    <Tooltip title={outside ? `${title} (outside trim)` : title} arrow placement="top">
      <Box
        data-testid={testId}
        data-outside={outside ? 'true' : 'false'}
        onClick={outside ? undefined : () => onSeek(t)}
        sx={{
          position: 'absolute',
          top: 2,
          bottom: 2,
          left: `${left}%`,
          width: width ? `${width}%` : '6px',
          minWidth: '6px',
          ml: width ? 0 : '-3px',
          borderRadius: 0.5,
          bgcolor: color,
          opacity: outside ? 0.25 : 1,
          cursor: outside ? 'default' : 'pointer',
          zIndex: 1,
        }}
      />
    </Tooltip>
  )
}

// Timeline strip on top of the Clip Context card: Key Moment span with payoff marker, visual
// events and one lane per audio-cue source. Click seeks the player through the shared helper.
const ClipContextTimeline = ({ ctx, marks = [] }) => {
  const { trim, seek, canSeek } = useClipPlayer()
  const tl = React.useMemo(() => buildTimeline(ctx, trim), [ctx, trim])
  const { range, keyMoment, events, lanes } = tl
  if (range.end <= range.start || (!keyMoment && events.length === 0 && lanes.length === 0)) return null

  return (
    <Box sx={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 0.5, mb: 1.5 }} data-testid="context-timeline">
      <Box sx={{ position: 'relative' }}>
        {keyMoment && (
          <Lane label="Key Moment" testId="timeline-key-moment">
            <Item
              t={keyMoment.start}
              end={keyMoment.end}
              range={range}
              color={`${KEY_COLOR}66`}
              outside={!canSeek(keyMoment.start)}
              title={`Key Moment ${mmss(keyMoment.start)} - ${mmss(keyMoment.end)}`}
              onSeek={seek}
              testId="timeline-key-span"
            />
            <Item
              t={keyMoment.payoff}
              range={range}
              color={KEY_COLOR}
              outside={!canSeek(keyMoment.payoff)}
              title={`Payoff ${mmss(keyMoment.payoff)}`}
              onSeek={seek}
              testId="timeline-payoff"
            />
          </Lane>
        )}
        {events.length > 0 && (
          <Lane label="Events" testId="timeline-events">
            {events.map((e, i) => (
              <Item
                key={i}
                t={e.t}
                range={range}
                color={EVENT_COLOR}
                outside={e.outside}
                title={`${mmss(e.t)} ${e.type ? `${e.type}: ` : ''}${e.desc || ''}`}
                onSeek={seek}
                testId="timeline-event"
              />
            ))}
          </Lane>
        )}
        {lanes.map((lane) => (
          <Lane key={lane.source} label={LANE_LABEL[lane.source] || lane.source} testId={`timeline-lane-${lane.source}`}>
            {lane.cues.map((c, i) => (
              <Item
                key={i}
                t={c.t}
                end={c.end}
                range={range}
                color={CUE_COLOR}
                outside={c.outside}
                title={`${mmss(c.t)} ${c.kind}${c.desc ? `: ${c.desc}` : ''}`}
                onSeek={seek}
                testId="timeline-cue"
              />
            ))}
          </Lane>
        ))}
        {/* playhead overlay aligned to the lane tracks (label column is 64px + 8px gap) */}
        <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: '72px', right: 0, pointerEvents: 'none' }}>
          {marks.map((m) => (
            <Tooltip key={m.id} title={m.label} arrow placement="bottom">
              <Box
                data-testid="timeline-flag-mark"
                sx={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${((Math.min(Math.max(m.t, range.start), range.end) - range.start) / (range.end - range.start)) * 100}%`,
                  width: '2px',
                  bgcolor: 'warning.main',
                  pointerEvents: 'auto',
                  zIndex: 2,
                }}
              />
            </Tooltip>
          ))}
          <Playhead range={range} />
        </Box>
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', pl: '72px' }}>
        <Typography sx={{ fontSize: 10, color: '#FFFFFF80' }}>{mmss(range.start)}</Typography>
        <Typography sx={{ fontSize: 10, color: '#FFFFFF80' }}>{mmss(range.end)}</Typography>
      </Box>
    </Box>
  )
}

export default ClipContextTimeline
