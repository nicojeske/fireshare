import React from 'react'
import { Box, Button, Typography } from '@mui/material'
import { currentWordId } from './correctionModel'
import { speakerColour } from './speakerStyle'

const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`

// Enter commits; leaving the field (a click elsewhere) commits too when the text changed, so typed
// text is never dropped silently. Esc cancels. onDone(text | null) runs once.
const WordInput = ({ word, onDone }) => {
  const done = React.useRef(false)
  const finish = (text) => {
    if (done.current) return
    done.current = true
    onDone(text)
  }
  return (
    <input
      autoFocus
      defaultValue={word.text}
      aria-label="Edit word"
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(e.currentTarget.value !== word.text ? e.currentTarget.value : null)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        else if (e.key === 'Escape') finish(null)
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
const TranscriptEditorPanel = ({ words, turns, nameOf, selected, onSelectTurn, onSeek, onEdit, playhead, toSource }) => {
  const currentId = React.useSyncExternalStore(playhead.subscribe, () => currentWordId(words, toSource(playhead.get())))
  const boxRef = React.useRef(null)
  const [follow, setFollow] = React.useState(true)
  const [editing, setEditing] = React.useState(null)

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
      <Typography sx={{ fontSize: 11, color: '#FFFFFF73', mb: 0.5 }}>
        Click a word to edit it. Enter (or clicking away) saves, an empty word is deleted, extra words are inserted after it. Esc cancels.
      </Typography>
      <Box
        ref={boxRef}
        data-testid="editor-transcript"
        onWheel={stop}
        onTouchMove={stop}
        onPointerDown={(e) => e.target === e.currentTarget && stop()}
        sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 1, position: 'relative' }}
      >
        {turns.map((tu, k) => (
          <Box key={k} sx={{ pb: 1.25, borderLeft: `3px solid ${speakerColour(tu.speaker)}`, pl: 1, mb: 0.5 }}>
            <Typography
              component="button"
              type="button"
              onClick={() => onSelectTurn(tu)}
              title="Select this turn and seek"
              sx={{ all: 'unset', fontFamily: 'inherit', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#FFFFFFB3', '&:hover': { textDecoration: 'underline' } }}
            >
              {nameOf(tu.speaker)} <span style={{ fontWeight: 400, color: '#FFFFFF66', fontFamily: 'monospace' }}>{fmt(tu.start)}</span>
            </Typography>
            <Typography component="div" sx={{ fontSize: 14, lineHeight: '24px', color: '#fff' }}>
              {tu.words.map((w) =>
                editing === w.id ? (
                  <WordInput
                    key={w.id}
                    word={w}
                    onDone={(text) => {
                      setEditing(null)
                      if (text !== null) onEdit(w.id, text)
                    }}
                  />
                ) : (
                  <React.Fragment key={w.id}>
                    <span
                      data-wid={w.id}
                      data-unsure={w.unsure || undefined}
                      onClick={() => {
                        setEditing(w.id)
                        onSeek(w.start)
                      }}
                      title={w.unsure ? 'Scribe was unsure about this word' : w.touched ? 'Corrected' : undefined}
                      style={{
                        cursor: 'text', borderRadius: 3, padding: '0 1px',
                        background: w.id === currentId ? '#3399FF66' : selected.has(w.id) ? '#3399FF26' : 'transparent',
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
