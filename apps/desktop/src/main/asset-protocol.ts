import { constants, createReadStream, realpathSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { imageMediaType, openNotThroughALink } from '@brobot2/runtime'
import { ASSET_SCHEME } from '../shared/asset-url'

/**
 * Serves this app's images. The URL comes from the renderer, which agents can write into, so only a
 * real, regular file with an image extension is served, from any readable place. SVG is refused: it
 * can carry script. Everything else is a 404.
 */

export interface AssetResponse {
  path: string
  /** Decided from the real path. */
  contentType: string
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

/** Returns `null` for every refusal. @param url untrusted */
export function resolveAssetRequest(url: string): AssetResponse | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${ASSET_SCHEME}:`) return null

  // `assetUrl` encodes the whole path as one segment.
  const encoded = parsed.pathname.replace(/^\//, '')
  if (encoded === '' || encoded.includes('/') || encoded.includes('\\')) return null
  let candidate: string
  try {
    candidate = decodeURIComponent(encoded)
  } catch {
    return null // a malformed percent-escape
  }

  // A NUL would truncate the path at the syscall.
  if (candidate.includes('\0')) return null
  if (!isAbsolute(candidate)) return null

  const real = realOrNull(candidate)
  if (real === null) return null

  // The real path: a link named `.png` may resolve to something else.
  const contentType = imageMediaType(real)
  if (contentType === null) return null

  try {
    if (!statSync(real).isFile()) return null
  } catch {
    return null
  }
  return { path: real, contentType }
}

/**
 * Opens the verified path without following a link. The model writes that folder and could swap the
 * file for a link between the check and the open; the stream then reads this descriptor, not the
 * path. A swap of a parent directory is not covered: it only changes which picture the window
 * draws, which the model cannot read back. `null` also covers a file moved in between.
 */
export function openResolvedAsset(path: string): number | null {
  try {
    return openNotThroughALink(path, constants.O_RDONLY)
  } catch {
    return null // ELOOP (the swap), ENOENT (moved), EACCES — all the same answer to a caller
  }
}

/** What Electron must be told about the scheme, BEFORE `app.whenReady` — see `installAssetProtocol`. */
export const ASSET_SCHEME_PRIVILEGES = {
  scheme: ASSET_SCHEME,
  privileges: {
    /** A real origin, not the 'null' every opaque scheme shares. */
    standard: true,
    /** So a page served over http in dev may load it. */
    secure: true,
    stream: true,
    /** Subject to the page policy like anything else. */
    bypassCSP: false,
  },
} as const

export interface AssetProtocol {
  handle(scheme: string, handler: (request: Request) => Promise<Response> | Response): void
}

/** Streamed, so a large image is not held in the main process's heap. */
export function installAssetProtocol(protocol: AssetProtocol): void {
  protocol.handle(ASSET_SCHEME, (request) => {
    const asset = resolveAssetRequest(request.url)
    if (!asset) return new Response(null, { status: 404 })
    const fd = openResolvedAsset(asset.path)
    if (fd === null) return new Response(null, { status: 404 })
    // `autoClose` releases the descriptor.
    const stream = createReadStream('', { fd, autoClose: true })
    // An unhandled stream error would crash the main process.
    stream.on('error', () => stream.destroy())
    const body = Readable.toWeb(stream) as unknown as ReadableStream
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': asset.contentType,
        // The file is never rewritten in place.
        'Cache-Control': 'private, max-age=3600',
      },
    })
  })
}
