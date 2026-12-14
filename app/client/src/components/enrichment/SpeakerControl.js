import React from 'react'
import { Box, Button, Menu, MenuItem, Typography } from '@mui/material'

// Display text for a Speaker: confirmed name, suggested name with score, or Anonymous.
export const describeSpeaker = (s) => {
  if (s.status === 'confirmed') return s.name
  if (s.status === 'suggested') return `${s.name}? (${Math.round(s.score * 100)}%)`
  return 'Anonymous'
}

// Shared Speaker control, used by the Details tab (and reusable by the Transcript tab).
// speaker: {label, name, person_id, status: confirmed | suggested | anonymous, score}
// persons: [{id, name}], canEdit: show Confirm/Change/Clear, busy: disable them,
// onSet(label, personId|null): called to name, confirm or clear. Read-only without canEdit.
const SpeakerControl = ({ speaker, persons = [], canEdit = false, busy = false, onSet }) => {
  const [anchor, setAnchor] = React.useState(null)
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }} data-testid={`speaker-${speaker.label}`}>
      <Typography sx={{ fontSize: 14, color: '#FFFFFFB3' }}>{describeSpeaker(speaker)}</Typography>
      {canEdit && (
        <>
          {speaker.status === 'suggested' && (
            <Button size="small" disabled={busy} onClick={() => onSet(speaker.label, speaker.person_id)}>
              Confirm
            </Button>
          )}
          <Button size="small" color="inherit" disabled={busy} onClick={(e) => setAnchor(e.currentTarget)}>
            Change
          </Button>
          <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
            {persons.map((p) => (
              <MenuItem
                key={p.id}
                onClick={() => {
                  setAnchor(null)
                  onSet(speaker.label, p.id)
                }}
              >
                {p.name}
              </MenuItem>
            ))}
          </Menu>
          {speaker.status === 'confirmed' && (
            <Button size="small" color="inherit" disabled={busy} onClick={() => onSet(speaker.label, null)}>
              Clear
            </Button>
          )}
        </>
      )}
    </Box>
  )
}

export default SpeakerControl
