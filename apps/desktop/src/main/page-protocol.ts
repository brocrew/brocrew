import { extname } from 'node:path'
import { WINDOW_PAGE_POLICY } from '../shared/agent-page-policy'
import { CSP_HEADER } from '../shared/content-security-policy'
import { PAGE_SCHEME, pageFile } from '../shared/page-url'
import type { AssetProtocol } from './asset-protocol'

/** Set before the app is ready. */
export const PAGE_SCHEME_PRIVILEGES = {
  scheme: PAGE_SCHEME,
  privileges: { standard: true, secure: true, corsEnabled: true, stream: true },
} as const

/** The browser knows a picture or a font by its bytes, but not these. Nothing else runs as a script. */
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
}

interface Pages {
  beside(document: string, path: string): Promise<Buffer | null>
}

/** What a link in a page meets where it leads to nothing. */
const says = (words: string, status: number): Response =>
  new Response(`<body style="margin: 24px; font: 14px system-ui">${words}</body>`, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', [CSP_HEADER]: WINDOW_PAGE_POLICY },
  })

/** Answers from `pages`, which finds a file where the document itself is: here or on its server. */
export function installPageProtocol(protocol: AssetProtocol, pages: () => Pages | undefined): void {
  protocol.handle(PAGE_SCHEME, async (request) => {
    const file = pageFile(request.url)
    let bytes: Buffer | null | undefined
    try {
      bytes = file && (await pages()?.beside(file.document, file.path))
    } catch {
      return says('Server unavailable.', 503)
    }
    if (!file || !bytes) return says('File not found.', 404)
    const type = TYPES[extname(file.path).toLowerCase()] ?? 'application/octet-stream'
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        // A sandboxed page has no origin, and a font is only given to one that is allowed.
        'Access-Control-Allow-Origin': '*',
        [CSP_HEADER]: WINDOW_PAGE_POLICY,
      },
    })
  })
}
