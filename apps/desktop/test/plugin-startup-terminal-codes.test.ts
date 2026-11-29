import { expect, it } from 'vitest'
import { pluginStartupStderr } from '../src/main/plugins/startup-failure'

/**
 * The one line Settings shows for a plugin that failed to start is its error, not a terminal
 * control code printed before it.
 */
it.each([
  ['a cursor-hide code', '\u001b[?25l\nError: fictional start failure'],
  ['a window-title code', '\u001b]0;fictional-title\u0007\nError: fictional start failure'],
  ['a bell', '\u0007\nError: fictional start failure'],
])('shows the error line after %s', (_name, stderr) => {
  expect(pluginStartupStderr(stderr)).toBe('Error: fictional start failure')
})
