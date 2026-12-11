import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { createPrisma } from '../db'
import type { BackendRuntime } from '../runtime'
import { drainTaskOutbox } from './drain'
import type { TaskHandlerRegistry } from './handlers'
import { enqueueTask } from './index'
import { claimTask, completeTask } from './store'

const databaseUrl = process.env.TEST_DATABASE_URL
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required; run bun run test:backend:integration')

/**
 * The claim is the whole safety argument of this module, and it is made of database semantics a
 * fake client cannot have: two concurrent `UPDATE ... WHERE status = 'pending'` statements
 * serialising on a row lock. Everything here needs a real PostgreSQL.
 */
describe('the task outbox against a real database', () => {
  const prisma = createPrisma(databaseUrl)
  const runtime = { prisma } as unknown as BackendRuntime
  const now = () => new Date()

  beforeEach(async () => {
    await prisma.taskOutbox.deleteMany()
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  const registry = (run: () => Promise<void>): TaskHandlerRegistry => ({ 'test:work': { run } })

  test('two drains running at once split the work instead of duplicating it', async () => {
    // The test that would have caught it if dropping the advisory lock were wrong.
    const seeded = 40
    const idle = registry(async () => undefined)
    for (let index = 0; index < seeded; index += 1) {
      const key = `concurrent-${index}`
      await enqueueTask(prisma, { type: 'test:work', dedupeKey: key, payload: { key } }, idle)
    }

    const ran: string[] = []
    const handlers: TaskHandlerRegistry = {
      'test:work': {
        run: async ({ payload }) => {
          ran.push((payload as { key: string }).key)
          // Long enough that the two passes genuinely overlap.
          await Bun.sleep(2)
        },
      },
    }

    const [left, right] = await Promise.all([
      drainTaskOutbox(runtime, { handlers, now: now() }),
      drainTaskOutbox(runtime, { handlers, now: now() }),
    ])

    expect(left.done + right.done).toBe(seeded)
    expect(ran).toHaveLength(seeded)
    expect(new Set(ran).size).toBe(seeded)
    expect(await prisma.taskOutbox.count({ where: { status: 'done' } })).toBe(seeded)
  })

  test('enqueueing the same work twice yields one row', async () => {
    const handlers = registry(async () => undefined)
    const first = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'once', payload: { n: 1 } }, handlers)
    const second = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'once', payload: { n: 2 } }, handlers)

    expect(first).toMatchObject({ created: true })
    expect(second).toEqual({ created: false, id: first.id })
    expect(await prisma.taskOutbox.count()).toBe(1)
    // The first caller's payload wins; the second is a duplicate, not an update.
    expect((await prisma.taskOutbox.findUniqueOrThrow({ where: { id: first.id } })).payload).toEqual({ n: 1 })
  })

  test('enqueueing a duplicate inside a transaction does not roll the caller back', async () => {
    // The reason insertTask uses createMany({ skipDuplicates }) rather than catching a unique
    // violation: in PostgreSQL a failed statement poisons the whole transaction, so the recovery
    // read would abort and take the caller's committed-looking business write with it. Callers
    // are told to enqueue inside their own transaction, so this path has to stay clean.
    const handlers = registry(async () => undefined)
    await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'shared', payload: { n: 1 } }, handlers)

    const email = `tx-${crypto.randomUUID()}@example.com`
    await prisma.$transaction(async (tx) => {
      await tx.user.create({ data: { email, passwordHash: 'hash' } })
      const again = await enqueueTask(tx, { type: 'test:work', dedupeKey: 'shared', payload: { n: 2 } }, handlers)
      expect(again.created).toBe(false)
    })

    // Both survived: the duplicate was absorbed, the business write committed.
    expect(await prisma.user.findUnique({ where: { email } })).not.toBeNull()
    expect(await prisma.taskOutbox.count({ where: { dedupeKey: 'shared' } })).toBe(1)
    await prisma.user.deleteMany({ where: { email } })
  })

  test('a write from a superseded lease changes nothing', async () => {
    const handlers = registry(async () => undefined)
    const { id } = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'fenced', payload: {} }, handlers)

    const mine = await claimTask(prisma, { id, now: now() })
    expect(mine).not.toBeNull()

    // Someone else recovers the lease and finishes the work.
    await prisma.taskOutbox.update({
      where: { id },
      data: { processingToken: null, status: 'pending' },
    })
    const theirs = await claimTask(prisma, { id, now: now() })
    expect(theirs).not.toBeNull()

    const owned = await completeTask(prisma, {
      completion: { attempts: 1, kind: 'terminal', lastError: null, status: 'done' },
      id,
      now: now(),
      processingToken: mine!,
    })

    expect(owned).toBe(false)
    expect((await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).status).toBe('processing')
  })

  /** A runner claims the row and its process dies before it records anything. */
  async function abandonClaim(id: string) {
    expect(await claimTask(prisma, { id, now: now() })).not.toBeNull()
    // Backdate past the lease. `updatedAt` is the lease clock, so it has to be written raw.
    await prisma.$executeRaw`UPDATE task_outbox SET updated_at = now() - interval '10 minutes' WHERE id = ${id}::uuid`
  }

  test('a lease that went stale is handed back, and the run that held it counts as an attempt', async () => {
    const handlers = registry(async () => undefined)
    const { id } = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'stale', payload: {} }, handlers)
    await abandonClaim(id)

    const metrics = await drainTaskOutbox(runtime, { handlers, now: now() })

    expect(metrics).toMatchObject({ done: 1, recoveredStale: 1 })
    expect(await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).toMatchObject({
      attempts: 2,
      status: 'done',
    })
  })

  test('a task whose runs keep dying fails after its attempt budget instead of running forever', async () => {
    const runs: number[] = []
    const handlers: TaskHandlerRegistry = {
      'test:work': {
        maxAttempts: 1,
        run: async ({ attempt }) => {
          runs.push(attempt)
        },
      },
    }
    const error = spyOn(console, 'error').mockImplementation(() => {})

    try {
      const { id } = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'dying', payload: {} }, handlers)
      await abandonClaim(id)

      const metrics = await drainTaskOutbox(runtime, { handlers, now: now() })

      expect(metrics).toMatchObject({ claimed: 1, done: 0, recoveredStale: 1, terminalFailed: 1 })
      expect(runs).toEqual([])
      expect(await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).toMatchObject({
        attempts: 1,
        lastError: 'Task stopped before it recorded a result',
        payload: {},
        status: 'failed',
      })
    } finally {
      error.mockRestore()
    }
  })

  test('a stale lease of a type this deployment cannot run is left to the deployment that can, and reported', async () => {
    const { id } = await enqueueTask(
      prisma,
      { type: 'shipped:later', dedupeKey: 'foreign-lease', payload: {} },
      { 'shipped:later': { run: async () => undefined } },
    )
    await abandonClaim(id)

    const metrics = await drainTaskOutbox(runtime, { handlers: registry(async () => undefined), now: now() })

    expect(metrics).toMatchObject({ recoveredStale: 0, unhandled: 1 })
    expect(await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).toMatchObject({
      attempts: 1,
      status: 'processing',
    })
  })

  test('a lease that is still fresh is left alone', async () => {
    const handlers = registry(async () => undefined)
    const { id } = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'fresh', payload: {} }, handlers)
    await prisma.taskOutbox.update({
      where: { id },
      data: { processingToken: crypto.randomUUID(), status: 'processing' },
    })

    const metrics = await drainTaskOutbox(runtime, { handlers, now: now() })

    expect(metrics).toMatchObject({ claimed: 0, recoveredStale: 0 })
    expect((await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).status).toBe('processing')
  })

  test('the lease floor is applied, not merely available', async () => {
    // A lease shorter than an attempt would let a second drain claim a row whose first runner is
    // still working. The floor is a pure function, but it has to actually be called with the
    // slowest handler deadline - otherwise an operator setting a tiny lease breaks the invariant.
    const handlers: TaskHandlerRegistry = { 'test:work': { deadlineMs: 30_000, run: async () => undefined } }
    const { id } = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'floor', payload: {} }, handlers)
    await prisma.taskOutbox.update({
      where: { id },
      data: { processingToken: crypto.randomUUID(), status: 'processing' },
    })
    // Stale for the configured lease, fresh for twice the slowest deadline.
    await prisma.$executeRaw`UPDATE task_outbox SET updated_at = now() - interval '20 seconds' WHERE id = ${id}::uuid`

    // Absurdly short on purpose: the floor must override it.
    const metrics = await drainTaskOutbox(runtime, { handlers, leaseStaleMs: 1, now: now() })

    expect(metrics.recoveredStale).toBe(0)
    expect((await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).status).toBe('processing')
  })

  test('a failing task backs off and is given up on after its last attempt', async () => {
    const failing: TaskHandlerRegistry = {
      'test:work': {
        maxAttempts: 2,
        run: async () => {
          throw new Error('provider unavailable')
        },
      },
    }
    const error = spyOn(console, 'error').mockImplementation(() => {})

    try {
      const { id } = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'failing', payload: {} }, failing)

      const first = await drainTaskOutbox(runtime, { handlers: failing, now: now(), random: () => 0 })
      expect(first).toMatchObject({ transientFailed: 1 })

      const retried = await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })
      expect(retried.status).toBe('pending')
      expect(retried.scheduledFor.getTime()).toBeGreaterThan(Date.now())
      expect(retried.lastError).toBe('provider unavailable')

      // Jump the clock forward instead of waiting two minutes.
      const later = new Date(Date.now() + 10 * 60 * 1000)
      const second = await drainTaskOutbox(runtime, { handlers: failing, now: later })

      expect(second).toMatchObject({ terminalFailed: 1 })
      expect(await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).toMatchObject({
        attempts: 2,
        redactedAt: expect.any(Date),
        status: 'failed',
      })
    } finally {
      error.mockRestore()
    }
  })

  test('object deletion survives more than five provider failures and finishes after recovery', async () => {
    const objectKey = 'avatars/2026/10/durable-deletion'
    const objects = new Set([objectKey])
    let unavailable = true
    const storageRuntime = {
      ...runtime,
      privateStorage: {
        storage: {
          async deleteObject(key: string, options: { signal?: AbortSignal } = {}) {
            expect(options.signal).toBeInstanceOf(AbortSignal)
            options.signal?.throwIfAborted()
            if (unavailable) throw new Error('storage unavailable')
            objects.delete(key)
          },
        },
      },
    } as unknown as BackendRuntime
    let attemptAt = now()
    const { id } = await prisma.$transaction((tx) => enqueueTask(tx, {
      type: 'uploads:delete-object', dedupeKey: `${objectKey}:immediate`,
      payload: { objectKey }, scheduledFor: attemptAt,
    }))

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const metrics = await drainTaskOutbox(storageRuntime, {
        now: attemptAt, clock: () => attemptAt, random: () => 0,
      })
      expect(metrics).toMatchObject({ transientFailed: 1, terminalFailed: 0 })
      const task = await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })
      expect(task).toMatchObject({
        attempts: attempt, status: 'pending', payload: { objectKey }, redactedAt: null,
      })
      expect(objects.has(objectKey)).toBe(true)
      attemptAt = task.scheduledFor
    }

    unavailable = false
    expect(await drainTaskOutbox(storageRuntime, {
      now: attemptAt, clock: () => attemptAt,
    })).toMatchObject({ done: 1, terminalFailed: 0 })
    expect(objects.has(objectKey)).toBe(false)
    expect(await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).toMatchObject({
      attempts: 7, status: 'done', payload: {}, redactedAt: expect.any(Date),
    })
  })

  test('terminal rows keep their audit skeleton and lose their payload', async () => {
    const handlers = registry(async () => undefined)
    const { id } = await enqueueTask(
      prisma,
      { type: 'test:work', dedupeKey: 'redacted', payload: { email: 'someone@example.com' } },
      handlers,
    )

    await drainTaskOutbox(runtime, { handlers, now: now() })

    const row = await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })
    expect(row.payload).toEqual({})
    expect(row.redactedAt).not.toBeNull()
    // The skeleton that survives carries no address, only the derived dedupe key.
    expect(row.dedupeKey).toBe('redacted')
    expect(row.status).toBe('done')
  })

  test('retention deletes terminal rows past the cutoff and keeps the rest', async () => {
    const handlers = registry(async () => undefined)
    const old = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'old', payload: {} }, handlers)
    const recent = await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'recent', payload: {} }, handlers)
    await prisma.taskOutbox.updateMany({
      where: { id: { in: [old.id, recent.id] } },
      data: { processedAt: new Date(), redactedAt: new Date(), status: 'done' },
    })
    await prisma.$executeRaw`UPDATE task_outbox SET processed_at = now() - interval '40 days' WHERE id = ${old.id}::uuid`

    const metrics = await drainTaskOutbox(runtime, { handlers, now: now(), retentionDays: 30 })

    expect(metrics.deleted).toBe(1)
    expect(await prisma.taskOutbox.findUnique({ where: { id: old.id } })).toBeNull()
    expect(await prisma.taskOutbox.findUnique({ where: { id: recent.id } })).not.toBeNull()
  })

  test('work that is not due yet is left for a later pass', async () => {
    const handlers = registry(async () => undefined)
    const { id } = await enqueueTask(
      prisma,
      { type: 'test:work', dedupeKey: 'later', payload: {}, scheduledFor: new Date(Date.now() + 60_000) },
      handlers,
    )

    const metrics = await drainTaskOutbox(runtime, { handlers, now: now() })

    expect(metrics).toMatchObject({ backlog: 0, claimed: 0 })
    expect((await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).status).toBe('pending')
  })

  test('a type this deployment cannot run is left pending and reported', async () => {
    // An API already enqueueing work the runner beside it does not know yet. Claiming it would
    // burn attempts on something no handler here can ever do.
    const { id } = await enqueueTask(
      prisma,
      { type: 'shipped:later', dedupeKey: 'unknown', payload: {} },
      { 'shipped:later': { run: async () => undefined } },
    )

    const metrics = await drainTaskOutbox(runtime, { handlers: registry(async () => undefined), now: now() })

    expect(metrics).toMatchObject({ claimed: 0, unhandled: 1 })
    expect((await prisma.taskOutbox.findUniqueOrThrow({ where: { id } })).status).toBe('pending')
  })

  test('backlog and the oldest wait are reported for alerting', async () => {
    const handlers = registry(async () => undefined)
    const passAt = now()
    await enqueueTask(
      prisma,
      { type: 'test:work', dedupeKey: 'waiting', payload: {}, scheduledFor: new Date(passAt.getTime() - 300_000) },
      handlers,
    )
    await enqueueTask(prisma, { type: 'test:work', dedupeKey: 'due', payload: {}, scheduledFor: passAt }, handlers)

    // No runtime budget, so the pass claims nothing and only reports what is waiting.
    const metrics = await drainTaskOutbox(runtime, { handlers, maxRuntimeMs: 0, now: passAt })

    expect(metrics).toMatchObject({ backlog: 2, claimed: 0, oldestPendingAgeSeconds: 300 })
  })
})
