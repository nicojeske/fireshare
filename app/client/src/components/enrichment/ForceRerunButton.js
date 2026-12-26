import React from 'react'
import { Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Typography } from '@mui/material'
import ReplayIcon from '@mui/icons-material/Replay'
import { ClipEnrichmentService } from '../../services'
import { forceRerunWarning } from './clipContextFormat'

// "Force transcription re-run" on the Clip Context card (users with edit rights). Asks first: the
// Correction is lost. `onDone` reloads the card.
const ForceRerunButton = ({ ctx, videoId, onDone }) => {
  const [asking, setAsking] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)
  const warning = forceRerunWarning(ctx)

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await ClipEnrichmentService.forceScribeRerun(videoId)
      setAsking(false)
      onDone()
    } catch (e) {
      setError(e?.response?.data?.error || 'The re-run could not be started.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Box data-testid="force-rerun">
      <Button size="small" color="warning" variant="outlined" startIcon={<ReplayIcon />} onClick={() => setAsking(true)} data-testid="force-rerun-button">
        Force transcription re-run
      </Button>
      {error && (
        <Typography variant="caption" color="error" sx={{ ml: 1 }}>
          {error}
        </Typography>
      )}
      <Dialog open={asking} onClose={() => !busy && setAsking(false)}>
        <DialogTitle>{warning.title}</DialogTitle>
        <DialogContent>
          <DialogContentText>{warning.body}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAsking(false)} disabled={busy}>
            Cancel
          </Button>
          <Button color="warning" onClick={confirm} disabled={busy} data-testid="force-rerun-confirm">
            {warning.lost ? 'Delete Correction and re-run' : 'Re-run'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

export default ForceRerunButton
