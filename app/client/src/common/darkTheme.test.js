import React from 'react'
import { renderToString } from 'react-dom/server'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import Select from '@mui/material/Select'
import MenuItem from '@mui/material/MenuItem'
import { describe, it, expect } from 'vitest'
import darkTheme from './darkTheme'
import lightTheme from './theme'

describe.each([['dark', darkTheme], ['light', lightTheme]])('%s theme Select', (_n, t) => {
  it('renders without crashing', () => {
    const html = renderToString(
      <ThemeProvider theme={createTheme(t)}>
        <Select value="a">
          <MenuItem value="a">A</MenuItem>
        </Select>
      </ThemeProvider>
    )
    expect(html).toContain('MuiSelect')
  })
})
