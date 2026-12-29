import { fileURLToPath } from 'node:url'
import { sourceBytes } from '../node-host-files'
import { pluginSha256 } from '../package-digests'
import { PluginVerificationError } from '../verification-error'
/** Stop a silent archive transfer; real bytes restart this clock regardless of total duration. */
const PLUGIN_DOWNLOAD_STALL_MS = 30_000
/** No URL/credential is ever logged. Integrity/policy failures must not masquerade as offline. */
export class PluginDownloadError extends Error {
  constructor(
    readonly kind: 'transport' | 'integrity',
    readonly status?: number,
    readonly stalled = false,
  ) {
    super(stalled ? 'The plugin download stalled. Try again.' : 'Plugin unavailable. Try again.')
  }
}
export function pluginDownloadFailure(error: unknown) {
  if (
    error instanceof PluginVerificationError ||
    (error instanceof PluginDownloadError && error.kind === 'integrity')
  )
    return 'package-invalid' as const
  return error instanceof PluginDownloadError && error.kind === 'transport'
    ? error.stalled
      ? ('download-stalled' as const)
      : ('network' as const)
    : ('policy-refused' as const)
}
export const PLUGIN_LIST_URL =
  'https://raw.githubusercontent.com/brocrew/brocrew/main/plugins/catalogue-v2.json'
const invalid = (): never => {
  throw new PluginDownloadError('integrity')
}
/** Shared catalogue/archive transport. Three redirects, archive byte-stall timing (or an explicit
 * catalogue deadline), no implicit redirects or decompression; the bytes must match the catalogue.
 */
export async function downloadPluginBytes(options: {
  url: string
  maximum: number
  size?: number
  sha256?: string
  signal?: AbortSignal
  milliseconds?: number
  onProgress?: (received: number) => void
  fetch?: typeof fetch
}): Promise<Buffer> {
  const abort = new AbortController(),
    signal = options.signal ? AbortSignal.any([options.signal, abort.signal]) : abort.signal
  let timer: ReturnType<typeof setTimeout> | undefined
  let rejectStopped: (error: PluginDownloadError) => void
  const deadline = new Promise<never>((_, reject) => {
    rejectStopped = reject
  })
  const watch = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      rejectStopped(
        new PluginDownloadError('transport', undefined, options.milliseconds === undefined),
      )
      abort.abort()
    }, options.milliseconds ?? PLUGIN_DOWNLOAD_STALL_MS)
  }
  const cancelled = () => rejectStopped(new PluginDownloadError('transport'))
  options.signal?.addEventListener('abort', cancelled, { once: true })
  if (options.signal?.aborted) cancelled()
  watch()
  const work = async () => {
    let url = new URL(options.url)
    options.onProgress?.(0)
    // Private build only: a file of the private plugin folder, checked as a download is.
    if (url.hostname === 'private.invalid') {
      // Read as the app reads its other plugin files: one open file, its size checked first.
      const file = await sourceBytes(fileURLToPath('file://' + url.pathname), options.maximum)
      if (
        (options.size !== undefined && file.length !== options.size) ||
        file.length > options.maximum ||
        (options.sha256 !== undefined && pluginSha256(file) !== options.sha256)
      )
        return invalid()
      options.onProgress?.(file.length)
      return file
    }
    let reportedAt = performance.now()
    for (let hops = 0; hops <= 3; hops++) {
      if (signal.aborted) throw new PluginDownloadError('transport')
      const response = await (options.fetch ?? fetch)(url, {
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Accept-Encoding': 'identity' },
        signal,
      })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        void response.body?.cancel().catch(() => undefined)
        if (hops === 3) return invalid()
        const location = response.headers.get('location')
        if (!location) return invalid()
        url = new URL(location, url)
        continue
      }
      if (response.status !== 200 || !response.body)
        throw new PluginDownloadError('transport', response.status)
      if (![null, 'identity'].includes(response.headers.get('content-encoding'))) return invalid()
      const length = response.headers.get('content-length')
      if (
        length !== null &&
        (!/^\d+$/.test(length) ||
          Number(length) > options.maximum ||
          (options.size !== undefined && Number(length) !== options.size))
      )
        return invalid()
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = []
      const cancelBody = () => {
        void reader.cancel().catch(() => undefined)
      }
      signal.addEventListener('abort', cancelBody, { once: true })
      if (signal.aborted) cancelBody()
      let bytes = 0
      try {
        for (;;) {
          const part = await reader.read()
          if (part.done) break
          bytes += part.value.byteLength
          if (bytes > options.maximum || (options.size !== undefined && bytes > options.size))
            return invalid()
          chunks.push(part.value)
          if (part.value.byteLength) {
            if (options.milliseconds === undefined) watch()
            if (performance.now() - reportedAt >= 250 || bytes === options.size) {
              options.onProgress?.(bytes)
              reportedAt = performance.now()
            }
          }
        }
        if (
          !bytes ||
          (options.size !== undefined && bytes !== options.size) ||
          (length !== null && bytes !== Number(length))
        )
          return invalid()
        const result = Buffer.concat(chunks)
        if (options.sha256 !== undefined && pluginSha256(result) !== options.sha256)
          return invalid()
        options.onProgress?.(bytes)
        return result
      } finally {
        signal.removeEventListener('abort', cancelBody)
        void reader.cancel().catch(() => undefined)
      }
    }
    return invalid()
  }
  try {
    return await Promise.race([work(), deadline])
  } catch (error) {
    if (error instanceof PluginDownloadError) throw error
    throw new PluginDownloadError('transport')
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', cancelled)
    abort.abort()
  }
}
