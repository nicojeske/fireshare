import React from 'react'
import { Box, Chip, Typography } from '@mui/material'
import { mmss } from './clipContextFormat'

// Quality flag chips under the card header; visible while the card is collapsed.
// A time-based chip calls `onJump(flag)`; the others are plain labels.
const ClipContextFlags = ({ flags, onJump }) => (
  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, px: 1.5, pb: 1 }} data-testid="context-flags">
    {flags.length === 0 ? (
      <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }} data-testid="context-no-problems">
        No problems found
      </Typography>
    ) : (
      flags.map((f) => (
        <Chip
          key={f.id}
          size="small"
          color="warning"
          variant="outlined"
          data-testid={`context-flag-${f.id}`}
          label={f.t != null ? `${f.label} (${mmss(f.t)})` : f.label}
          onClick={f.t != null ? () => onJump(f) : undefined}
        />
      ))
    )}
  </Box>
)

export default ClipContextFlags
