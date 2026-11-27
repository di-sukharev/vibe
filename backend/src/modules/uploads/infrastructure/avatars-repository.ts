import type { AvatarContentType } from '@web-app-demo/contracts'

import { acquireUserAvatarMutationLock, type DbClient } from '../../../db'
import { enqueueTask } from '../../../outbox'
import { avatarDeletionTasks } from '../application/deletion-tasks'

import type {
  AvatarMaintenanceStore,
  AvatarRecord,
  AvatarRepository,
  StartAvatarUploadInput,
} from '../application/ports'

type UserAvatarRow = {
  id: string
  userId: string
  state: 'pending' | 'ready'
  objectKey: string
  contentType: string
  byteSize: number
  expiresAt: Date
  readyAt: Date | null
  updatedAt: Date
}

/**
 * Every write runs inside a transaction that first takes the per-user avatar lock, and every one
 * of them re-reads the row it is about to move under that lock. Reading outside it and acting on
 * the result is the shape that lets a request destroy an avatar another request just published.
 *
 * `@@unique([userId, state])` is what guarantees a user cannot end up with two live avatars, but
 * a unique index turns a race into a constraint error rather than a correct outcome. The lock
 * makes concurrent requests queue, so the constraint stays a safety net rather than a code path.
 */
export function createPrismaAvatarsRepository(db: DbClient, clock = () => new Date()): AvatarRepository {
  async function queueDeletion(tx: Pick<DbClient, 'taskOutbox'>, avatar: { objectKey: string; expiresAt: Date }) {
    for (const task of avatarDeletionTasks(avatar, clock())) await enqueueTask(tx, task)
  }
  return {
    async startUpload(input: StartAvatarUploadInput) {
      return db.$transaction(async (tx) => {
        await acquireUserAvatarMutationLock(tx, input.userId)

        const abandoned = await tx.userAvatar.findUnique({
          where: { userId_state: { userId: input.userId, state: 'pending' } },
        })

        if (abandoned) {
          await queueDeletion(tx, abandoned)
          await tx.userAvatar.delete({ where: { id: abandoned.id } })
        }

        const pending = await tx.userAvatar.create({
          data: {
            userId: input.userId,
            state: 'pending',
            objectKey: input.objectKey,
            contentType: input.contentType,
            byteSize: input.byteSize,
            expiresAt: input.expiresAt,
          },
        })

        return toAvatarRecord(pending)
      })
    },

    async findPending(userId: string, uploadId: string) {
      const row = await db.userAvatar.findFirst({
        where: { id: uploadId, userId, state: 'pending' },
      })
      return row ? toAvatarRecord(row) : null
    },

    async findReady(userId: string) {
      const row = await db.userAvatar.findUnique({
        where: { userId_state: { userId, state: 'ready' } },
      })
      return row ? toAvatarRecord(row) : null
    },

    async promoteToReady({ userId, uploadId, readyAt, objectKey, byteSize }) {
      return db.$transaction(async (tx) => {
        await acquireUserAvatarMutationLock(tx, userId)

        // Re-read inside the lock. The caller checked this row was pending before verifying the
        // stored bytes, which takes two storage round trips - long enough for a concurrent
        // finalize of the same upload to have already promoted it.
        const pending = await tx.userAvatar.findFirst({
          where: { id: uploadId, userId, state: 'pending' },
        })
        if (!pending) return null

        const previous = await tx.userAvatar.findUnique({
          where: { userId_state: { userId, state: 'ready' } },
        })

        // The old row goes first: `@@unique([userId, state])` cannot hold two ready rows even
        // for the length of a statement. `previous` can never be this upload, because the row
        // was just confirmed pending under the same lock.
        if (previous) {
          await queueDeletion(tx, previous)
          await tx.userAvatar.delete({ where: { id: previous.id } })
        }

        // The deletion tasks also sweep a late write through the still-valid upload URL.
        await queueDeletion(tx, pending)
        const avatar = await tx.userAvatar.update({
          where: { id: uploadId },
          data: { state: 'ready', readyAt, objectKey, byteSize },
        })

        return toAvatarRecord(avatar)
      })
    },

    async removePending(userId: string, uploadId: string) {
      return db.$transaction(async (tx) => {
        await acquireUserAvatarMutationLock(tx, userId)

        // Re-read under the lock so cleanup cannot target an avatar that was just published.
        const pending = await tx.userAvatar.findFirst({
          where: { id: uploadId, userId, state: 'pending' },
        })
        if (!pending) return false

        await queueDeletion(tx, pending)
        await tx.userAvatar.delete({ where: { id: pending.id } })

        return true
      })
    },

    async removeAll(userId: string) {
      return db.$transaction(async (tx) => {
        await acquireUserAvatarMutationLock(tx, userId)

        const rows = await tx.userAvatar.findMany({ where: { userId } })
        for (const row of rows) await queueDeletion(tx, row)
        await tx.userAvatar.deleteMany({ where: { userId } })

      })
    },
  }
}

function toAvatarRecord(row: UserAvatarRow): AvatarRecord {
  return {
    id: row.id,
    userId: row.userId,
    state: row.state,
    objectKey: row.objectKey,
    contentType: row.contentType as AvatarContentType,
    byteSize: row.byteSize,
    expiresAt: row.expiresAt,
    readyAt: row.readyAt,
    updatedAt: row.updatedAt,
  }
}

export function createPrismaAvatarMaintenanceStore(db: DbClient): AvatarMaintenanceStore {
  return {
    findAbandoned: (before, limit) => db.userAvatar.findMany({
      where: { state: 'pending', expiresAt: { lt: before } },
      orderBy: { expiresAt: 'asc' }, take: limit,
      select: { id: true, objectKey: true },
    }),
    async removeAbandoned(ids) {
      return (await db.userAvatar.deleteMany({ where: { id: { in: ids } } })).count
    },
  }
}
