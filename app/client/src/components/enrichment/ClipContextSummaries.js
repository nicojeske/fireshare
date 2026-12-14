import React from 'react'
import { Box, Typography } from '@mui/material'
import { mmss } from './clipContextFormat'
import { useClipPlayer } from './clipSeek'

const Label = ({ children }) => <Typography sx={{ fontSize: 11, color: '#FFFFFF80' }}>{children}</Typography>

const Block = ({ label, text, testId }) =>
  text ? (
    <Box sx={{ mb: 1.5 }} data-testid={testId}>
      <Label>{label}</Label>
      <Typography sx={{ fontSize: 14, color: '#fff', lineHeight: 1.5 }}>{text}</Typography>
    </Box>
  ) : null

// A time that seeks the player; dimmed and inert outside the trim.
const SeekTime = ({ t, children, sx }) => {
  const { seek, canSeek } = useClipPlayer()
  const ok = canSeek(t)
  return (
    <Box
      component="span"
      onClick={ok ? () => seek(t) : undefined}
      data-seekable={ok ? 'true' : 'false'}
      sx={{ cursor: ok ? 'pointer' : 'default', opacity: ok ? 1 : 0.4, '&:hover': ok ? { textDecoration: 'underline' } : {}, ...sx }}
    >
      {children}
    </Box>
  )
}

// Summaries tab: Key Moment, the summary and visual summary, the visual events. Read-only.
const ClipContextSummaries = ({ ctx }) => {
  const v = ctx.visual
  if (!v || !v.summary) {
    return <Typography sx={{ color: '#FFFFFFB3', fontSize: 13 }}>No summaries yet.</Typography>
  }
  const km = v.key_moment
  const events = v.visual_events || []
  return (
    <Box data-testid="context-summaries">
      {km && (
        <Box sx={{ mb: 1.5 }} data-testid="context-key-moment">
          <Label>Key Moment</Label>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', fontSize: 14, color: '#fff' }}>
            <SeekTime t={km.setup_start}>Setup {mmss(km.setup_start)}</SeekTime>
            <SeekTime t={km.payoff}>Payoff {mmss(km.payoff)}</SeekTime>
            <SeekTime t={km.reaction_end}>Reaction end {mmss(km.reaction_end)}</SeekTime>
          </Box>
        </Box>
      )}
      <Block label="Summary" text={v.summary} testId="context-summary" />
      <Block label="Visual summary" text={v.visual_summary} testId="context-visual-summary" />
      {events.length > 0 && (
        <Box data-testid="context-visual-events">
          <Label>Visual events</Label>
          {events.map((e, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, py: 0.25 }}>
              <Typography component="div" sx={{ fontSize: 12, color: '#FFFFFF80', width: 36, flexShrink: 0 }}>
                <SeekTime t={e.t}>{mmss(e.t)}</SeekTime>
              </Typography>
              <Typography sx={{ fontSize: 13, color: '#fff' }}>
                {e.type ? `${e.type}: ` : ''}
                {e.desc}
              </Typography>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}

export default ClipContextSummaries
