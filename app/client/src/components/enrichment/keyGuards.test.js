import { describe, expect, it } from 'vitest'
import { isInteractive, isTyping, overlayOpen } from './keyGuards'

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
  it('is true for a target inside a listbox or menu', () => {
    expect(overlayOpen(el('LI', true), own, doc(own))).toBe(true)
  })
})
