import React from 'react'
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, Tooltip, Typography } from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import UndoIcon from '@mui/icons-material/Undo'
import CheckIcon from '@mui/icons-material/Check'
import RestoreIcon from '@mui/icons-material/Restore'
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown'
import { VideoService } from '../../services'
import { getVideoSources } from '../../common/utils'
import { editorSource } from './editorSource'
import { createPlayhead, playheadToSource, seekTarget, trimFromInfo } from './clipSeek'
import { speakerName } from './clipTranscript'
import { buildTurns, editWord, moveBoundary, moveWord, moveWords, planRetime, setEdge, speakerLabels, splitWords } from './correctionModel'
import { REVIEW_STATE, reviewSummary } from './clipContextFormat'
import { useEditorKeys } from './useEditorKeys'
import { useCorrectionEditor } from './useCorrectionEditor'
import { useWaveformAudio } from './useWaveformAudio'
import TranscriptEditorLane from './TranscriptEditorLane'
import TranscriptEditorPanel from './TranscriptEditorPanel'
import TranscriptEditorSpeakers from './TranscriptEditorSpeakers'
import SpeakerPicker, { commonSpeaker } from './SpeakerPicker'

const SAVE_LABEL = { pending: 'Saving…', saving: 'Saving…', saved: 'Saved' }

