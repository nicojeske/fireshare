// Which keystrokes are not a page's or editor's to handle. Each takes the element so it can be
// tested with a stand-in; `document` is only touched where noted.

const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT']
const INTERACTIVE = 'button, a[href], summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"], [role="combobox"]'
const POPUP = '[role="listbox"], [role="menu"], [role="option"], [role="menuitem"]'

const OWNS_KEYS = '[data-owns-keys]' // a widget that reads letters and digits itself (the "+ line" Speaker step)

// A text field has focus (default: the focused element), or an element that owns its keys, so its keys are its own.
export const isTyping = (el = document.activeElement) =>
  Boolean(el && (TYPING_TAGS.includes(el.tagName) || el.isContentEditable || (el.closest && el.closest(OWNS_KEYS))))

// The element is, or sits in, something a key activates (a button, a link, a chip, a picker).
export const isInteractive = (el) => Boolean(el && (isTyping(el) || (el.closest && el.closest(INTERACTIVE))))

// Another MUI Modal is open above `ownModal` (a dialog, a Select's or Menu's popover; a closed
// one kept mounted, like the navigation drawer, does not count), or the element is inside an
// open listbox/menu: those take the keys. Modals are in the document in the order they opened,
// so one under `ownModal` (the video pop-up the editor was opened from) is not in the way.
export const overlayOpen = (el, ownModal, doc = document) => {
  if (el && el.closest && el.closest(POPUP)) return true
  const modals = [...doc.querySelectorAll('.MuiModal-root:not(.MuiModal-hidden)')]
  return modals.slice(modals.indexOf(ownModal) + 1).length > 0
}

// A dialog is on screen (the transcript editor is one).
export const dialogOpen = (doc = document) => Boolean(doc.querySelector('.MuiDialog-root:not(.MuiModal-hidden)'))
