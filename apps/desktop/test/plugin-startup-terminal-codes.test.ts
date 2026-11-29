import { expect, it } from 'vitest'
import { pluginStartupOutput, pluginStartupStderr } from '../src/main/plugins/startup-failure'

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
it.each([
  ['a plain error line', 'Error: fictional start failure'],
  ['colour codes in it', '\u001b[31mError:\u001b[0m fictional \u001b[1;33mstart failure\u001b[0m'],
  ['a line left empty once its codes go', '\u001b[2K\u001b[1G\r\nError: fictional start failure'],
  ['an unterminated window title', '\u001b]0;fictional-title\nError: fictional start failure'],
])("shows the plugin's own words with %s", (_name, stderr) => {
  expect(pluginStartupStderr(stderr)).toBe('Error: fictional start failure')
})
it('keeps every line of the saved output, without the codes', () => {
  expect(
    pluginStartupOutput(
      '\u001b]0;fictional-title\u0007\u001b[31mError: first\u001b[0m\nsecond line\u0007',
    ),
  ).toBe('Error: first\nsecond line')
})
