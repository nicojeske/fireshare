import { describe, expect, it } from 'vitest'
import { dialogOpen, isInteractive, isTyping, overlayOpen } from './keyGuards'

const el = (tagName, closestMatch = false, extra = {}) => ({ tagName, closest: () => (closestMatch ? {} : null), ...extra })

describe('isTyping', () => {
  it('is true for text fields and editable content only', () => {
    expect(isTyping(el('INPUT'))).toBe(true)
    expect(isTyping(el('TEXTAREA'))).toBe(true)
    expect(isTyping(el('DIV', false, { isContentEditable: true }))).toBe(true)
    expect(isTyping(el('BUTTON'))).toBe(false)
    expect(isTyping(null)).toBe(false)
  })
})

describe('isTyping in an element that owns its keys', () => {
  const inside = (owner) => ({ tagName: 'DIV', closest: (sel) => (sel === owner ? {} : null) })
  it('is true inside the "+ line" row (its Speaker step takes 1-9 / N and letters)', () => {
    expect(isTyping(inside('[data-owns-keys]'))).toBe(true)
    expect(isTyping(inside('button'))).toBe(false)
  })
})

describe('isInteractive', () => {
  it('covers fields and anything inside a button, link or chip', () => {
    expect(isInteractive(el('INPUT'))).toBe(true)
    expect(isInteractive(el('SPAN', true))).toBe(true)
    expect(isInteractive(el('DIV', false))).toBe(false)
    expect(isInteractive(null)).toBe(false)
  })
})

describe('overlayOpen', () => {
  const doc = (...modals) => ({ querySelectorAll: () => modals })
  const own = {}
  it('is false with only the editor modal open', () => {
    expect(overlayOpen(el('DIV'), own, doc(own))).toBe(false)
  })
  it('is true while another modal (a dialog, a Select popover) is open', () => {
    expect(overlayOpen(el('DIV'), own, doc(own, {}))).toBe(true)
  })
  it('ignores a modal under the editor (the video pop-up it was opened from)', () => {
    const popup = {}
    expect(overlayOpen(el('DIV'), own, doc(popup, own))).toBe(false)
    expect(overlayOpen(el('DIV'), own, doc(popup, own, {}))).toBe(true)
  })
  it('is true for a target inside a listbox or menu', () => {
    expect(overlayOpen(el('LI', true), own, doc(own))).toBe(true)
  })
})

describe('dialogOpen', () => {
  const doc = (found) => ({ querySelector: (sel) => (sel.startsWith('.MuiDialog-root') ? found : null) })
  it('is true while a dialog is on screen', () => {
    expect(dialogOpen(doc({}))).toBe(true)
    expect(dialogOpen(doc(null))).toBe(false)
  })
})
