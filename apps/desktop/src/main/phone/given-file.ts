import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Response } from 'express'
import { PHONE_PAGE_POLICY } from '../../shared/agent-page-policy'
import { CSP_HEADER } from '../../shared/content-security-policy'
import { notFoundSays } from '../../shared/person-documents'
import { OPEN_ON_YOUR_COMPUTER, shownOnThePhoneAs, type PhoneFile } from '../../shared/phone-files'
import { SshFailed } from '../remote-server/ssh'
import { MOST_BYTES_A_WINDOW_DRAWS } from '../resources/resources'
import type { RuntimeHost } from '../runtime/runtime-host'

const GONE = notFoundSays()

/** A file on this computer; `release` lets go of one brought from a server for this reading only. */
export interface GivenFile {
  readonly path: string
  release?(): void
}

/**
 * Where a file the phone asks for is, or the words to say where there is none to send. A paired
 * phone is the person, who reaches every file through an agent anyway: what a page offers is up to
 * the page, and is not checked again here. Asking changes nothing, since a page an agent made can
 * name an address too: a server's file is brought to be read, and no copy of it is kept. One the
 * phone can't show is not brought at all.
 */
export function givenFiles(
  host: Pick<RuntimeHost, 'resolveMessagePaths' | 'readResourceForAPerson'> & {
    readonly locationAccess: Pick<RuntimeHost['locationAccess'], 'filesThere'>
  },
) {
  return async (file: PhoneFile): Promise<GivenFile | string> => {
    if ('kept' in file) {
      const reading = host.readResourceForAPerson(file.kept)
      return reading.ok ? reading : GONE
    }
    const { conversation: sessionId, path } = file
    try {
      const [found] = await host.resolveMessagePaths({ sessionId, texts: [path] })
      if (!found?.found || found.kind !== 'file') return GONE
      if (!found.onServer) return { path: found.absolute }
      const there = host.locationAccess.filesThere(sessionId)
      if (there === null) return GONE
      if (
        shownOnThePhoneAs(found.name) === null ||
        (await there.bytes(found.absolute)) > MOST_BYTES_A_WINDOW_DRAWS
      )
        return OPEN_ON_YOUR_COMPUTER
      return await there.bring(found.absolute)
    } catch (error) {
      // Only a server fails here: a file that isn't on this computer is one that isn't found. A
      // link lost while the file is copied isn't told apart, and the second is true then too.
      return error instanceof SshFailed
        ? "Its server can't be reached just now. Try again once it's back."
        : "Couldn't read this file on its server. Ask the agent."
    }
  }
}

const asText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')

/** A page of plain words, in letters a phone shows at a readable size. */
const words = (said: string, title = 'BroCrew'): string =>
  `<!doctype html><meta charset="utf-8"><title>${asText(title)}</title>` +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<style>:root{color-scheme:light dark}body{padding:12px;font:16px/1.5 system-ui}</style>' +
  `<pre style="font:inherit;white-space:pre-wrap;overflow-wrap:anywhere">\n${asText(said)}</pre>`

/**
 * Sends a file for the phone's own browser to show. A page an agent made comes from the phone
 * page's own address, so it is locked: its buttons and forms work, but it can neither answer a
 * question as the phone page nor read another file from here. A PDF is not, since no browser runs
 * anything of this address in one and Chromium does not show it with a lock.
 */
export async function sendGivenFile(
  file: GivenFile | string | undefined,
  assets: string,
  response: Response,
): Promise<void> {
  response.set({ 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff' })
  const say = (said: string): void => void response.status(404).type('html').send(words(said))
  if (typeof file === 'string') return say(file)
  const there = file && (await stat(file.path).catch(() => null))
  if (!file || !there?.isFile()) return say(GONE)
  const name = basename(file.path)
  const type = shownOnThePhoneAs(name)
  // Text is read whole here; everything else goes in pieces, and the browser copes with its size.
  const whole = type === 'text/plain' || type === 'text/markdown'
  if (type === null || (whole && there.size > MOST_BYTES_A_WINDOW_DRAWS))
    return say(OPEN_ON_YOUR_COMPUTER)
  try {
    if (type === 'text/plain') {
      const text = await readFile(file.path, 'utf8')
      return void response.send(words(text, name))
    }
    if (type === 'text/markdown') {
      // The page brings the file's text along and draws it with the app's own renderer.
      const text = await readFile(file.path, 'utf8')
      const page = await readFile(join(assets, 'phone-report.html'), 'utf8')
      return void response.send(
        page
          .replace('<title>BroCrew</title>', () => `<title>${asText(name)}</title>`)
          .replace('</pre>', () => `\n${asText(text)}</pre>`),
      )
    }
    if (type === 'text/html' || type === 'image/svg+xml')
      response.set(CSP_HEADER, PHONE_PAGE_POLICY)
    response.type(type)
    // Android shows a PDF in its own viewer, by this name.
    response.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`)
    await new Promise<void>((sent, failed) =>
      response.sendFile(file.path, { dotfiles: 'allow', cacheControl: false }, (error) =>
        error ? failed(error) : sent(),
      ),
    )
  } catch (error) {
    // Half a file must not look whole, and a phone that left meanwhile hears nothing more.
    if (response.headersSent) return void response.destroy()
    // The sentence is not the file: a browser that kept it by the file's mark would show it again.
    for (const mark of ['ETag', 'Last-Modified', 'Content-Disposition']) response.removeHeader(mark)
    // There, but this app may not read it, such as in a folder macOS asks about.
    const gone = (error as NodeJS.ErrnoException).code === 'ENOENT'
    say(gone ? GONE : OPEN_ON_YOUR_COMPUTER)
  }
}
