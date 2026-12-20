import React from 'react'

// The word text field, in the Transcript panel and floating over a block on the lane: one component,
// one set of rules. Enter commits; leaving the field (a click elsewhere) commits too when the text
// changed, so typed text is never dropped silently. Esc cancels. Tab / Shift+Tab commit the same way
// and ask to edit the next / previous word. onDone(text | null, step) runs once; step is 1, -1 or 0.
// `word.text` is the text the field edits (changed is measured against it); `initial` is what the
// field starts with (default: the same); `style` adds to the field's own style.
const WordField = ({ word, initial, onDone, style, label = 'Edit word' }) => {
  const done = React.useRef(false)
  const start = initial ?? word.text
  const finish = (text, step = 0) => {
    if (done.current) return
    done.current = true
    onDone(text, step)
  }
  const changed = (el) => (el.value !== word.text ? el.value : null)
  return (
    <input
      autoFocus
      defaultValue={start}
      aria-label={label}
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
        padding: '0 3px', width: `${Math.max(4, start.length + 2)}ch`, marginRight: 4,
        ...style,
      }}
    />
  )
}

export default WordField
