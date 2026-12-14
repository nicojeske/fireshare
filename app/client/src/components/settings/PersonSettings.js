import React from 'react'
import { Box, Button, Chip, MenuItem, Select, Stack, Typography } from '@mui/material'
import GroupIcon from '@mui/icons-material/Group'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import { PersonService, TagService, UserService } from '../../services'
import SnackbarAlert from '../alert/SnackbarAlert'

const NO_USER = ''

const errorMessage = (err, fallback) => err.response?.data?.error || fallback

const PersonSettings = () => {
  const [persons, setPersons] = React.useState([])
  const [tags, setTags] = React.useState([])
  const [users, setUsers] = React.useState([])
  const [newTagId, setNewTagId] = React.useState('')
  const [alert, setAlert] = React.useState({ open: false })

  const load = React.useCallback(async () => {
    try {
      const [p, t, u] = await Promise.all([PersonService.list(), TagService.getTags(), UserService.listUsers()])
      setPersons(p.data)
      setTags(t.data)
      setUsers(u.data.users)
    } catch (err) {
      setAlert({ open: true, type: 'error', message: errorMessage(err, 'Could not load persons.') })
    }
  }, [])

  React.useEffect(() => {
    load()
  }, [load])

  const run = async (action, fallback) => {
    try {
      await action()
      await load()
    } catch (err) {
      setAlert({ open: true, type: 'error', message: errorMessage(err, fallback) })
    }
  }

  const markTag = () => {
    const tagId = newTagId
    setNewTagId('')
    return run(() => PersonService.set(tagId, null), 'Could not mark the tag as a person.')
  }

  const personTagIds = new Set(persons.map((p) => p.tag_id))
  const unmarkedTags = tags.filter((t) => !personTagIds.has(t.id))

  return (
    <Box>
      <SnackbarAlert severity={alert.type} open={alert.open} setOpen={(open) => setAlert({ ...alert, open })}>
        {alert.message}
      </SnackbarAlert>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <GroupIcon sx={{ color: '#66B2FF' }} />
        <Typography sx={{ fontSize: 15, fontWeight: 700 }}>Persons</Typography>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
        A person tag stands for one person of the group, named like the tag. Link it to that person&apos;s account so
        clips they upload get them as the Recorder. One account can be linked to one person only.
      </Typography>

      <Stack direction="row" spacing={1} sx={{ mb: 2 }} alignItems="center">
        <Select
          size="small"
          displayEmpty
          value={newTagId}
          onChange={(e) => setNewTagId(e.target.value)}
          sx={{ minWidth: 220 }}
        >
          <MenuItem value="" disabled>
            Mark a tag as a person...
          </MenuItem>
          {unmarkedTags.map((t) => (
            <MenuItem key={t.id} value={t.id}>
              {t.name}
            </MenuItem>
          ))}
        </Select>
        <Button variant="contained" disabled={newTagId === ''} onClick={markTag}>
          Add
        </Button>
      </Stack>

      {persons.length === 0 && (
        <Typography variant="caption" color="text.secondary">
          No person tags yet.
        </Typography>
      )}

      <Stack spacing={1}>
        {persons.map((p) => {
          const takenByOthers = new Set(persons.filter((o) => o.id !== p.id).map((o) => o.user_id))
          return (
            <Stack key={p.id} direction="row" spacing={1.5} alignItems="center">
              <Chip label={p.name} sx={{ minWidth: 100, ...(p.color ? { bgcolor: p.color } : {}) }} />
              <Select
                size="small"
                displayEmpty
                value={p.user_id ?? NO_USER}
                onChange={(e) =>
                  run(
                    () => PersonService.set(p.tag_id, e.target.value === NO_USER ? null : e.target.value),
                    'Could not link the user.'
                  )
                }
                sx={{ minWidth: 200 }}
              >
                <MenuItem value={NO_USER}>No linked user</MenuItem>
                {users.map((u) => (
                  <MenuItem key={u.id} value={u.id} disabled={takenByOthers.has(u.id)}>
                    {u.username}
                  </MenuItem>
                ))}
              </Select>
              <Button
                size="small"
                color="inherit"
                startIcon={<DeleteOutlineIcon />}
                onClick={() => run(() => PersonService.unmark(p.tag_id), 'Could not unmark the tag.')}
              >
                Unmark
              </Button>
            </Stack>
          )
        })}
      </Stack>
    </Box>
  )
}

export default PersonSettings
