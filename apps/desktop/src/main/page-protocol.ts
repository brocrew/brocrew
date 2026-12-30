import { extname } from 'node:path'
import { AGENT_PAGE_POLICY } from '../shared/agent-page-policy'
import { CSP_HEADER } from '../shared/content-security-policy'
import { PAGE_SCHEME, pageFile } from '../shared/page-url'
import type { AssetProtocol } from './asset-protocol'

/** Set before the app is ready. */
export const PAGE_SCHEME_PRIVILEGES = {
  scheme: PAGE_SCHEME,
  privileges: { standard: true, secure: true, corsEnabled: true, stream: true },
} as const

/** The browser knows a picture or a font by its bytes, but not these. */
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}

interface Pages {
  beside(document: string, path: string): Promise<Buffer | null>
}

/** Answers from `pages`, which finds a file where the document itself is: here or on its server. */
export function installPageProtocol(protocol: AssetProtocol, pages: () => Pages | undefined): void {
  protocol.handle(PAGE_SCHEME, async (request) => {
    const file = pageFile(request.url)
    const bytes =
      file &&
      (await pages()
        ?.beside(file.document, file.path)
        .catch(() => null))
    if (!file || !bytes) return new Response('File not found.', { status: 404 })
    const type = TYPES[extname(file.path).toLowerCase()]
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...(type && { 'Content-Type': type }),
        'Cache-Control': 'no-store',
        // A sandboxed page has no origin, and a font is only given to one that is allowed.
        'Access-Control-Allow-Origin': '*',
        [CSP_HEADER]: AGENT_PAGE_POLICY,
      },
    })
  })
}