// The Clip's video on the stage: a plain <video> feeding `playhead` with player time,
// every frame while it plays and once on each seek or pause (no frame loop while paused).
const StageVideo = ({ src, videoRef, playhead }) => {
  React.useEffect(() => {
    const v = videoRef.current
    if (!v) return undefined
    let raf = 0
    const sync = () => playhead.set(v.currentTime)
    const tick = () => {
      sync()
      raf = requestAnimationFrame(tick)
    }
    const start = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(tick)
    }
    const stop = () => {
      cancelAnimationFrame(raf)
      raf = 0
      sync()
    }
    const SYNC = ['seeking', 'seeked', 'timeupdate', 'loadedmetadata', 'emptied']
    v.addEventListener('play', start)
    v.addEventListener('pause', stop)
    v.addEventListener('ended', stop)
    SYNC.forEach((e) => v.addEventListener(e, sync))
    if (!v.paused) start()
    else sync()
    return () => {
      cancelAnimationFrame(raf)
      v.removeEventListener('play', start)
      v.removeEventListener('pause', stop)
      v.removeEventListener('ended', stop)
      SYNC.forEach((e) => v.removeEventListener(e, sync))
    }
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
  const waveform = useWaveformAudio(videoId)
  const videoRef = React.useRef(null)
  const laneRef = React.useRef(null) // the Speakers lane's {zoomBy, fit}, for the zoom keys
  const playhead = React.useMemo(() => createPlayhead(), [])
  const trim = React.useMemo(() => trimFromInfo(details.info), [details.info])
  const [range, setRange] = React.useState(null)
  const [closing, setClosing] = React.useState(false)
  const closingRef = React.useRef(false)
  const rootRef = React.useRef(null)
  const [confirmRevert, setConfirmRevert] = React.useState(false)
  const [moveAnchor, setMoveAnchor] = React.useState(null) // the lane's "Move to Speaker" picker

  const src = React.useMemo(
    () => editorSource(getVideoSources(videoId, details.info, details.extension || '.mp4')),
    [videoId, details],
  )

  const words = React.useMemo(() => (ed.doc ? ed.doc.words : []), [ed.doc])
  const turns = React.useMemo(() => buildTurns(words), [words])
  const labels = React.useMemo(() => (ed.doc ? speakerLabels(ed.doc) : []), [ed.doc])
  const docPersons = ed.doc ? ed.doc.persons : null
  // A named Speaker shows its Person; any other "Speaker n" (suggestions show only in the list).
  const nameOf = React.useCallback(
    (l) => {
      const id = docPersons && docPersons[l]
      if (id == null) return speakerName(null, l)
      const p = ed.persons.find((x) => x.id === id) || ed.speakers.find((s) => s.person_id === id && s.name)
      return (p && p.name) || speakerName(null, l)
    },
    [docPersons, ed.persons, ed.speakers],
  )
  const { laughter } = ed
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
  const onMove = React.useCallback((ids, label) => apply((doc) => moveWords(doc, ids, label)), [apply])
  const onSplit = React.useCallback((ids) => apply((doc) => splitWords(doc, ids)), [apply])

  // Plays exactly [a, b] (source seconds) once: seek, play, pause at b. The user pausing or seeking
  // elsewhere cancels the automatic pause.
  const auditionRef = React.useRef(null) // {end, target}
  const audition = React.useCallback(
    (a, b) => {
      const target = seekTarget(a, trim)
      const v = videoRef.current
      if (target === null || !v) return
      auditionRef.current = { end: b, target }
      v.currentTime = target
      playhead.set(target)
      v.play().catch(() => {})
    },
    [trim, playhead],
  )
  React.useEffect(() => {
    const v = videoRef.current
    const unsub = playhead.subscribe(() => {
      const au = auditionRef.current
      if (au && v && toSource(playhead.get()) >= au.end) {
        auditionRef.current = null
        v.pause()
      }
    })
    const cancel = () => (auditionRef.current = null)
    const onSeeking = () => {
      const au = auditionRef.current
      if (au && Math.abs(v.currentTime - au.target) > 0.05) cancel()
    }
    if (v) {
      v.addEventListener('pause', cancel)
      v.addEventListener('seeking', onSeeking)
    }
    return () => {
      unsub()
      if (v) {
        v.removeEventListener('pause', cancel)
        v.removeEventListener('seeking', onSeeking)
      }
    }
  }, [playhead, toSource])

  // Retime word `id` ('move': t is the new start; 'start' / 'end': t is the new edge). The word
  // becomes the selection. A drop auditions the word's new span; a nudge (mergeKey) does not.
  const retime = React.useCallback(
    (id, mode, t, opts = {}) => {
      const mine = planRetime(words, id, mode, t, duration).find((c) => c.id === id)
      if (!mine) return
      apply((doc) => (mode === 'move' ? moveWord(doc, id, t, duration) : setEdge(doc, id, mode, t, duration)), opts.mergeKey)
      setRange({ a: mine.start, b: mine.end })
      if (opts.audition) audition(mine.start, mine.end)
    },
    [words, duration, apply, audition],
  )
  const onRetime = React.useCallback((id, mode, t) => retime(id, mode, t, { audition: true }), [retime])
  const onSelectWord = React.useCallback(
    (w) => {
      setRange({ a: w.start, b: w.end })
      seek(w.start)
    },
    [seek],
  )

  // Once: a second Esc (or click) while the last edit is being stored must not run onClose again.
  const close = React.useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    ed.flushAndSettle().finally(onClose)
  }, [ed, onClose])

  const reviewed = Boolean(ed.review && ed.review.state === REVIEW_STATE.REVIEWED)
  const toggleReviewed = React.useCallback(() => ed.setReviewed(!reviewed), [ed, reviewed])
  const doRevert = () => {
    setConfirmRevert(false)
    setRange(null)
    ed.revert()
  }

  const { flash } = useEditorKeys(rootRef, { ed, words, range, setRange, selected, labels, nameOf, reviewed, closing, close, seek, toSource, playhead, videoRef, laneRef, retime })

  const title = details.info?.title || 'Clip'
  const summary = reviewSummary(ed.review)
  const saveChip = ed.save.status === 'error' ? null : SAVE_LABEL[ed.save.status]

  return (
    <Box ref={rootRef} sx={{ height: '100%', display: 'grid', gridTemplateRows: 'auto auto minmax(0, 1fr) auto', gap: 1, p: 1.5, boxSizing: 'border-box', color: '#fff' }} data-testid="transcript-editor">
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
            {ed.save.correctionId && (
              <Tooltip title="Delete the correction and start over from Scribe's transcript">
                <span>
                  <Button size="small" color="inherit" startIcon={<RestoreIcon />} disabled={ed.reviewBusy || closing} onClick={() => setConfirmRevert(true)} data-testid="editor-revert">
                    Revert to Scribe
                  </Button>
                </span>
              </Tooltip>
            )}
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
                labels={labels}
                nameOf={nameOf}
                selected={selected}
                onSelectTurn={selectTurn}
                onSelectRange={setRange}
                onSeek={seek}
                onEdit={onEdit}
                onMove={onMove}
                onSplit={onSplit}
                playhead={playhead}
                toSource={toSource}
              />
              <TranscriptEditorSpeakers doc={ed.doc} labels={labels} persons={ed.persons} suggestions={ed.suggestions} isAddedInEditor={ed.isAddedInEditor} nameOf={nameOf} apply={apply} />
            </Box>
          </Box>
          <Box sx={{ border: '1px solid #FFFFFF14', borderRadius: 2, bgcolor: '#0B132B66', p: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 0.5 }}>
              <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#FFFFFFB3' }}>SPEAKERS LANE</Typography>
              <Typography sx={{ fontSize: 12, color: '#FFFFFF80' }}>{selected.size ? `${selected.size} word(s) selected` : 'Drag to select words'}</Typography>
              {selected.size > 0 && (
                <Button size="small" color="inherit" endIcon={<ArrowDropDownIcon />} onClick={(e) => setMoveAnchor(e.currentTarget)} data-testid="editor-move-to-speaker" sx={{ py: 0, fontSize: 12 }}>
                  Move to Speaker
                </Button>
              )}
              <SpeakerPicker
                anchorEl={moveAnchor}
                onClose={() => setMoveAnchor(null)}
                labels={labels}
                nameOf={nameOf}
                current={commonSpeaker(words.filter((w) => selected.has(w.id)))}
                onPick={(label) => onMove([...selected], label)}
                onNew={() => onSplit([...selected])}
              />
              <Box sx={{ flex: 1 }} />
              <Typography sx={{ fontSize: 11, color: '#FFFFFF73' }}>drag to select · drag a word or its edge to retime · 1–9 move to Speaker · N split · drag a boundary · click a turn to seek · J/K unsure · Space play · Ctrl/⌘+wheel or +/− zoom · 0 fit · Shift+wheel pan · Alt+←/→ nudge a word 10 ms (Shift 50, +Ctrl end only) · Ctrl+Z undo · R mark reviewed · Esc clear / close</Typography>
            </Box>
            <TranscriptEditorLane
              ref={laneRef}
              videoRef={videoRef}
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
              onSelectWord={onSelectWord}
              onRetime={onRetime}
              playhead={playhead}
              toSource={toSource}
              duration={duration}
              laughter={laughter}
              waveform={waveform}
              trim={trim}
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
