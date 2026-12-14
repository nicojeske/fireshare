import React from 'react'
import { Box, Button, CircularProgress, TextField, Typography } from '@mui/material'
import { GroupLoreService } from '../../services'
import SnackbarAlert from '../alert/SnackbarAlert'
import { inputSx, helperTextSx } from '../../common/modalStyles'

const NOTE_MAX = 20000

const GroupLore = () => {
  const [note, setNote] = React.useState('')
  const [terms, setTerms] = React.useState('')
  const [saved, setSaved] = React.useState({ note: '', terms: '' })
  const [loaded, setLoaded] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [alert, setAlert] = React.useState({ open: false })

  const apply = (data) => {
    const next = { note: data.note || '', terms: (data.terms || []).join('\n') }
    setNote(next.note)
    setTerms(next.terms)
    setSaved(next)
  }

  React.useEffect(() => {
    GroupLoreService.get()
      .then(({ data }) => apply(data))
      .catch(() => setAlert({ open: true, type: 'error', message: 'Failed to load Group Lore.' }))
      .finally(() => setLoaded(true))
  }, [])

  const save = async () => {
    setBusy(true)
    try {
      const { data } = await GroupLoreService.save(note, terms)
      apply(data)
      setAlert({ open: true, type: 'success', message: 'Group Lore saved.' })
    } catch (err) {
      setAlert({ open: true, type: 'error', message: err.response?.data?.error || 'Failed to save Group Lore.' })
    } finally {
      setBusy(false)
    }
  }

  const dirty = note !== saved.note || terms !== saved.terms

  if (!loaded) return <CircularProgress size={24} />

  return (
    <Box>
      <SnackbarAlert severity={alert.type} open={alert.open} setOpen={(open) => setAlert({ ...alert, open })}>
        {alert.message}
      </SnackbarAlert>
      <Typography variant="h6" sx={{ mb: 0.5 }}>
        Group Lore
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
        In-jokes, nicknames and running gags. Visible to admins and the drafting agent only. Changing it does not
        re-run Enrichment.
      </Typography>
      <TextField
        label="Note (Markdown)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        multiline
        minRows={8}
        maxRows={24}
        fullWidth
        inputProps={{ maxLength: NOTE_MAX }}
        sx={{ ...inputSx, mb: 2 }}
      />
      <TextField
        label="Lore Terms"
        value={terms}
        onChange={(e) => setTerms(e.target.value)}
        multiline
        minRows={5}
        maxRows={20}
        fullWidth
        helperText="One term per line: names, nicknames and slang spelled the way the group says them."
        FormHelperTextProps={{ sx: helperTextSx }}
        sx={{ ...inputSx, mb: 2 }}
      />
      <Button variant="contained" onClick={save} disabled={busy || !dirty}>
        {busy ? 'Saving...' : 'Save Group Lore'}
      </Button>
    </Box>
  )
}

export default GroupLore
