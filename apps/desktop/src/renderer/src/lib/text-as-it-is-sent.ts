/**
 * What a person approves, drawn so that nothing in it goes unseen: a second line stays a second
 * line, and a sign that draws nothing, or turns the text around it, stands there by its number. Only
 * the two joiners (U+200C and U+200D) stay as they are: emoji and some scripts are written with them.
 */

const UNSEEN =
  // eslint-disable-next-line no-control-regex -- the signs nobody sees are the subject
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu

const byItsNumber = (sign: string): string =>
  `⟨U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`

/** `text` with every unseen sign named; the line break of Windows is a line break. */
export function nothingUnseen(text: string): string {
  return text.replaceAll('\r\n', '\n').replace(UNSEEN, byItsNumber)
}

function isACall(text: string): boolean {
  if (!text.startsWith('{')) return false
  try {
    return JSON.stringify(JSON.parse(text)) === text
  } catch {
    return false
  }
}

/**
 * The same for a call as it is sent, after the name of its `tool` where it stands before it: a line
 * break written as `\n` also breaks the line there. Not for a command, whose `\n` breaks nothing.
 */
export function asItIsSent(text: string, tool = ''): string {
  const name = tool !== '' && text.startsWith(`${tool} `) ? `${tool} ` : ''
  const call = text.slice(name.length)
  if (!isACall(call)) return nothingUnseen(text)
  const lines = call.replace(/\\(.)/g, (written, sign: string) =>
    sign === 'n' ? `${written}\n` : written,
  )
  return nothingUnseen(name + lines)
}
