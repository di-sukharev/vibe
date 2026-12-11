import {
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import { sessionQueryKeys, useAuth } from '@/features/auth'
import type { AuthenticatedTransport } from '@/platform/api'
import { createAvatarUpload, deleteAvatar, fetchAvatar, finalizeAvatarUpload } from './api'
import { AvatarUploadError, describeAvatarFile, uploadAvatarObject } from './upload'

function describeRejection(reason: 'type' | 'too-small' | 'too-large') {
  if (reason === 'type') return 'Pick a JPEG or PNG image.'
  if (reason === 'too-small') return 'That file is too small to be a photo. Pick another one.'
  return 'Pick an image smaller than 5 MB.'
}

// Session-scoped on purpose: an avatar belongs to whoever is signed in, and the cache lives in a
// QueryClient that outlives a sign-out. Keeping the key under `sessionQueryKeys.all` is what makes
// the existing session cleanup remove it, instead of showing the next account the last one's photo.
export const avatarQueryKeys = {
  current: () => [...sessionQueryKeys.all, 'avatar', 'current'] as const,
  image: (updatedAt: string | undefined) =>
    [...sessionQueryKeys.all, 'avatar', 'image', updatedAt] as const,
}

export function avatarQueryOptions(transport: AuthenticatedTransport) {
  return queryOptions({
    queryKey: avatarQueryKeys.current(),
    queryFn: ({ signal }) => fetchAvatar(transport, { signal }),
    // The download URL is short-lived, so a cached response outlives its own link. Refetching
    // well inside the window keeps the rendered image from breaking mid-session.
    staleTime: 60_000,
  })
}

export function useAvatarQuery() {
  const auth = useAuth()

  return useQuery(avatarQueryOptions(auth.transport))
}

export function useUploadAvatarMutation() {
  const auth = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (file: File) => {
      const described = describeAvatarFile(file)
      if (!described.ok) {
        throw new AvatarUploadError('unsupported-file', describeRejection(described.reason))
      }

      const { upload } = await createAvatarUpload(auth.transport, {
        contentType: described.contentType,
        byteSize: described.byteSize,
      })
      await uploadAvatarObject(upload, file)

      return finalizeAvatarUpload(auth.transport, upload.uploadId)
    },
    onSuccess: (response) => {
      queryClient.setQueryData(avatarQueryKeys.current(), response)
    },
  })
}

export function useDeleteAvatarMutation() {
  const auth = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => deleteAvatar(auth.transport),
    onSuccess: (response) => {
      queryClient.setQueryData(avatarQueryKeys.current(), response)
    },
  })
}

/**
 * The current avatar as a data URL for `<img>`, or null while there is none to show. A failed
 * download is a cosmetic failure: the fallback initials stay in place.
 *
 * Loading the image with `fetch` rather than pointing `<img src>` at the signed URL is what
 * keeps the two storage drivers behaving identically. `secureHeaders()` sets
 * `Cross-Origin-Resource-Policy: same-origin` on the API, which blocks a no-cors image load from
 * the web origin; a CORS-mode fetch is not subject to that rule, and an S3 endpoint answers the
 * same way. It also keeps a time-limited credential out of the DOM.
 *
 * The image is cached by `updatedAt`, not by the signed URL. Every avatar refetch signs a new
 * URL, but the bytes change only with the avatar, so a refreshed URL neither downloads the image
 * again nor shows the initials, and all callers share one download. A data URL needs no revoke,
 * so callers can share the cached value.
 */
export function useAvatarImage() {
  const avatar = useAvatarQuery().data?.avatar

  return (
    useQuery({
      queryKey: avatarQueryKeys.image(avatar?.updatedAt),
      queryFn: avatar ? ({ signal }) => fetchAvatarImage(avatar.downloadUrl, signal) : skipToken,
      staleTime: Infinity,
    }).data ?? null
  )
}

async function fetchAvatarImage(downloadUrl: string, signal: AbortSignal) {
  const response = await fetch(downloadUrl, { credentials: 'omit', mode: 'cors', signal })
  if (!response.ok) throw new Error(`Avatar image request failed with HTTP ${response.status}`)
  const image = await response.blob()

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(image)
  })
}
