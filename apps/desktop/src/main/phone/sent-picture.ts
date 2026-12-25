import { createReadStream, fstatSync, closeSync } from 'node:fs'
import { Readable } from 'node:stream'
import type { NativeImage } from 'electron'
import { assetUrl } from '../../shared/asset-url'
import { openResolvedAsset, resolveAssetRequest } from '../asset-protocol'

export interface PhonePicture {
  readonly contentType: string
  readonly body: Readable
}

/** What the phone draws at most, in its own pixels: 200 high, on a screen of three per point. */
const DRAWN = { width: 1080, height: 600 }
/** The largest file sent as it is, where the system makes no small picture of it. */
const AS_IT_IS = 4 * 1024 * 1024

/**
 * A picture for the phone, or null where there is none to draw. The system makes a small one, so a
 * very large picture does not hold up the phone. On Windows that takes this process's own thread
 * each time one is asked for: about half a second for 60 megapixels, far less for a usual photo.
 */
export function sentPictures(
  thumbnailOf: ((path: string, size: typeof DRAWN) => Promise<NativeImage>) | null,
) {
  return async (path: string): Promise<PhonePicture | null> => {
    const asset = resolveAssetRequest(assetUrl(path))
    if (asset === null) return null
    const small = await thumbnailOf?.(asset.path, DRAWN).catch(() => null)
    if (small && !small.isEmpty()) {
      const photo = asset.contentType === 'image/jpeg'
      return {
        contentType: photo ? 'image/jpeg' : 'image/png',
        body: Readable.from([photo ? small.toJPEG(85) : small.toPNG()]),
      }
    }
    const fd = openResolvedAsset(asset.path)
    if (fd === null) return null
    if (fstatSync(fd).size > AS_IT_IS) {
      closeSync(fd)
      return null
    }
    return { contentType: asset.contentType, body: createReadStream('', { fd }) }
  }
}
