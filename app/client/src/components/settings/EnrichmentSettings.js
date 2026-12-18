import React from 'react'
import { Alert, Box, Button, Chip, FormControlLabel, Stack, Switch, Typography } from '@mui/material'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import { EnrichmentService } from '../../services'
import SnackbarAlert from '../alert/SnackbarAlert'

const errorMessage = (err, fallback) => err.response?.data?.error || fallback

const COLUMNS = ['done', 'pending', 'running', 'failed', 'stale']

const EnrichmentSettings = () => {
  const [status, setStatus] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [alert, setAlert] = React.useState({ open: false })

  const load = React.useCallback(async () => {
    try {
      const { data } = await EnrichmentService.status()
      setStatus(data)
    } catch (err) {
      setAlert({ open: true, type: 'error', message: errorMessage(err, 'Could not load Enrichment status.') })
    }
  }, [])

  React.useEffect(() => {
    load()
    const timer = setInterval(load, 10000)
    return () => clearInterval(timer)
  }, [load])

  const act = async (action, label) => {
    setBusy(true)
    try {
      const { data } = await action()
      setAlert({ open: true, type: 'success', message: `${label}: ${data.count} row(s).` })
      await load()
    } catch (err) {
      setAlert({ open: true, type: 'error', message: errorMessage(err, `${label} failed.`) })
    } finally {
      setBusy(false)
    }
  }

  const toggleHold = async (event) => {
    const value = event.target.checked
    setBusy(true)
    try {
      await EnrichmentService.setHoldGemini(value)
      await load()
    } catch (err) {
      setAlert({ open: true, type: 'error', message: errorMessage(err, 'Could not change the setting.') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Box>
      <SnackbarAlert severity={alert.type} open={alert.open} setOpen={(open) => setAlert({ ...alert, open })}>
        {alert.message}
      </SnackbarAlert>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <AutoAwesomeIcon sx={{ color: '#66B2FF' }} />
        <Typography sx={{ fontSize: 15, fontWeight: 700 }}>Enrichment</Typography>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
        Enrichment analyses clips in the background. Provider keys are set as environment variables on the server.
      </Typography>

      {status && !status.enabled && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Enrichment is off: {status.reason}. Set the missing environment variable(s) and restart the server.
        </Alert>
      )}

      {status && (
        <>
          <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            {Object.entries(status.keys).map(([name, isSet]) => (
              <Chip
                key={name}
                size="small"
                color={isSet ? 'success' : 'default'}
                label={`${name}: ${isSet ? 'set' : 'not set'}`}
              />
            ))}
          </Stack>

          <Box sx={{ mb: 2 }}>
            <FormControlLabel
              control={
                <Switch
                  checked={status.hold_gemini_until_reviewed !== false}
                  disabled={busy}
                  onChange={toggleHold}
                  inputProps={{ 'aria-label': 'Hold gemini until a clip is reviewed' }}
                />
              }
              label="Hold gemini until a clip is reviewed"
            />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
              New clips wait for a person to review their transcript before gemini runs. Turning this off releases
              every held clip; they keep their review state.
            </Typography>
          </Box>

          <Box sx={{ mb: 2 }}>
            <Button
              variant="outlined"
              size="small"
              disabled={busy || !status.enabled}
              onClick={() => act(EnrichmentService.backfill, 'Backfill')}
            >
              Backfill all clips
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              Creates the missing steps for every clip, including clips found before Enrichment was on.
            </Typography>
          </Box>

          <Stack spacing={1.5}>
            {status.steps.map((s) => (
              <Box key={s.step} sx={{ p: 1.5, borderRadius: 1, bgcolor: '#FFFFFF0D' }}>
                <Typography sx={{ fontSize: 14, fontWeight: 700 }}>{s.step}</Typography>
                <Stack direction="row" spacing={2} sx={{ my: 0.5 }} flexWrap="wrap" useFlexGap>
                  {COLUMNS.map((c) => (
                    <Typography key={c} variant="caption" color="text.secondary">
                      {c}: {s[c]}
                    </Typography>
                  ))}
                </Stack>
                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    disabled={busy || s.failed === 0}
                    onClick={() => act(() => EnrichmentService.retryFailed(s.step), `Retry ${s.step}`)}
                  >
                    Retry failed
                  </Button>
                  <Button
                    size="small"
                    disabled={busy || s.stale === 0}
                    onClick={() => act(() => EnrichmentService.rerun(s.step), `Re-run ${s.step}`)}
                  >
                    Re-run stale
                  </Button>
                </Stack>
              </Box>
            ))}
          </Stack>
        </>
      )}
    </Box>
  )
}

export default EnrichmentSettings
