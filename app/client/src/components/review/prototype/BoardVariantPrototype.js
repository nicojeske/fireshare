// PROTOTYPE (throwaway) for steamreplay issue #86, variant B: poster cards in two lanes, "Started" and "Not started",
// like the Videos page. Skip review hides in each card's menu for admins.
import React from 'react'
import { Box, Button, Chip, IconButton, Menu, MenuItem, Typography } from '@mui/material'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import { fmtLength, relTime, SPEAKER_COLOURS } from './reviewPrototypeData'

const Card = ({ c, isAdmin, onOpen, onSkip }) => {
  const [anchor, setAnchor] = React.useState(null)
  const named = c.speakers.filter((s) => s.person).length
  return (
    <Box
      sx={{
        bgcolor: '#FFFFFF0A',
        border: '1px solid #FFFFFF14',
        borderRadius: 2,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        transition: 'border-color .15s',
        '&:hover': { borderColor: '#3399FF' },
      }}
    >
      <Box
        onClick={() => onOpen(c)}
        sx={{
          position: 'relative',
          aspectRatio: '16 / 9',
          cursor: 'pointer',
          background: c.posterUrl ? `url(${c.posterUrl}) center/cover, ${c.posterFallback}` : c.posterFallback,
        }}
      >
        <Box sx={{ position: 'absolute', left: 8, top: 8, display: 'flex', gap: 0.5 }}>
          {c.unsure > 0 && <Chip size="small" label={`${c.unsure} unsure`} sx={{ bgcolor: '#000000B3', color: '#FFE0B2' }} />}
        </Box>
        <Chip size="small" label={fmtLength(c.duration)} sx={{ position: 'absolute', right: 8, bottom: 8, bgcolor: '#000000B3' }} />
        {/* Speaker strip: one bar per Speaker, solid when a Person is set */}
        <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, display: 'flex' }}>
          {c.speakers.map((s, i) => (
            <Box key={s.label} sx={{ flex: 1, bgcolor: SPEAKER_COLOURS[i % SPEAKER_COLOURS.length], opacity: s.person ? 1 : 0.35 }} />
          ))}
        </Box>
      </Box>
      <Box sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 0.5, flex: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 600 }} noWrap>
              {c.title}
            </Typography>
            <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }} noWrap>
              {c.game} · {c.uploader?.name}
            </Typography>
          </Box>
          {isAdmin && (
            <>
              <IconButton size="small" onClick={(e) => setAnchor(e.currentTarget)}>
                <MoreVertIcon fontSize="small" />
              </IconButton>
              <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
                <MenuItem
                  onClick={() => {
                    setAnchor(null)
                    onSkip([c.id])
                  }}
                >
                  Skip review
                </MenuItem>
              </Menu>
            </>
          )}
        </Box>
        <Typography sx={{ fontSize: 12, color: '#FFFFFF99' }}>
          {named}/{c.speakers.length} Speakers named ·{' '}
          {c.edited ? `saved by ${c.edited.by} ${relTime(c.edited.at)}` : `waiting ${relTime(c.heldAt).replace(' ago', '')}`}
        </Typography>
        <Box sx={{ flex: 1 }} />
        <Button fullWidth variant={c.edited ? 'contained' : 'outlined'} startIcon={<PlayArrowIcon />} onClick={() => onOpen(c)} sx={{ mt: 1 }}>
          {c.edited ? 'Continue review' : 'Start review'}
        </Button>
      </Box>
    </Box>
  )
}

const Lane = ({ title, hint, clips, ...rest }) =>
  clips.length > 0 && (
    <Box sx={{ mb: 4 }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 1.5 }}>
        <Typography variant="h6" fontWeight={700}>
          {title}
        </Typography>
        <Typography sx={{ color: '#FFFFFF80', fontSize: 14 }}>
          {clips.length} · {hint}
        </Typography>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 2 }}>
        {clips.map((c) => (
          <Card key={c.id} c={c} {...rest} />
        ))}
      </Box>
    </Box>
  )

const BoardVariantPrototype = ({ clips, isAdmin, onOpen, onSkip }) => {
  const byWait = [...clips].sort((a, b) => a.heldAt - b.heldAt)
  return (
    <Box sx={{ maxWidth: 1400, mx: 'auto' }}>
      <Typography variant="h5" fontWeight={700} sx={{ mb: 3 }}>
        To review
      </Typography>
      <Lane title="Started" hint="someone saved a Correction" clips={byWait.filter((c) => c.edited)} isAdmin={isAdmin} onOpen={onOpen} onSkip={onSkip} />
      <Lane title="Not started" hint="longest waiting first" clips={byWait.filter((c) => !c.edited)} isAdmin={isAdmin} onOpen={onOpen} onSkip={onSkip} />
    </Box>
  )
}

export default BoardVariantPrototype
