import pLimit from 'p-limit'

import type { AvatarImages } from '../application/ports'

const maxEdgePixels = 512
/**
 * A small file can declare a huge canvas. The limit stops decoding before it allocates one.
 *
 * PNG decodes the full canvas, so its limit is low. JPEG uses sharp's default limit (`true`):
 * shrink-on-load decodes it at a fraction of its size, and a 200 MP JPEG re-encode adds about
 * 30 MB of peak memory. Phone cameras with 48-200 MP modes therefore still work.
 */
const inputPixelLimits = { 'image/jpeg': true, 'image/png': 40_000_000 } as const
/**
 * One PNG decode near its pixel limit takes 100-200 MB. The cap keeps parallel finalize calls
 * from exhausting the API process memory.
 */
const reencodeSlots = pLimit(2)

const sharpFormats = { 'image/jpeg': 'jpeg', 'image/png': 'png' } as const

/**
 * Decoding and encoding again is what removes EXIF, GPS, ICC, and any bytes appended after the
 * image. Only pixels reach the new file.
 */
export const sharpAvatarImages: AvatarImages = {
  reencode: (bytes, contentType) =>
    reencodeSlots(async () => {
      const { default: sharp } = await import('sharp')
      const image = sharp(bytes, { limitInputPixels: inputPixelLimits[contentType] })

      try {
        if ((await image.metadata()).format !== sharpFormats[contentType]) return null

        return new Uint8Array(
          await image
            .autoOrient()
            .resize(maxEdgePixels, maxEdgePixels, { fit: 'inside', withoutEnlargement: true })
            .toFormat(sharpFormats[contentType])
            .toBuffer(),
        )
      } catch {
        // sharp reports undecodable, truncated, and oversized input as a thrown error.
        return null
      }
    }),
}
