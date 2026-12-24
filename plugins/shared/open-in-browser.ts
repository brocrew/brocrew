import { execFile } from 'node:child_process'

/** Opens a page in the person's own browser. */
export function openInBrowser(url: string): Promise<void> {
  const windows = process.platform === 'win32'
  return new Promise((resolve, reject) =>
    execFile(
      windows ? 'rundll32' : 'open',
      windows ? ['url.dll,FileProtocolHandler', url] : [url],
      (error) => (error ? reject(error) : resolve()),
    ),
  )
}
