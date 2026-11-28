import pLimit from 'p-limit'

import type { AvatarImages } from '../application/ports'

const maxEdgePixels = 512
/**
 * A small file can declare a huge canvas. The header check stops decoding before it allocates one.
 *
 * PNG and progressive JPEG make the decoder hold the full canvas, so their limit is low. Baseline
 * JPEG keeps sharp's default limit: shrink-on-load decodes it at a fraction of its size, and a
 * 200 MP baseline re-encode adds about 30 MB of peak memory. Phone cameras write baseline JPEG,
 * so their 48-200 MP modes still work.
 */
const maxFullDecodePixels = 40_000_000
/**
 * One full decode near its pixel limit takes 100-200 MB. The cap keeps parallel finalize calls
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
      const image = sharp(bytes)

      try {
        const { format, height, isProgressive, width } = await image.metadata()
        if (format !== sharpFormats[contentType]) return null
        if ((format === 'png' || isProgressive) && width * height > maxFullDecodePixels) return null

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
