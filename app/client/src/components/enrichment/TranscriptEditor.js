import React from 'react'
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, Menu, MenuItem, Tooltip, Typography } from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import UndoIcon from '@mui/icons-material/Undo'
import HelpOutlineIcon from '@mui/icons-material/HelpOutline'
import RedoIcon from '@mui/icons-material/Redo'
import CheckIcon from '@mui/icons-material/Check'
import RestoreIcon from '@mui/icons-material/Restore'
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown'
import { VideoService } from '../../services'
import { getVideoSources } from '../../common/utils'
import { editorSource } from './editorSource'
import { createPlayhead, playheadToSource, seekTarget, trimFromInfo } from './clipSeek'
import { speakerName } from './clipTranscript'
import {
  buildTurns,
  deleteWords,
  drawWord,
  editWord,
  insertAfter,
  insertAfterSpan,
  insertLine,
  nextLabel,
  nextWordId,
  idsRange,
  clashMessage,
  defaultSpan,
  moveBoundary,
  moveGroup,
  moveWord,
  moveWords,
  planRetime,
  RETIME,
  selectedIds,
  setEdge,
  speakerLabels,
  splitWords,
  toggleWord,
  wordRange,
} from './correctionModel'
import { REVIEW_STATE, reviewSummary } from './clipContextFormat'
import { useAudition } from './useAudition'
import { useEditorKeys } from './useEditorKeys'
import { useFlash } from './useFlash'
import { useCorrectionEditor } from './useCorrectionEditor'
import { useWaveformAudio } from './useWaveformAudio'
import CheatSheet from './CheatSheet'
import { contextMenuEntries } from './contextMenu'
import { clampLaneHeight, defaultLaneHeight, loadLaneHeight, saveLaneHeight } from './laneLayout'
import TranscriptEditorLane from './TranscriptEditorLane'
import TranscriptEditorPanel from './TranscriptEditorPanel'
import TranscriptEditorSpeakers from './TranscriptEditorSpeakers'
import SpeakerPicker, { commonSpeaker } from './SpeakerPicker'
import { REVIEWING_COLOUR, reviewingText } from '../review/reviewing'
import { useReviewing } from '../review/useReviewing'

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

