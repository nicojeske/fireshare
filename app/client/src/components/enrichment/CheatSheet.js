import React from 'react'
import { Box, Popover, Typography } from '@mui/material'
import { CHEAT_SHEET } from './cheatSheetEntries'

// The cheat-sheet popover: every key and gesture of the editor, from cheatSheet.js.
const CheatSheet = ({ anchorEl, onClose }) => (
  <Popover
    open={Boolean(anchorEl)}
    anchorEl={anchorEl}
    onClose={onClose}
    anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
    transformOrigin={{ vertical: 'top', horizontal: 'right' }}
    PaperProps={{ sx: { bgcolor: '#0B132B', color: '#fff', border: '1px solid #FFFFFF22', p: 2, maxWidth: 560, maxHeight: '80vh' }, 'data-testid': 'editor-cheat-sheet' }}
  >
    {CHEAT_SHEET.map((section) => (
      <Box key={section.title} sx={{ mb: 1.5, '&:last-child': { mb: 0 } }}>
        <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#FFFFFFB3', mb: 0.5 }}>{section.title.toUpperCase()}</Typography>
        {section.entries.map(([how, what]) => (
          <Box key={how} sx={{ display: 'flex', gap: 1.5, fontSize: 12, py: 0.25 }}>
            <Box component="kbd" sx={{ flex: 'none', width: 190, fontFamily: 'inherit', color: '#FFD54F' }}>
              {how}
            </Box>
            <Box sx={{ color: '#FFFFFFCC' }}>{what}</Box>
          </Box>
        ))}
      </Box>
    ))}
  </Popover>
)

export default CheatSheet
