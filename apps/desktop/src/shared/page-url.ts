/** Serves a saved web page an agent showed, with the files beside it, to the frame that draws it. */
export const PAGE_SCHEME = 'brocrew-page'

/**
 * A page's address: its document as the host and its full path as the path, so what the page names
 * beside or above itself is found as in a browser.
 */
export function pageUrl(document: string, path: string): string {
  const parts = path.replaceAll('\\', '/').replace(/^\//, '').split('/')
  return `${PAGE_SCHEME}://${document}/${parts.map(encodeURIComponent).join('/')}`
}

/** The file such an address names: the document it belongs to, and the full path. */
export function pageFile(url: string): { document: string; path: string } | null {
  try {
    const { host, pathname } = new URL(url)
    const path = decodeURIComponent(pathname)
    // A Windows path has no slash before its drive.
    return { document: host, path: /^\/[a-z]:\//i.test(path) ? path.slice(1) : path }
  } catch {
    return null
  }
}

/** Whether an address is one of these: the browser spells a scheme in small letters. */
export const isPageUrl = (url: string): boolean => url.startsWith(`${PAGE_SCHEME}://`)

/**
 * Whether a page may be given this file: a script only from the page's own folder, since the page
 * could read what a script file elsewhere holds.
 */
export function mayStandBeside(page: string, file: string): boolean {
  const folder = new URL('.', pageUrl('page', page)).href
  return !/\.m?js$/i.test(file) || new URL(pageUrl('page', file)).href.startsWith(folder)
}
