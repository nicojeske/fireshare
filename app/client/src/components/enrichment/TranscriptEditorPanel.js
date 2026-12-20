import React from 'react'
import { Box, Button, Typography } from '@mui/material'
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown'
import { currentWordIds, overlapIndexes } from './correctionModel'
import { speakerColour } from './speakerStyle'
import SpeakerPicker, { commonSpeaker } from './SpeakerPicker'

const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`

// Enter commits; leaving the field (a click elsewhere) commits too when the text changed, so typed
// text is never dropped silently. Esc cancels. Tab / Shift+Tab commit the same way and ask to edit
// the next / previous word. onDone(text | null, step) runs once; step is 1, -1 or 0.
const WordInput = ({ word, onDone }) => {
  const done = React.useRef(false)
  const finish = (text, step = 0) => {
    if (done.current) return
    done.current = true
    onDone(text, step)
  }
  const changed = (el) => (el.value !== word.text ? el.value : null)
  return (
    <input
      autoFocus
      defaultValue={word.text}
      aria-label="Edit word"
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(changed(e.currentTarget))}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        else if (e.key === 'Escape') finish(null)
        else if (e.key === 'Tab') {
          e.preventDefault()
          finish(changed(e.currentTarget), e.shiftKey ? -1 : 1)
        }
      }}
      style={{
        font: 'inherit', fontSize: 14, color: '#fff', background: '#3399FF33', border: '1px solid #3399FF', borderRadius: 3,
        padding: '0 3px', width: `${Math.max(4, word.text.length + 2)}ch`, marginRight: 4,
      }}
    />
  )
}

// Transcript panel: the turns as editable words. The only part of the editor that follows
// playback; scrolling it by hand pauses that until "Follow playback".
// onEdit(wordId, text): Enter in a word's field (empty deletes, extra words are inserted after).
// Tab / Shift+Tab save it and open the next / previous word of the Transcript (words a split
// inserts are skipped: they were just typed), seeking to it.
// The Speaker picker (onMove(ids, label) / onSplit(ids)) opens for a whole turn from its Speaker
// name (which also selects the turn and seeks), or for part of one: drag across words, or
// Shift+click a word to select from the word last clicked to edit (just that word if none). Those
// select the words (onSelectRange({a, b})) and seek to the first.
const TranscriptEditorPanel = ({ words, turns, labels, nameOf, selected, onSelectTurn, onSelectRange, onSeek, onEdit, onMove, onSplit, playhead, toSource }) => {
  // Every word spoken at the playhead (Crosstalk has several). The store snapshot is a string so an
  // unchanged set does not re-render; the panel follows the earliest.
  const currentKey = React.useSyncExternalStore(playhead.subscribe, () => currentWordIds(words, toSource(playhead.get())).join('\n'))
  const currentIds = React.useMemo(() => new Set(currentKey ? currentKey.split('\n') : []), [currentKey])
  const currentId = currentKey ? currentKey.split('\n')[0] : null
  const overIdx = React.useMemo(() => overlapIndexes(turns), [turns])
  const boxRef = React.useRef(null)
  const [follow, setFollow] = React.useState(true)
  const [editing, setEditing] = React.useState(null)
  const [picking, setPicking] = React.useState(null) // {anchor, ids, current}: the words whose Speaker is being changed
  const indexOf = React.useMemo(() => new Map(words.map((w, i) => [w.id, i])), [words])
  const dragRef = React.useRef(null) // {from, to, moved}: word indexes of a drag across words
  const anchorRef = React.useRef(null) // the word index a Shift+click selects from
  const swallowClick = React.useRef(false) // a drag or Shift+click ended on a word: that click must not edit it

  const span = (i, j) => words.slice(Math.min(i, j), Math.max(i, j) + 1)
  const rangeOf = (ws) => ({ a: ws[0].start, b: ws[ws.length - 1].end })
  const pickWords = (i, j, el) => {
    const ws = span(i, j)
    anchorRef.current = null // the next Shift+click starts a new selection
    onSelectRange(rangeOf(ws))
    onSeek(ws[0].start)
    setPicking({ anchor: el, ids: ws.map((w) => w.id), current: commonSpeaker(ws) })
  }
  const onWordDown = (e, i) => {
    if (e.button !== 0) return
    if (e.shiftKey) {
      e.preventDefault()
      swallowClick.current = true
      pickWords(anchorRef.current ?? i, i, e.currentTarget)
      return
    }
    swallowClick.current = false
    anchorRef.current = i
    dragRef.current = { from: i, to: i, moved: false }
    const up = () => {
      window.removeEventListener('pointerup', up)
      const d = dragRef.current
      dragRef.current = null
      if (!d || !d.moved) return
      swallowClick.current = true
      const el = boxRef.current && boxRef.current.querySelector(`[data-wid="${words[d.to].id}"]`)
      pickWords(d.from, d.to, el)
    }
    window.addEventListener('pointerup', up)
  }
  const onWordEnter = (i) => {
    const d = dragRef.current
    if (!d || i === d.to) return
    d.to = i
    d.moved = true
    onSelectRange(rangeOf(span(d.from, i)))
  }

  const scrollTo = (id) => {
    const box = boxRef.current
    const el = id && box && box.querySelector(`[data-wid="${id}"]`)
    if (!el) return
    const top = el.offsetTop // the box is position: relative, so it is the offsetParent
    if (top < box.scrollTop + 8 || top > box.scrollTop + box.clientHeight - 40) box.scrollTop = Math.max(0, top - box.clientHeight / 3)
  }
  React.useEffect(() => {
    if (follow) scrollTo(currentId)
  }, [currentId, follow])
  const stop = () => setFollow(false)

  if (!words.length)
    return <Typography sx={{ color: '#FFFFFF80', fontSize: 13, flex: 1 }}>No words in this Transcript.</Typography>

  return (
    <Box sx={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Box
        ref={boxRef}
        data-testid="editor-transcript"
        onWheel={stop}
        onTouchMove={stop}
        onPointerDown={(e) => e.target === e.currentTarget && stop()}
        sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 1, position: 'relative' }}
      >
        {turns.map((tu, k) => (
          <Box
            key={k}
            data-testid="editor-turn"
            data-over={overIdx[k] >= 0 || undefined}
            sx={{ pb: 1.25, borderLeft: `3px solid ${speakerColour(tu.speaker)}`, pl: 1, mb: 0.5, ml: overIdx[k] >= 0 ? 3 : 0 }}
          >
            <Typography
              component="button"
              type="button"
              onClick={(e) => {
                onSelectTurn(tu)
                setPicking({ anchor: e.currentTarget, ids: tu.words.map((w) => w.id), current: tu.speaker })
              }}
              title="Select this turn, seek, and change its Speaker"
              data-testid="editor-turn-speaker"
              sx={{ all: 'unset', fontFamily: 'inherit', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#FFFFFFB3', display: 'inline-flex', alignItems: 'center', '&:hover': { textDecoration: 'underline' } }}
            >
              {nameOf(tu.speaker)}
              {overIdx[k] >= 0 && <span style={{ fontWeight: 400, color: '#FFFFFF80', marginLeft: 4 }}>· over {nameOf(turns[overIdx[k]].speaker)}</span>}
              <ArrowDropDownIcon sx={{ fontSize: 16, color: '#FFFFFF80' }} />
              <span style={{ fontWeight: 400, color: '#FFFFFF66', fontFamily: 'monospace', marginLeft: 2 }}>{fmt(tu.start)}</span>
            </Typography>
            <Typography component="div" sx={{ fontSize: 14, lineHeight: '24px', color: '#fff', userSelect: 'none' }}>
              {tu.words.map((w) =>
                editing === w.id ? (
                  <WordInput
                    key={w.id}
                    word={w}
                    onDone={(text, step) => {
                      const to = step ? words[indexOf.get(w.id) + step] : null
                      setEditing(to ? to.id : null)
                      if (text !== null) onEdit(w.id, text)
                      if (to) onSeek(to.start)
                    }}
                  />
                ) : (
                  <React.Fragment key={w.id}>
                    <span
                      data-wid={w.id}
                      data-unsure={w.unsure || undefined}
                      onPointerDown={(e) => onWordDown(e, indexOf.get(w.id))}
                      onPointerEnter={() => onWordEnter(indexOf.get(w.id))}
                      onClick={() => {
                        if (swallowClick.current) {
                          swallowClick.current = false
                          return
                        }
                        setEditing(w.id)
                        onSeek(w.start)
                      }}
                      title={w.unsure ? 'Scribe was unsure about this word' : w.touched ? 'Corrected' : undefined}
                      style={{
                        cursor: 'text', borderRadius: 3, padding: '0 1px',
                        background: currentIds.has(w.id) ? '#3399FF66' : selected.has(w.id) ? '#3399FF26' : 'transparent',
                        ...(w.unsure && { color: '#FFD54F', textDecoration: 'underline dotted', textUnderlineOffset: 3 }),
                        ...(w.touched && { boxShadow: 'inset 0 -2px 0 #FFB74D' }),
                      }}
                    >
                      {w.text}
                    </span>{' '}
                  </React.Fragment>
                ),
              )}
            </Typography>
          </Box>
        ))}
        <Typography sx={{ fontSize: 11, color: '#FFFFFF66' }}>Laughter is shown on the lane but is not editable.</Typography>
      </Box>
      <SpeakerPicker
        anchorEl={picking && picking.anchor}
        onClose={() => setPicking(null)}
        labels={labels}
        nameOf={nameOf}
        current={picking && picking.current}
        onPick={(label) => onMove(picking.ids, label)}
        onNew={() => onSplit(picking.ids)}
      />
      {!follow && (
        <Button
          size="small"
          variant="contained"
          data-testid="editor-follow"
          onClick={() => {
            setFollow(true)
            scrollTo(currentId)
          }}
          sx={{ position: 'absolute', right: 16, bottom: 8 }}
        >
          Follow playback
        </Button>
      )}
    </Box>
  )
}

export default TranscriptEditorPanel
