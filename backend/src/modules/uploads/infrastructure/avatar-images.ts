import pLimit from 'p-limit'

import type { AvatarImages } from '../application/ports'

const maxEdgePixels = 512
/** A small file can declare a huge canvas. The limit stops decoding before it allocates one. */
const maxInputPixels = 40_000_000
/**
 * One decode near the pixel limit takes 100-200 MB. The cap keeps parallel finalize calls from
 * exhausting the API process memory.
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
      const image = sharp(bytes, { limitInputPixels: maxInputPixels })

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
