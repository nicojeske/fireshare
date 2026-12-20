import { describe, expect, it } from 'vitest'
import { CHEAT_SHEET } from './cheatSheetEntries'

describe('CHEAT_SHEET', () => {
  it('lists every entry as keys or a gesture plus what it does', () => {
    expect(CHEAT_SHEET.length).toBeGreaterThan(0)
    for (const section of CHEAT_SHEET) {
      expect(section.title).toBeTruthy()
      for (const [how, what] of section.entries) {
        expect(how).toBeTruthy()
        expect(what).toBeTruthy()
      }
    }
  })
  it('documents the selection gestures and the key that opens it', () => {
    const hows = CHEAT_SHEET.flatMap((s) => s.entries.map(([how]) => how))
    expect(hows).toContain('Shift+drag')
    expect(hows).toContain('Shift+click')
    expect(hows).toContain('?')
  })
  it('documents the free drag and Delete', () => {
    const hows = CHEAT_SHEET.flatMap((s) => s.entries.map(([how]) => how))
    expect(hows).toContain('Drag a word')
    expect(hows).toContain('Delete / Backspace')
  })
})
