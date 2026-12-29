/** What is said of a file the phone's browser has no way to show, or one too large for it. */
export const OPEN_ON_YOUR_COMPUTER = 'Open this file on your computer.'

/** What the phone's own browser shows, by a file's extension: the type it is sent as. */
const SHOWN_AS: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/plain',
  tsv: 'text/plain',
  json: 'text/plain',
  yaml: 'text/plain',
  yml: 'text/plain',
  // A browser shows Markdown as its source: the phone makes a page of it.
  md: 'text/markdown',
  markdown: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
}

/** The type a file is shown as on the phone, or null where it opens on the computer only. */
export function shownOnThePhoneAs(name: string): string | null {
  const extension = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(SHOWN_AS, extension) ? SHOWN_AS[extension]! : null
}

/** One file the page offers: named in a conversation's message, or kept under an id. */
export type PhoneFile =
  { readonly conversation: string; readonly path: string } | { readonly kept: string }

export function phoneFileUrl(file: PhoneFile): string {
  return `/file?${new URLSearchParams({ ...file })}`
}
