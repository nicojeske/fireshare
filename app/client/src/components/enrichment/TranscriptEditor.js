import React from 'react'
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, Tooltip, Typography } from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import UndoIcon from '@mui/icons-material/Undo'
import CheckIcon from '@mui/icons-material/Check'
import RestoreIcon from '@mui/icons-material/Restore'
import { VideoService } from '../../services'
import { getVideoSources } from '../../common/utils'
import { createPlayhead, playheadToSource, seekTarget, trimFromInfo } from './clipSeek'
import { speakerName } from './clipTranscript'
import { reviewSummary } from './clipContextFormat'
import { buildTurns, editWord, moveBoundary, moveWords, speakerLabels, splitWords } from './correctionModel'
import { useCorrectionEditor } from './useCorrectionEditor'
import TranscriptEditorLane from './TranscriptEditorLane'
import TranscriptEditorPanel from './TranscriptEditorPanel'
import TranscriptEditorSpeakers from './TranscriptEditorSpeakers'

const JUMP_LEAD_S = 0.4 // J/K seek a little before the unsure word, to hear it in context

const isTyping = () => {
  const el = document.activeElement
  return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable))
}

const SAVE_LABEL = { pending: 'Saving…', saving: 'Saving…', saved: 'Saved' }

// The Clip's video on the stage: a plain <video> feeding `playhead` with player time.
const StageVideo = ({ src, videoRef, playhead }) => {
  React.useEffect(() => {
    const v = videoRef.current
    if (!v) return undefined
    let raf = 0
    const tick = () => {
      playhead.set(v.currentTime)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [videoRef, playhead])
  return (
    <Box
      component="video"
      ref={videoRef}
      src={src}
      controls
      preload="auto"
      data-testid="editor-video"
      sx={{ width: '100%', maxHeight: '100%', objectFit: 'contain', bgcolor: '#000', borderRadius: 1, display: 'block' }}
    />
  )
}

const EditorBody = ({ videoId, details, onClose }) => {
  const ed = useCorrectionEditor(videoId)
  const videoRef = React.useRef(null)
  const playhead = React.useMemo(() => createPlayhead(), [])
  const trim = React.useMemo(() => trimFromInfo(details.info), [details.info])
  const [range, setRange] = React.useState(null)
  const [flash, setFlash] = React.useState(null)
  const [closing, setClosing] = React.useState(false)
  const [confirmRevert, setConfirmRevert] = React.useState(false)

  const src = React.useMemo(() => {
    const sources = getVideoSources(videoId, details.info, details.extension || '.mp4')
    const s = sources.find((x) => x.selected) || sources[0]
    return s && s.src
  }, [videoId, details])

  const words = React.useMemo(() => (ed.doc ? ed.doc.words : []), [ed.doc])
  const turns = React.useMemo(() => buildTurns(words), [words])
  const speakers = React.useMemo(() => (ed.ctx && ed.ctx.transcript && ed.ctx.transcript.speakers) || [], [ed.ctx])
  const labels = React.useMemo(() => (ed.doc ? speakerLabels(ed.doc) : []), [ed.doc])
  const docPersons = ed.doc ? ed.doc.persons : null
  // A named Speaker shows its Person; any other "Speaker n" (suggestions show only in the list).
  const nameOf = React.useCallback(
    (l) => {
      const id = docPersons && docPersons[l]
      if (id == null) return speakerName(null, l)
      const p = ed.persons.find((x) => x.id === id) || speakers.find((s) => s.person_id === id && s.name)
      return (p && p.name) || speakerName(null, l)
    },
    [docPersons, ed.persons, speakers],
  )
  const isNew = React.useCallback((l) => !speakers.some((s) => s.label === l), [speakers])
  const laughter = React.useMemo(
    () => ((ed.ctx && ed.ctx.audio_cues) || []).filter((c) => c.source === 'scribe' && c.kind === 'laughter').map((c) => ({ start: c.t, end: c.end })),
    [ed.ctx],
  )
  const duration = Math.max(1, details.info?.duration || 0, ...words.map((w) => w.end), ...laughter.map((l) => l.end))
  const selected = React.useMemo(() => {
    if (!range) return new Set()
    return new Set(words.filter((w) => (w.start + w.end) / 2 >= range.a && (w.start + w.end) / 2 <= range.b).map((w) => w.id))
  }, [words, range])
  const unsure = words.filter((w) => w.unsure).length

  const toSource = React.useCallback((playerTime) => playheadToSource(playerTime, trim), [trim])
  const seek = React.useCallback(
    (t) => {
      const target = seekTarget(t, trim)
      const v = videoRef.current
      if (target === null || !v) return
      v.currentTime = target
      playhead.set(target)
    },
    [trim, playhead],
  )
  const selectTurn = React.useCallback(
    (tu) => {
      setRange({ a: tu.start, b: tu.end })
      seek(tu.start)
    },
    [seek],
  )
  const { apply } = ed
  const onEdit = React.useCallback((id, text) => apply((doc) => editWord(doc, id, text)), [apply])
  const onBoundary = React.useCallback((before, after, at) => apply((doc) => moveBoundary(doc, before, after, at)), [apply])

  const close = React.useCallback(() => {
    setClosing(true)
    ed.close().finally(onClose)
  }, [ed, onClose])

  const reviewed = Boolean(ed.review && ed.review.state === 'reviewed')
  const toggleReviewed = React.useCallback(() => ed.setReviewed(!reviewed), [ed, reviewed])
  const doRevert = () => {
    setConfirmRevert(false)
    setRange(null)
    ed.revert()
  }

  React.useEffect(() => {
    if (!flash) return undefined
    const id = setTimeout(() => setFlash(null), 2200)
    return () => clearTimeout(id)
  }, [flash])

  // Keys. Captured on window so the page under the editor (its player, its arrow keys) never
  // sees them; a focused text field gets its keys as usual.
  const keys = React.useRef()
  keys.current = { words, range, selected, labels, nameOf, ed, close, reviewed }
  React.useEffect(() => {
    const onKey = (e) => {
      if (isTyping() || e.key === 'Tab') return
      e.stopPropagation()
      const { words, range, selected, labels, nameOf, ed, close, reviewed } = keys.current
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'z') {
        e.preventDefault()
        ed.undo()
        return
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (e.code === 'Space') {
        e.preventDefault()
        const v = videoRef.current
        if (v) v.paused ? v.play().catch(() => {}) : v.pause()
      } else if (/^[1-9]$/.test(e.key)) {
        const label = labels[Number(e.key) - 1]
        if (!label) return setFlash(`No Speaker ${e.key}`)
        if (!selected.size) return setFlash('Select words on the Speakers lane first')
        const moving = words.filter((w) => selected.has(w.id) && w.speaker !== label).length
        if (!moving) return setFlash(`Already ${nameOf(label)}`)
        ed.apply((doc) => moveWords(doc, [...selected], label))
        setFlash(`${moving} word(s) → ${nameOf(label)}`)
      } else if (k === 'n') {
        if (!selected.size) return setFlash('Select words on the Speakers lane first')
        ed.apply((doc) => splitWords(doc, [...selected]))
        setFlash(`Split ${selected.size} word(s) into a new Speaker`)
      } else if (k === 'j' || k === 'k') {
        // Step from the selected word, not the playhead: J/K seek to just before the word.
        const now = toSource(playhead.get())
        const from = range ? (k === 'j' ? Math.max(now, range.a) : Math.min(now, range.a)) : now
        const list = words.filter((w) => w.unsure)
        const w = k === 'j' ? list.find((u) => u.start > from + 0.05) : [...list].reverse().find((u) => u.start < from - 0.05)
        if (!w) return setFlash('No more unsure words that way')
        seek(Math.max(0, w.start - JUMP_LEAD_S))
        setRange({ a: w.start, b: w.end })
      } else if (k === 'r') {
        e.preventDefault()
        if (reviewed) setFlash('Already reviewed')
        else if (!ed.reviewBusy && ed.doc) ed.setReviewed(true)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        if (range) setRange(null)
        else close()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [playhead, seek, toSource])

  const title = details.info?.title || 'Clip'
  const summary = reviewSummary(ed.review)
  const saveChip = ed.save.status === 'error' ? null : SAVE_LABEL[ed.save.status]

  return (
    <Box sx={{ height: '100%', display: 'grid', gridTemplateRows: 'auto auto minmax(0, 1fr) auto', gap: 1, p: 1.5, boxSizing: 'border-box', color: '#fff' }} data-testid="transcript-editor">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</Typography>
        <Chip size="small" variant="outlined" label={ed.save.correctionId ? 'Corrected' : 'Scribe'} />
        {saveChip && <Chip size="small" label={saveChip} color={ed.save.status === 'saved' ? 'success' : 'default'} data-testid="editor-save-state" />}
        {summary && summary.label && (
          <Tooltip title={[summary.detail, summary.saved].filter(Boolean).join(' · ')}>
            <Chip size="small" variant="outlined" color={summary.color} label={summary.label} data-testid="editor-review-state" />
          </Tooltip>
        )}
        <Box sx={{ flex: 1 }} />
        {flash && <Chip size="small" label={flash} color="info" variant="outlined" />}
        {ed.doc && (
          <>
            <Tooltip title="Delete the correction and start over from Scribe's transcript">
              <span>
                <Button size="small" color="inherit" startIcon={<RestoreIcon />} disabled={ed.reviewBusy || closing} onClick={() => setConfirmRevert(true)} data-testid="editor-revert">
                  Revert to Scribe
                </Button>
              </span>
            </Tooltip>
            <Tooltip title={reviewed ? 'Reopen this clip for review' : 'Mark reviewed (R)'}>
              <span>
                <Button
                  size="small"
                  variant={reviewed ? 'outlined' : 'contained'}
                  color={reviewed ? 'inherit' : 'success'}
                  startIcon={<CheckIcon />}
                  disabled={ed.reviewBusy || closing}
                  onClick={toggleReviewed}
                  data-testid="editor-mark-reviewed"
                >
                  {reviewed ? 'Unmark reviewed' : 'Mark reviewed'}
                </Button>
              </span>
            </Tooltip>
          </>
        )}
        <Tooltip title="Close (Esc)">
          <span>
            <IconButton onClick={close} disabled={closing} aria-label="Close the editor" sx={{ color: '#fff' }}>
              <CloseIcon />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {ed.notice && (
          <Alert severity="warning" onClose={ed.dismissNotice} data-testid="editor-reset-notice">
            {ed.notice}
          </Alert>
        )}
        {ed.save.status === 'error' && (
          <Alert severity="error" data-testid="editor-save-error">
            {ed.save.error}
          </Alert>
        )}
        {ed.reviewError && (
          <Alert severity="error" data-testid="editor-review-error">
            {ed.reviewError}
          </Alert>
        )}
        {ed.loadError && <Alert severity="error">{ed.loadError}</Alert>}
      </Box>
      {ed.loadError ? null : !ed.doc ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 480px' }, gap: 1.5, minHeight: 0 }}>
            <Box sx={{ minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: '#000', borderRadius: 1 }}>
              <StageVideo src={src} videoRef={videoRef} playhead={playhead} />
            </Box>
            <Box sx={{ minHeight: 0, display: 'flex', flexDirection: 'column', border: '1px solid #FFFFFF14', borderRadius: 2, bgcolor: '#0B132B66', p: 1.25, gap: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>Transcript</Typography>
                <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }}>{unsure ? `${unsure} unsure` : 'no unsure words'}</Typography>
                <Box sx={{ flex: 1 }} />
                <Tooltip title="Undo (Ctrl+Z)">
                  <span>
                    <IconButton size="small" disabled={!ed.canUndo} onClick={ed.undo} aria-label="Undo" sx={{ color: '#fff' }}>
                      <UndoIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Box>
              <TranscriptEditorPanel
                words={words}
                turns={turns}
                nameOf={nameOf}
                selected={selected}
                onSelectTurn={selectTurn}
                onSeek={seek}
                onEdit={onEdit}
                playhead={playhead}
                toSource={toSource}
              />
              <TranscriptEditorSpeakers doc={ed.doc} labels={labels} persons={ed.persons} suggestions={ed.suggestions} isNew={isNew} nameOf={nameOf} apply={apply} />
            </Box>
          </Box>
          <Box sx={{ border: '1px solid #FFFFFF14', borderRadius: 2, bgcolor: '#0B132B66', p: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 0.5 }}>
              <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#FFFFFFB3' }}>SPEAKERS LANE</Typography>
              <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }}>{selected.size ? `${selected.size} word(s) selected` : 'Drag to select words'}</Typography>
              <Box sx={{ flex: 1 }} />
              <Typography sx={{ fontSize: 11, color: '#FFFFFF73' }}>drag to select · 1–9 move to Speaker · N split · drag a boundary · click a turn to seek · J/K unsure · Space play · Ctrl+Z undo · R mark reviewed · Esc clear / close</Typography>
            </Box>
            <TranscriptEditorLane
              words={words}
              turns={turns}
              labels={labels}
              nameOf={nameOf}
              selected={selected}
              range={range}
              onRange={setRange}
              onSelectTurn={selectTurn}
              onSeek={seek}
              onBoundary={onBoundary}
              playhead={playhead}
              toSource={toSource}
              duration={duration}
              laughter={laughter}
            />
          </Box>
        </>
      )}
      <Dialog open={confirmRevert} onClose={() => setConfirmRevert(false)} data-testid="editor-revert-confirm">
        <DialogTitle>Revert to Scribe?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This deletes the correction, including every edit and Speaker assignment in it, and reopens the clip for review. Scribe's transcript is loaded again.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmRevert(false)}>Cancel</Button>
          <Button color="error" onClick={doRevert} data-testid="editor-revert-confirm-button">
            Revert
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

// Full-screen timeline editor for a Clip's Transcript (variant E). Plays the Clip on its own
// stage; every edit autosaves as the Clip's Correction. onClose runs once the last edit is stored.
const TranscriptEditor = ({ videoId, open, onClose }) => {
  const [details, setDetails] = React.useState(null)
  const [error, setError] = React.useState(null)

  React.useEffect(() => {
    if (!open) return undefined
    let live = true
    setDetails(null)
    setError(null)
    VideoService.getDetails(videoId)
      .then((r) => live && setDetails(r.data))
      .catch(() => live && setError('Could not load the Clip.'))
    return () => {
      live = false
    }
  }, [videoId, open])

  return (
    <Dialog fullScreen open={open} onClose={onClose} disableEscapeKeyDown PaperProps={{ sx: { bgcolor: '#0A1229', backgroundImage: 'none' } }}>
      {error && <Alert severity="error" onClose={onClose}>{error}</Alert>}
      {!error && !details && (
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
          <CircularProgress />
        </Box>
      )}
      {details && <EditorBody videoId={videoId} details={details} onClose={onClose} />}
    </Dialog>
  )
}

export default TranscriptEditor