// `others`: who else is reviewing the Clip now.
const EditorBody = ({ videoId, details, others, onClose }) => {
  const title = details.info?.title || 'Clip'
  const ed = useCorrectionEditor(videoId, title)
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
  const [cheatAnchor, setCheatAnchor] = React.useState(null) // the cheat sheet popover's anchor
  const cheatButtonRef = React.useRef(null)
  const toggleCheatSheet = React.useCallback(() => setCheatAnchor((a) => (a ? null : cheatButtonRef.current)), [])
  // The lane card's height: the user's splitter size (remembered), else every row up to 60% of the editor.
  const [dragLaneH, setDragLaneH] = React.useState(() => loadLaneHeight(window.localStorage))
  const [editorH, setEditorH] = React.useState(0)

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
  const selected = React.useMemo(() => selectedIds(words, range), [words, range])
  const unsure = words.filter((w) => w.unsure).length
  // A selection of words whose words are gone (an undo, a delete) leaves no shading behind; a plain time range may be empty.
  React.useEffect(() => {
    if (range && (range.id !== undefined || range.ids) && !selected.size) setRange(null)
  }, [range, selected])

  React.useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return undefined
    const measure = () => setEditorH(el.clientHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const laneH = editorH
    ? dragLaneH != null
      ? clampLaneHeight(dragLaneH, editorH)
      : defaultLaneHeight(labels.length, editorH)
    : undefined
  const startSplit = (e) => {
    e.preventDefault()
    const y0 = e.clientY
    const h0 = laneH
    let h = h0
    let moved = false
    const move = (ev) => {
      moved = true
      h = clampLaneHeight(h0 + (y0 - ev.clientY), editorH)
      setDragLaneH(h)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) saveLaneHeight(window.localStorage, h) // a click without a drag keeps the lane fitting its rows
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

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
      setRange(idsRange(words, tu.words.map((w) => w.id))) // the turn's own words, never another Speaker's Crosstalk
      seek(tu.start)
    },
    [words, seek],
  )
  const { apply } = ed
  const onEdit = React.useCallback((id, text) => apply((doc) => editWord(doc, id, text)), [apply])
  const [flash, setFlash] = useFlash()
  // Applies op(doc, {onClash, onNoRoom}) as one edit; a refusal flashes why (a clash: which Speaker and
  // when; no room: `noRoom`) and changes nothing. True when the edit was not refused.
  const applyRefusable = React.useCallback(
    (op, { mergeKey, noRoom = 'No room there' } = {}) => {
      let refused = false
      const refuse = (message) => {
        refused = true
        setFlash(message)
      }
      apply((doc) => op(doc, { onClash: (c) => refuse(clashMessage(c, nameOf)), onNoRoom: () => refuse(noRoom) }), mergeKey)
      return !refused
    },
    [apply, setFlash, nameOf],
  )
  const onClash = React.useCallback((c) => setFlash(clashMessage(c, nameOf)), [setFlash, nameOf])
  const onBoundary = React.useCallback((before, after, at) => applyRefusable((doc, r) => moveBoundary(doc, before, after, at, r.onClash)), [applyRefusable])
  const onMove = React.useCallback((ids, label) => applyRefusable((doc, r) => moveWords(doc, ids, label, r.onClash)), [applyRefusable])
  const onSplit = React.useCallback((ids) => applyRefusable((doc, r) => splitWords(doc, ids, r.onClash)), [applyRefusable])
  const outsideTrim = React.useCallback(() => setFlash('That word is outside the trimmed Clip'), [setFlash])
  const audition = useAudition({ rootRef, videoRef, playhead, toSource, trim, onOutside: outsideTrim })
  // A new line: label null means a new Speaker. The words are added, so the lane highlights them.
  const onInsertLine = React.useCallback(
    (label, text, from, to) => {
      apply((doc) => insertLine(doc, label === null ? nextLabel(doc) : label, text, from, to))
      seek(from)
    },
    [apply, seek],
  )

  const onToggleWord = React.useCallback((w) => setRange((r) => toggleWord(words, r, w)), [words])
  const onSelectIds = React.useCallback((ids) => setRange(idsRange(words, ids)), [words])
  const onSelectWord = React.useCallback(
    (w) => {
      setRange(wordRange(w))
      seek(w.start)
    },
    [seek],
  )
  // Retime word `id` ('move': t is the new start; 'start' / 'end': t is the new edge). The word
  // becomes the selection. A drop auditions the word's new span; a nudge (mergeKey) does not. A drop
  // that changes nothing still selects and seeks to the word, like a click.
  const retime = React.useCallback(
    (id, mode, t, opts = {}) => {
      const word = words.find((u) => u.id === id)
      const change = planRetime(words, id, mode, t, duration).find((c) => c.id === id)
      if (!change) {
        if (word && opts.audition) onSelectWord(word)
        return
      }
      apply(
        (doc) => (mode === RETIME.MOVE ? moveWord(doc, id, t, duration) : setEdge(doc, id, mode, t, duration)),
        opts.mergeKey,
      )
      setRange(wordRange({ id, start: change.start, end: change.end }))
      if (opts.audition) audition(change.start, change.end)
    },
    [words, duration, apply, audition, onSelectWord],
  )
  const onRetime = React.useCallback((id, mode, t) => retime(id, mode, t, { audition: true }), [retime])

  // Move words `ids` by `dt` seconds, and to the Speaker row `row` (null: each keeps its own; a row past
  // the last is a new Speaker). One undo step; refused drops flash why. A drop (opts.audition) plays the
  // moved span and, for one word, selects and seeks to it like a click; a nudge (opts.mergeKey) neither.
  const moveSelection = React.useCallback(
    (ids, dt, row, opts = {}) => {
      const doc = ed.doc
      const label = row === null || row === undefined ? null : row >= labels.length ? nextLabel(doc) : labels[row]
      const noRoom = `No room there for ${ids.length === 1 ? 'that word' : 'those words'}`
      const applied = applyRefusable((d, r) => moveGroup(d, ids, dt, label, duration, r), { mergeKey: opts.mergeKey, noRoom })
      const next = moveGroup(doc, ids, dt, label, duration)
      if (next === doc) {
        const one = ids.length === 1 && words.find((u) => u.id === ids[0])
        if (applied && one && opts.audition) onSelectWord(one)
        return
      }
      const moved = next.words.filter((u) => ids.includes(u.id))
      setRange(ids.length === 1 ? wordRange(moved[0]) : idsRange(next.words, ids))
      if (label && moved.some((u) => doc.words.find((o) => o.id === u.id).speaker !== label))
        setFlash(`${ids.length} word(s) → ${nameOf(label)}`)
      if (opts.audition) audition(Math.min(...moved.map((u) => u.start)), Math.max(...moved.map((u) => u.end)))
    },
    [ed.doc, labels, words, duration, applyRefusable, audition, onSelectWord, nameOf, setFlash],
  )
  const onMoveWords = React.useCallback((ids, dt, row) => moveSelection(ids, dt, row, { audition: true }), [moveSelection])
  // Delete words (the selection, a line, a menu entry) as one edit; Ctrl+Z restores them.
  const deleteWordsAndFlash = React.useCallback(
    (ids) => {
      apply((doc) => deleteWords(doc, ids))
      setFlash(`${ids.length} word(s) deleted`)
    },
    [apply, setFlash],
  )
  const deleteSelection = React.useCallback(
    (ids) => {
      deleteWordsAndFlash(ids)
      setRange(null)
    },
    [deleteWordsAndFlash],
  )

  // 1-9 / N and the right-click menu share these: move words to a Speaker, or split them into a new one.
  // A refusal (Crosstalk clash) flashes why and changes nothing.
  const moveToSpeaker = React.useCallback(
    (ids, label) => {
      const moving = words.filter((w) => ids.includes(w.id) && w.speaker !== label).length
      if (!moving) return setFlash(`Already ${nameOf(label)}`)
      if (onMove(ids, label)) setFlash(`${moving} word(s) → ${nameOf(label)}`)
    },
    [words, onMove, nameOf, setFlash],
  )
  const splitToNew = React.useCallback(
    (ids) => {
      if (onSplit(ids)) setFlash(`Split ${ids.length} word(s) into a new Speaker`)
    },
    [onSplit, setFlash],
  )

  // The floating text field on the lane. `field` is {kind: 'word', id} (edit that word) or {kind: 'draw',
  // label, start, end, after?} (a word being drawn, or with `after` (a word id) the one "Insert word
  // after" adds: it only enters the doc when the typed text is saved, so one left empty changes nothing
  // and draw / insert + typing are one undo step). openField is the entry point for double-click, Enter
  // and the right-click menu.
  const [field, setField] = React.useState(null)
  const openField = React.useCallback((f) => setField(f), [])
  const onDraw = React.useCallback((label, start, end) => setField({ kind: 'draw', label, start, end }), [])
  const onEditWord = React.useCallback((id) => setField({ kind: 'word', id }), [])
  const onFieldDone = React.useCallback(
    (text, step) => {
      const f = field
      setField(null)
      if (!f) return
      const at = f.kind === 'word' ? (words.find((u) => u.id === f.id) || {}).start : f.start
      // The neighbour is picked before the edit, so words a save inserts are skipped.
      const to = step && at !== undefined ? (step > 0 ? words.find((u) => u.start > at && u.id !== f.id) : [...words].reverse().find((u) => u.start < at && u.id !== f.id)) : null
      if (text !== null) {
        if (f.kind === 'word') apply((doc) => editWord(doc, f.id, text))
        else {
          const id = ed.doc ? nextWordId(ed.doc) : null
          apply((doc) => (f.after ? insertAfter(doc, f.after, text) : drawWord(doc, f.label, f.start, f.end, duration, text)))
          if (id && text.trim()) setRange(wordRange({ id, start: f.start, end: f.end }))
        }
      }
      if (to) {
        setField({ kind: 'word', id: to.id })
        seek(to.start)
      }
    },
    [field, words, apply, ed.doc, duration, seek],
  )

  // The lane's right-click menu: {x, y, target, ids, wordId, label, t, moveAnchor}. Right-clicking an unselected
  // word selects it first; every entry calls what its key or gesture calls.
  const [menu, setMenu] = React.useState(null)
  const closeMenu = React.useCallback(() => setMenu(null), [])
  const onContextMenu = React.useCallback(
    (m) => {
      const word = m.wordId !== undefined ? words.find((u) => u.id === m.wordId) : null
      if (word && !selected.has(word.id)) onSelectWord(word)
      setMenu({ ...m, ids: word ? (selected.has(word.id) ? [...selected] : [word.id]) : [], moveAnchor: null })
    },
    [words, selected, onSelectWord],
  )
  const menuEntries = menu ? contextMenuEntries({ target: menu.target, count: menu.ids.length, labels, nameOf }) : []
  // What a menu entry does once the menu is gone: the closing menu keeps a focus trap until its exit
  // transition ends and would pull focus off a text field opened meanwhile (which then closes at once).
  const afterMenu = React.useRef(null)
  const runAfterMenu = (fn) => {
    afterMenu.current = fn
  }
  const onMenuExited = () => {
    const fn = afterMenu.current
    afterMenu.current = null
    if (fn) fn()
  }
  const runMenu = (id, item) => {
    const m = menu
    if (id !== 'move') closeMenu()
    if (id === 'edit') runAfterMenu(() => openField({ kind: 'word', id: m.ids[0] }))
    else if (id === 'delete') deleteSelection(m.ids)
    else if (id === 'insert') {
      const after = words.find((u) => u.id === m.ids[0])
      runAfterMenu(() => openField({ kind: 'draw', label: after.speaker, ...insertAfterSpan(ed.doc, after.id), after: after.id }))
    }
    else if (id === 'play') {
      const picked = words.filter((u) => m.ids.includes(u.id))
      audition(Math.min(...picked.map((u) => u.start)), Math.max(...picked.map((u) => u.end)))
    } else if (id === 'add') {
      const sp = defaultSpan(words, m.label, m.t, duration)
      if (sp) runAfterMenu(() => openField({ kind: 'draw', label: m.label, ...sp }))
      else setFlash('No room there for a word')
    } else if (id === 'move') {
      closeMenu()
      if (item.speaker === null) splitToNew(m.ids)
      else moveToSpeaker(m.ids, item.speaker)
    }
  }

  // Once: a second Esc (or click) while the last edit is being stored must not run onClose again.
  const close = React.useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    ed.flushAndSettle().then(
      (st) => {
        if (!st || st.status !== 'outdated') return onClose()
        // The last edit was refused: stay open, so that the notice is seen.
        closingRef.current = false
        setClosing(false)
      },
      onClose,
    )
  }, [ed, onClose])

  const reviewed = Boolean(ed.review && ed.review.state === REVIEW_STATE.REVIEWED)
  const toggleReviewed = React.useCallback(() => ed.setReviewed(!reviewed), [ed, reviewed])
  const doRevert = () => {
    setConfirmRevert(false)
    setRange(null)
    ed.revert()
  }

  useEditorKeys(rootRef, {
    openField,
    setFlash,
    moveToSpeaker,
    splitToNew,
    ed,
    words,
    range,
    setRange,
    selected,
    labels,
    nameOf,
    reviewed,
    closing,
    close,
    seek,
    toSource,
    playhead,
    videoRef,
    laneRef,
    retime,
    moveSelection,
    deleteSelection,
    toggleCheatSheet,
  })

  const summary = reviewSummary(ed.review)
  const alsoHere = reviewingText(others)
  const alsoHereChip = (display) =>
    alsoHere && (
      <Tooltip title={`${alsoHere} this clip too`}>
        <Chip size="small" label={alsoHere} data-testid="editor-reviewing" sx={{ display, minWidth: 0, alignSelf: { xs: 'flex-start', md: 'center' }, bgcolor: REVIEWING_COLOUR, color: '#0B132B' }} />
      </Tooltip>
    )
  const saveChip = ed.save.status === 'error' ? null : SAVE_LABEL[ed.save.status]

  return (
    <Box ref={rootRef} sx={{ height: '100%', display: 'grid', gridTemplateRows: 'auto auto minmax(0, 1fr) auto auto', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1, p: 1.5, boxSizing: 'border-box', color: '#fff' }} data-testid="transcript-editor">
      {/* One row; on a phone three: title and close, then the chips, then the actions. */}
      <Box sx={{ display: 'flex', flexWrap: { xs: 'wrap', md: 'nowrap' }, alignItems: 'center', gap: 1, minWidth: 0 }}>
        <Typography sx={{ flex: { xs: '1 1 0', md: '0 1 auto' }, minWidth: 0, fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</Typography>
        <Box sx={{ order: { xs: 2, md: 0 }, flexBasis: { xs: '100%', md: 'auto' }, display: 'flex', flexWrap: { xs: 'wrap', md: 'nowrap' }, alignItems: 'center', gap: 1 }}>
        <Chip size="small" variant="outlined" label={ed.save.correctionId ? 'Corrected' : 'Automatic'} />
        {saveChip && <Chip size="small" label={saveChip} color={ed.save.status === 'saved' ? 'success' : 'default'} data-testid="editor-save-state" />}
        {summary && summary.label && (
          <Tooltip title={[summary.detail, summary.saved].filter(Boolean).join(' · ')}>
            <Chip size="small" variant="outlined" color={summary.color} label={summary.label} data-testid="editor-review-state" />
          </Tooltip>
        )}
        {alsoHereChip({ xs: 'none', md: 'inline-flex' })}
        </Box>
        <Box sx={{ flex: 1, display: { xs: 'none', md: 'block' } }} />
        <Box sx={{ order: { xs: 3, md: 0 }, flexBasis: { xs: '100%', md: 'auto' }, display: 'flex', flexWrap: { xs: 'wrap', md: 'nowrap' }, justifyContent: 'flex-end', alignItems: 'center', gap: 1 }}>
        {flash && <Chip size="small" label={flash} color="info" variant="outlined" />}
        {ed.doc && (
          <>
            {ed.save.correctionId && (
              <Tooltip title="Delete the correction and start over from the automatic transcript">
                <span>
                  <Button size="small" color="inherit" startIcon={<RestoreIcon />} disabled={ed.reviewBusy || closing} onClick={() => setConfirmRevert(true)} data-testid="editor-revert">
                    Revert to automatic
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
        </Box>
        <Tooltip title="Close (Esc)">
          <Box component="span" sx={{ order: { xs: 1, md: 0 }, flex: 'none' }}>
            <IconButton onClick={close} disabled={closing} aria-label="Close the editor" sx={{ color: '#fff' }}>
              <CloseIcon />
            </IconButton>
          </Box>
        </Tooltip>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {alsoHereChip({ xs: 'inline-flex', md: 'none' }) /* no room for it above on a phone */}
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
                <Tooltip title="Redo (Ctrl+Shift+Z)">
                  <span>
                    <IconButton size="small" disabled={!ed.canRedo} onClick={ed.redo} aria-label="Redo" sx={{ color: '#fff' }}>
                      <RedoIcon fontSize="small" />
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
                onSelectIds={onSelectIds}
                onSeek={seek}
                onEdit={onEdit}
                onMove={onMove}
                onSplit={onSplit}
                onInsertLine={onInsertLine}
                onDeleteLine={deleteWordsAndFlash}
                onPlay={audition}
                clipStart={trim ? trim.start : 0}
                clipEnd={trim && trim.end != null ? trim.end : duration}
                playhead={playhead}
                toSource={toSource}
              />
              <TranscriptEditorSpeakers doc={ed.doc} labels={labels} persons={ed.persons} suggestions={ed.suggestions} isAddedInEditor={ed.isAddedInEditor} nameOf={nameOf} apply={apply} onClash={onClash} />
            </Box>
          </Box>
          <Box
            onPointerDown={startSplit}
            title="Drag to resize the lane"
            data-testid="editor-lane-splitter"
            sx={{ height: 10, my: -0.5, cursor: 'row-resize', touchAction: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', '&:hover > div': { bgcolor: '#FFFFFF66' } }}
          >
            <Box sx={{ width: 48, height: 4, borderRadius: 2, bgcolor: '#FFFFFF33' }} />
          </Box>
          <Box sx={{ border: '1px solid #FFFFFF14', borderRadius: 2, bgcolor: '#0B132B66', p: 1, height: laneH, boxSizing: 'border-box', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 0.5 }}>
              <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#FFFFFFB3', whiteSpace: 'nowrap' }}>SPEAKERS LANE</Typography>
              <Typography sx={{ fontSize: 12, color: '#FFFFFF80', whiteSpace: 'nowrap' }}>{selected.size ? `${selected.size} word(s) selected` : 'Nothing selected'}</Typography>
              {selected.size > 0 && (
                <Button size="small" color="inherit" endIcon={<ArrowDropDownIcon />} onClick={(e) => setMoveAnchor(e.currentTarget)} data-testid="editor-move-to-speaker" sx={{ py: 0, fontSize: 12, whiteSpace: 'nowrap', flex: 'none' }}>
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
              <Tooltip title="Keys and gestures (?)">
                <IconButton ref={cheatButtonRef} size="small" onClick={toggleCheatSheet} aria-label="Show the cheat sheet" data-testid="editor-cheat-sheet-button" sx={{ color: '#FFFFFFB3', p: 0.25 }}>
                  <HelpOutlineIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <CheatSheet anchorEl={cheatAnchor} onClose={() => setCheatAnchor(null)} />
            </Box>
            <Box sx={{ flex: 1, minHeight: 0 }}>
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
              onToggleWord={onToggleWord}
              onSelectIds={onSelectIds}
              onRetime={onRetime}
              onMoveWords={onMoveWords}
              onDraw={onDraw}
              onEditWord={onEditWord}
              onContextMenu={onContextMenu}
              field={field}
              onFieldDone={onFieldDone}
              playhead={playhead}
              toSource={toSource}
              duration={duration}
              laughter={laughter}
              waveform={waveform}
              trim={trim}
            />
            </Box>
          </Box>
        </>
      )}
      <Menu
        open={Boolean(menu)}
        onClose={closeMenu}
        disableRestoreFocus
        slotProps={{ list: { dense: true, 'data-testid': 'editor-context-menu' } }}
        TransitionProps={{ onExited: onMenuExited }}
        anchorReference="anchorPosition"
        anchorPosition={menu ? { top: menu.y, left: menu.x } : undefined}
        onContextMenu={(e) => e.preventDefault()}
      >
        {menuEntries.map((en) => (
          <MenuItem
            key={en.id}
            data-testid={`editor-menu-${en.id}`}
            onClick={(e) => (en.submenu ? setMenu((m) => ({ ...m, moveAnchor: e.currentTarget })) : runMenu(en.id))}
            sx={{ gap: 3, justifyContent: 'space-between', minWidth: 200 }}
          >
            <span>{en.label}{en.submenu ? ' ▸' : ''}</span>
            {en.key && <Box component="kbd" sx={{ fontFamily: 'monospace', fontSize: 11, px: 0.5, border: '1px solid #00000033', borderRadius: 0.5 }}>{en.key}</Box>}
          </MenuItem>
        ))}
      </Menu>
      <Menu
        open={Boolean(menu && menu.moveAnchor)}
        anchorEl={menu ? menu.moveAnchor : null}
        onClose={closeMenu}
        disableRestoreFocus
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ list: { dense: true, 'data-testid': 'editor-move-menu' } }}
      >
        {(menuEntries.find((en) => en.submenu) || { submenu: [] }).submenu.map((it) => (
          <MenuItem key={it.id} data-testid={`editor-menu-move-${it.id}`} onClick={() => runMenu('move', it)} sx={{ gap: 3, justifyContent: 'space-between', minWidth: 160 }}>
            <span>{it.label}</span>
            {it.key && <Box component="kbd" sx={{ fontFamily: 'monospace', fontSize: 11, px: 0.5, border: '1px solid #00000033', borderRadius: 0.5 }}>{it.key}</Box>}
          </MenuItem>
        ))}
      </Menu>
      <Dialog open={confirmRevert} onClose={() => setConfirmRevert(false)} data-testid="editor-revert-confirm">
        <DialogTitle>Revert to the automatic transcript?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This deletes the correction, including every edit and Speaker assignment in it, and reopens the clip for review. The automatic transcript is loaded again.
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
// While open it reports the Clip as being reviewed; when someone else is reviewing it, it asks first.
const TranscriptEditor = ({ videoId, open, onClose }) => {
  const [details, setDetails] = React.useState(null)
  const [error, setError] = React.useState(null)
  const reviewing = useReviewing(videoId, open)
  const ready = details && reviewing.status === 'open'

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
      {!error && !ready && (
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
          <CircularProgress />
        </Box>
      )}
      {ready && <EditorBody videoId={videoId} details={details} others={reviewing.others} onClose={onClose} />}
      <Dialog open={open && !error && reviewing.status === 'taken'} onClose={onClose} data-testid="editor-taken">
        <DialogTitle>{reviewingText(reviewing.others)} this clip</DialogTitle>
        <DialogContent>
          <DialogContentText>If you change the transcript at the same time, an edit may be lost.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="contained" onClick={reviewing.openAnyway} data-testid="editor-open-anyway">
            Open anyway
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  )
}

export default TranscriptEditor
