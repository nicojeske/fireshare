import React from 'react'
import { Box, Divider, ListItemText, Menu, MenuItem } from '@mui/material'
import { speakerColour } from './speakerStyle'

// The one Speaker every word in `words` has, else null (a mixed or empty set).
export const commonSpeaker = (words) => {
  const set = new Set(words.map((w) => w.speaker))
  return set.size === 1 ? [...set][0] : null
}

// The mouse way to do what 1–9 / N do: a menu of the Speakers (numbered as on the lane) and
// "New Speaker". `current` (the words' one Speaker, or null) is shown but not offered.
// onPick(label) moves the words to that Speaker, onNew() splits them into a new one.
const SpeakerPicker = ({ anchorEl, onClose, labels, nameOf, current, onPick, onNew }) => {
  const choose = (fn) => () => {
    onClose()
    fn()
  }
  return (
    <Menu anchorEl={anchorEl} open={Boolean(anchorEl)} onClose={onClose} data-testid="speaker-picker">
      {labels.map((l, i) => (
        <MenuItem key={l} dense disabled={l === current} selected={l === current} onClick={choose(() => onPick(l))}>
          <Box component="kbd" sx={{ fontFamily: 'monospace', fontSize: 11, px: 0.5, mr: 1, border: '1px solid #FFFFFF33', borderRadius: 0.5, color: '#FFFFFFB3' }}>
            {i + 1}
          </Box>
          <Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: speakerColour(l), mr: 1, flex: 'none' }} />
          <ListItemText primary={nameOf(l)} secondary={l === current ? 'current' : null} />
        </MenuItem>
      ))}
      <Divider />
      <MenuItem dense onClick={choose(onNew)}>
        <Box component="kbd" sx={{ fontFamily: 'monospace', fontSize: 11, px: 0.5, mr: 1, border: '1px solid #FFFFFF33', borderRadius: 0.5, color: '#FFFFFFB3' }}>
          N
        </Box>
        <ListItemText primary="New Speaker" />
      </MenuItem>
    </Menu>
  )
}

export default SpeakerPicker
