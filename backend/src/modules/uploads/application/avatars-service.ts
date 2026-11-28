import type {
  AvatarResponse,
  CreateAvatarUploadRequest,
  CreateAvatarUploadResponse,
} from '@web-app-demo/contracts'

import { UploadsFailure } from '../domain/errors'
import type {
  AvatarImages,
  AvatarRecord,
  AvatarRepository,
  Clock,
  ObjectKeyFactory,
  PrivateStorage,
} from './ports'

type AvatarsServiceDependencies = {
  clock: Clock
  images: AvatarImages
  objectKeys: ObjectKeyFactory
  repository: AvatarRepository
  storage: PrivateStorage
}

export class AvatarsService {
  private readonly finalizing = new Set<string>()

  constructor(private readonly dependencies: AvatarsServiceDependencies) {}

  /**
   * Issues a fresh upload ticket.
   *
   * A new key every time, deliberately. The key is signed write-once, so reusing one after an
   * interrupted transfer would hand the user a URL that can only ever answer 412. Starting over
   * is what makes a retry work. The transaction queues cleanup for the abandoned object.
   */
  async createUpload(
    userId: string,
    input: CreateAvatarUploadRequest,
  ): Promise<CreateAvatarUploadResponse> {
    const now = this.dependencies.clock.now()
    const objectKey = this.dependencies.objectKeys.createAvatarKey(now)
    const upload = await this.dependencies.storage.createUploadUrl({
      key: objectKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
    })

    const pending = await this.dependencies.repository.startUpload({
      userId,
      objectKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
      expiresAt: new Date(upload.expiresAt),
    })

    return {
      upload: {
        uploadId: pending.id,
        method: upload.method,
        url: upload.url,
        headers: upload.headers,
        contentLength: upload.contentLength,
        expiresAt: upload.expiresAt,
      },
    }
  }

  /**
   * Confirms that the declared upload is what was actually stored, then publishes a re-encoded
   * copy of it.
   *
   * Each check answers a different recoverable situation, which is why they report distinct
   * failures instead of one generic conflict: the transfer never landed, the window closed, or
   * the bytes are not the image they claimed to be.
   */
  async finalizeUpload(userId: string, uploadId: string): Promise<AvatarResponse> {
    const pending = await this.dependencies.repository.findPending(userId, uploadId)
    if (!pending) throw new UploadsFailure('not_found', 'Upload not found')

    // A parallel duplicate in this process would decode and store its own copy, and only one copy
    // can be published. It gets the answer that a call after the first one gets.
    if (this.finalizing.has(uploadId)) throw new UploadsFailure('not_found', 'Upload not found')
    this.finalizing.add(uploadId)
    try {
      if (pending.expiresAt.getTime() <= this.dependencies.clock.now().getTime()) {
        await this.discard(userId, pending)
        throw new UploadsFailure('expired', 'Upload window has expired; start a new upload')
      }

      const stored = await this.dependencies.storage.headObject(pending.objectKey)
      if (!stored) {
        throw new UploadsFailure('not_completed', 'Upload has not finished; send the file again')
      }

      if (stored.contentLength !== pending.byteSize) {
        await this.discard(userId, pending)
        throw new UploadsFailure('rejected', 'Uploaded file size does not match the request')
      }

      if (stored.contentType !== pending.contentType) {
        await this.discard(userId, pending)
        throw new UploadsFailure('rejected', 'Uploaded file type does not match the request')
      }

      const uploaded = await this.dependencies.storage.readRange(pending.objectKey, {
        start: 0,
        end: pending.byteSize - 1,
      })
      const avatar = uploaded && (await this.dependencies.images.reencode(uploaded, pending.contentType))
      if (!avatar) {
        await this.discard(userId, pending)
        throw new UploadsFailure('rejected', 'Uploaded file is not a supported image')
      }

      // A fresh key keeps every object write-once. The uploaded original is deleted with the
      // promotion, so only the re-encoded copy is ever served.
      const objectKey = this.dependencies.objectKeys.createAvatarKey(this.dependencies.clock.now())
      await this.dependencies.storage.putObject(objectKey, avatar, pending.contentType)

      const promoted = await this.dependencies.repository.promoteToReady({
        userId,
        uploadId,
        readyAt: this.dependencies.clock.now(),
        objectKey,
        byteSize: avatar.byteLength,
      })
      // A finalize in another API process won the race and published its own copy. This copy has
      // its own key, so deleting it cannot touch the published avatar. Reporting "not found"
      // matches what a second finalize gets sequentially.
      if (!promoted) {
        await this.dependencies.storage.deleteObject(objectKey)
        throw new UploadsFailure('not_found', 'Upload not found')
      }

      return { avatar: await this.avatarDto(promoted) }
    } finally {
      this.finalizing.delete(uploadId)
    }
  }

  async getAvatar(userId: string): Promise<AvatarResponse> {
    const avatar = await this.dependencies.repository.findReady(userId)
    return { avatar: avatar ? await this.avatarDto(avatar) : null }
  }

  /** Idempotent: removing an avatar that is not there is a success, not a 404. */
  async removeAvatar(userId: string): Promise<AvatarResponse> {
    await this.dependencies.repository.removeAll(userId)

    return { avatar: null }
  }

  private async discard(userId: string, pending: AvatarRecord) {
    await this.dependencies.repository.removePending(userId, pending.id)
  }

  private async avatarDto(avatar: AvatarRecord) {
    const download = await this.dependencies.storage.createDownloadUrl({ key: avatar.objectKey })

    return {
      contentType: avatar.contentType,
      byteSize: avatar.byteSize,
      updatedAt: avatar.updatedAt.toISOString(),
      downloadUrl: download.url,
      downloadUrlExpiresAt: download.expiresAt,
    }
  }
}
