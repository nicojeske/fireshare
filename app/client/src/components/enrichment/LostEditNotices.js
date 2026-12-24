import React from 'react'
import { Alert, Portal, Snackbar, Stack } from '@mui/material'
import { lostEdits } from './lostEdits'

// Stays until closed: the person may be looking somewhere else when the save is refused. In a
// portal, so that it shows over the video pop-up too.
const LostEditNotices = () => {
  const notices = React.useSyncExternalStore(lostEdits.subscribe, lostEdits.list)
  if (!notices.length) return null
  return (
    <Portal>
      <Snackbar open anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} sx={{ zIndex: (theme) => theme.zIndex.tooltip }}>
        <Stack spacing={1}>
          {notices.map((n) => (
            <Alert key={n.id} severity="warning" variant="filled" onClose={() => lostEdits.dismiss(n.id)} data-testid="lost-edit-notice">
              {n.text}
            </Alert>
          ))}
        </Stack>
      </Snackbar>
    </Portal>
  )
}

export default LostEditNotices
