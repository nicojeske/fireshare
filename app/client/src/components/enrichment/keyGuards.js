// Which keystrokes are not a page's or editor's to handle. Each takes the element so it can be
// tested with a stand-in; `document` is only touched where noted.

const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT']
const INTERACTIVE = 'button, a[href], summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"], [role="combobox"]'
const POPUP = '[role="listbox"], [role="menu"], [role="option"], [role="menuitem"]'

// A text field has focus (default: the focused element), so its keys are its own.
export const isTyping = (el = document.activeElement) => Boolean(el && (TYPING_TAGS.includes(el.tagName) || el.isContentEditable))

// The element is, or sits in, something a key activates (a button, a link, a chip, a picker).
export const isInteractive = (el) => Boolean(el && (isTyping(el) || (el.closest && el.closest(INTERACTIVE))))

// Another MUI Modal than `ownModal` is open (a dialog, a Select's or Menu's popover; a closed
// one kept mounted, like the navigation drawer, does not count), or the
// element is inside an open listbox/menu: those take the keys.
export const overlayOpen = (el, ownModal, doc = document) =>
  Boolean((el && el.closest && el.closest(POPUP)) || [...doc.querySelectorAll('.MuiModal-root:not(.MuiModal-hidden)')].some((m) => m !== ownModal))
