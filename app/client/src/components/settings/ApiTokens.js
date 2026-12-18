import React from 'react'
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import KeyIcon from '@mui/icons-material/VpnKey'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import BlockIcon from '@mui/icons-material/Block'
import AddIcon from '@mui/icons-material/Add'
import { ApiTokenService } from '../../services'
import SnackbarAlert from '../alert/SnackbarAlert'
import { dialogPaperSx, dialogTitleSx, inputSx, helperTextSx, rowBoxSx } from '../../common/modalStyles'

const NAME_MAX = 64

// The API serialises these columns as naive UTC, so the zone has to be supplied.
const formatDate = (value) => {
  if (!value) return null
  const parsed = new Date(`${value}Z`)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toLocaleString()
}

const errorMessage = (err, fallback) => err.response?.data?.error || fallback

const ApiTokens = () => {
  const [tokens, setTokens] = React.useState(null)
  const [createOpen, setCreateOpen] = React.useState(false)
  const [name, setName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [alert, setAlert] = React.useState({ open: false })
  // The one moment the raw secret exists on the client.
  const [revealed, setRevealed] = React.useState(null)
  const [confirmRevoke, setConfirmRevoke] = React.useState(null)

  const load = React.useCallback(async () => {
    try {
      const { data } = await ApiTokenService.list()
      setTokens(data.tokens || [])
    } catch (err) {
      setTokens([])
      setAlert({ open: true, type: 'error', message: 'Failed to load library tokens.' })
    }
  }, [])

  React.useEffect(() => {
    load()
  }, [load])

  const copy = async (value) => {
    try {
      await navigator.clipboard.writeText(value)
      setAlert({ open: true, type: 'success', message: 'Token copied to the clipboard.' })
    } catch {
      setAlert({ open: true, type: 'error', message: 'Could not copy. Select the token and copy it manually.' })
    }
  }

  const handleCreate = async () => {
    setBusy(true)
    try {
      const { data } = await ApiTokenService.create(name.trim() || 'Read-only token')
      setCreateOpen(false)
      setName('')
      setRevealed(data.token)
      await load()
    } catch (err) {
      setAlert({ open: true, type: 'error', message: errorMessage(err, 'Could not create the token.') })
    }
    setBusy(false)
  }

  const handleRevoke = async (token) => {
    setBusy(true)
    try {
      await ApiTokenService.revoke(token.id)
      setConfirmRevoke(null)
      setAlert({ open: true, type: 'success', message: `"${token.name}" was revoked.` })
      await load()
    } catch (err) {
      setAlert({ open: true, type: 'error', message: errorMessage(err, 'Could not revoke the token.') })
    }
    setBusy(false)
  }

  return (
    <Box>
      <SnackbarAlert severity={alert.type} open={alert.open} setOpen={(open) => setAlert({ ...alert, open })}>
        {alert.message}
      </SnackbarAlert>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <KeyIcon sx={{ color: '#66B2FF' }} />
        <Typography sx={{ fontSize: 15, fontWeight: 700 }}>Library Tokens (read-only)</Typography>
      </Stack>

      <Typography sx={{ ...helperTextSx, maxWidth: 560, mb: 2 }}>
        Let the desktop tool read the whole library, private clips included, without a browser session. A token cannot
        upload, edit or delete anything.
      </Typography>

      {tokens === null ? (
        <CircularProgress size={24} />
      ) : (
        <Stack spacing={1.5} sx={{ maxWidth: 560 }}>
          {tokens.length === 0 && (
            <Typography sx={{ ...helperTextSx, fontStyle: 'italic' }}>There are no library tokens yet.</Typography>
          )}

          {tokens.map((token) => (
            <Box key={token.id} sx={{ ...rowBoxSx, alignItems: 'flex-start', py: 1.25, opacity: token.revoked_at ? 0.6 : 1 }}>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography sx={{ fontWeight: 700, fontSize: 14, color: 'white', wordBreak: 'break-word' }}>
                    {token.name}
                  </Typography>
                  {token.revoked_at && <Chip label="Revoked" size="small" color="error" />}
                </Stack>
                <Typography sx={{ fontFamily: 'monospace', fontSize: 13, color: '#FFFFFFB3', mt: 0.25 }}>
                  {token.prefix}
                  {'…'}
                </Typography>
                <Typography sx={{ fontSize: 12, color: '#FFFFFF80', mt: 0.5 }}>
                  {`Created ${formatDate(token.created_at) || 'unknown'}${token.created_by ? ` by ${token.created_by}` : ''}`}
                  {' · '}
                  {token.last_used_at ? `last used ${formatDate(token.last_used_at)}` : 'never used'}
                </Typography>
              </Box>
              {!token.revoked_at && (
                <Tooltip title="Revoke">
                  <IconButton size="small" onClick={() => setConfirmRevoke(token)} sx={{ color: '#FF6B6B' }}>
                    <BlockIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Box>
          ))}

          <Box>
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => {
                setName('')
                setCreateOpen(true)
              }}
            >
              Create token
            </Button>
          </Box>
        </Stack>
      )}

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} PaperProps={{ sx: dialogPaperSx }} maxWidth="xs" fullWidth>
        <DialogTitle sx={dialogTitleSx}>Create a library token (read-only)</DialogTitle>
        <DialogContent>
          <Typography sx={helperTextSx}>Name it after the machine that will use it, so you know which one to revoke.</Typography>
          <TextField
            fullWidth
            size="small"
            autoFocus
            label="Name"
            placeholder="Editing PC"
            value={name}
            inputProps={{ maxLength: NAME_MAX }}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !busy) {
                e.preventDefault()
                handleCreate()
              }
            }}
            sx={{ ...inputSx, mt: 2 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)} sx={{ textTransform: 'none' }}>
            Cancel
          </Button>
          <Button variant="contained" disabled={busy} onClick={handleCreate} sx={{ textTransform: 'none' }}>
            {busy ? <CircularProgress size={20} /> : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(revealed)} onClose={() => setRevealed(null)} PaperProps={{ sx: dialogPaperSx }} maxWidth="sm" fullWidth>
        <DialogTitle sx={dialogTitleSx}>Your new library token</DialogTitle>
        <DialogContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Chip label="Shown once" color="warning" size="small" sx={{ fontWeight: 700 }} />
            <Typography sx={{ ...helperTextSx, fontSize: 13 }}>Copy it now. You won't be able to see it again.</Typography>
          </Stack>
          <Box sx={{ ...rowBoxSx, alignItems: 'center', bgcolor: '#00000059' }}>
            <Typography sx={{ fontFamily: 'monospace', fontSize: 13, color: 'white', wordBreak: 'break-all', flexGrow: 1 }}>
              {revealed?.secret}
            </Typography>
            <Tooltip title="Copy">
              <IconButton size="small" onClick={() => copy(revealed?.secret)} sx={{ color: '#66B2FF' }}>
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => setRevealed(null)} sx={{ textTransform: 'none' }}>
            Done
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(confirmRevoke)} onClose={() => setConfirmRevoke(null)} PaperProps={{ sx: dialogPaperSx }} maxWidth="xs" fullWidth>
        <DialogTitle sx={dialogTitleSx}>Revoke this token?</DialogTitle>
        <DialogContent>
          <Typography sx={helperTextSx}>
            {`Anything using "${confirmRevoke?.name}" will stop being able to read the library immediately. This cannot be undone.`}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmRevoke(null)} sx={{ textTransform: 'none' }}>
            Cancel
          </Button>
          <Button variant="contained" color="error" disabled={busy} onClick={() => handleRevoke(confirmRevoke)} sx={{ textTransform: 'none' }}>
            {busy ? <CircularProgress size={20} /> : 'Revoke'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

export default ApiTokens
