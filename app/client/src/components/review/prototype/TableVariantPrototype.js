// PROTOTYPE (throwaway) for steamreplay issue #86, variant A: dense sortable table, bulk Skip review for admins.
import React from 'react'
import {
  Box,
  Button,
  Checkbox,
  Chip,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  Tooltip,
  Typography,
} from '@mui/material'
import EditNoteIcon from '@mui/icons-material/EditNote'
import FastForwardIcon from '@mui/icons-material/FastForward'
import { fmtLength, relTime } from './reviewPrototypeData'

const SORTS = {
  waiting: (a, b) => a.heldAt - b.heldAt,
  unsure: (a, b) => b.unsure - a.unsure,
  length: (a, b) => a.duration - b.duration,
  title: (a, b) => a.title.localeCompare(b.title),
}

const TableVariantPrototype = ({ clips, isAdmin, me, onOpen, onSkip }) => {
  const [sort, setSort] = React.useState('waiting')
  const [filter, setFilter] = React.useState('all')
  const [selected, setSelected] = React.useState([])

  const shown = clips
    .filter((c) => (filter === 'mine' ? c.uploader?.name === me : filter === 'started' ? !!c.edited : true))
    .sort(SORTS[sort])
  const allSelected = shown.length > 0 && shown.every((c) => selected.includes(c.id))
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <Box sx={{ maxWidth: 1200, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, mb: 1 }}>
        <Typography variant="h5" fontWeight={700}>
          Review
        </Typography>
        <Typography sx={{ color: '#FFFFFF99' }}>{clips.length} clips awaiting review</Typography>
      </Box>
      <Typography sx={{ color: '#FFFFFF80', fontSize: 14, mb: 2 }}>
        Gemini waits for these until someone checks the Transcript.
      </Typography>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, minHeight: 40 }}>
        {[
          ['all', 'All I may edit'],
          ['mine', 'My uploads'],
          ['started', 'Started'],
        ].map(([k, l]) => (
          <Chip key={k} label={l} onClick={() => setFilter(k)} color={filter === k ? 'primary' : 'default'} variant={filter === k ? 'filled' : 'outlined'} />
        ))}
        <Box sx={{ flex: 1 }} />
        {isAdmin && selected.length > 0 && (
          <Button
            variant="outlined"
            color="warning"
            startIcon={<FastForwardIcon />}
            onClick={() => {
              onSkip(selected)
              setSelected([])
            }}
          >
            Skip review ({selected.length})
          </Button>
        )}
      </Box>

      <Table size="small" sx={{ '& td, & th': { borderColor: '#FFFFFF1A' } }}>
        <TableHead>
          <TableRow>
            {isAdmin && (
              <TableCell padding="checkbox">
                <Checkbox
                  checked={allSelected}
                  indeterminate={!allSelected && selected.length > 0}
                  onChange={() => setSelected(allSelected ? [] : shown.map((c) => c.id))}
                />
              </TableCell>
            )}
            <TableCell>
              <TableSortLabel active={sort === 'title'} onClick={() => setSort('title')}>
                Clip
              </TableSortLabel>
            </TableCell>
            <TableCell>Uploader</TableCell>
            <TableCell>
              <TableSortLabel active={sort === 'length'} onClick={() => setSort('length')}>
                Length
              </TableSortLabel>
            </TableCell>
            <TableCell>Speakers</TableCell>
            <TableCell>
              <TableSortLabel active={sort === 'unsure'} onClick={() => setSort('unsure')}>
                Unsure words
              </TableSortLabel>
            </TableCell>
            <TableCell>
              <TableSortLabel active={sort === 'waiting'} onClick={() => setSort('waiting')}>
                Waiting since
              </TableSortLabel>
            </TableCell>
            <TableCell>Progress</TableCell>
            <TableCell align="right" />
          </TableRow>
        </TableHead>
        <TableBody>
          {shown.map((c) => {
            const unnamed = c.speakers.filter((s) => !s.person).length
            return (
              <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(c)}>
                {isAdmin && (
                  <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                    <Checkbox checked={selected.includes(c.id)} onChange={() => toggle(c.id)} />
                  </TableCell>
                )}
                <TableCell>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <Box
                      sx={{
                        width: 96,
                        height: 54,
                        flexShrink: 0,
                        borderRadius: 1,
                        background: c.posterUrl ? `url(${c.posterUrl}) center/cover, ${c.posterFallback}` : c.posterFallback,
                      }}
                    />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600, fontSize: 14 }} noWrap>
                        {c.title}
                      </Typography>
                      <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }} noWrap>
                        {c.game}
                      </Typography>
                    </Box>
                  </Box>
                </TableCell>
                <TableCell>{c.uploader?.name}</TableCell>
                <TableCell>{fmtLength(c.duration)}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {c.speakers.length}
                  {unnamed > 0 && <Typography component="span" sx={{ fontSize: 12, color: '#FFFFFF80' }}> ({unnamed} unnamed)</Typography>}
                </TableCell>
                <TableCell>
                  <Typography sx={{ fontSize: 14, color: c.unsure > 10 ? '#FFB74D' : 'inherit' }}>{c.unsure}</Typography>
                </TableCell>
                <TableCell>{relTime(c.heldAt)}</TableCell>
                <TableCell>
                  {c.edited ? (
                    <Tooltip title={`Last saved by ${c.edited.by}, ${relTime(c.edited.at)}`}>
                      <Chip size="small" color="warning" variant="outlined" label="Edited" />
                    </Tooltip>
                  ) : (
                    <Typography sx={{ fontSize: 12, color: '#FFFFFF66', whiteSpace: 'nowrap' }}>Not started</Typography>
                  )}
                </TableCell>
                <TableCell align="right" onClick={(e) => e.stopPropagation()} sx={{ whiteSpace: 'nowrap' }}>
                  <Button size="small" variant="contained" startIcon={<EditNoteIcon />} onClick={() => onOpen(c)}>
                    Review
                  </Button>
                  {isAdmin && (
                    <Tooltip title="Skip review: release gemini on Scribe's Transcript as it is">
                      <IconButton size="small" sx={{ ml: 0.5 }} onClick={() => onSkip([c.id])}>
                        <FastForwardIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {shown.length === 0 && clips.length > 0 && (
        <Typography sx={{ color: '#FFFFFF80', textAlign: 'center', py: 4 }}>No clips match this filter.</Typography>
      )}
    </Box>
  )
}

export default TableVariantPrototype
