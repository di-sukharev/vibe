import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { createApp } from '../app'
import { createPrisma } from '../db'
import { loadEnv } from '../env'
import { runBackgroundJob } from '../jobs'
import type { BackendRuntime } from '../runtime'
import { createDatabaseRateLimitStore } from './database-store'

const databaseUrl = process.env.TEST_DATABASE_URL
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required; run bun run test:backend:integration')

describe('database rate-limit store', () => {
  const prisma = createPrisma(databaseUrl)

  beforeEach(async () => {
    await prisma.rateLimitBucket.deleteMany()
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  test('policies, keys and windows each get their own counter', async () => {
    const auth = createDatabaseRateLimitStore(prisma, 'auth')
    const account = createDatabaseRateLimitStore(prisma, 'account')
    const now = Date.UTC(2026, 8, 12, 10, 0, 59, 999)

    await auth.consume('203.0.113.10', 60, now)

    expect((await account.consume('203.0.113.10', 60, now)).count).toBe(1)
    expect((await auth.consume('203.0.113.11', 60, now)).count).toBe(1)
    // One millisecond later the window has rolled over, and the counter with it. Windows are
    // aligned to the clock rather than to the first request, because that is the only way two
    // processes can name the same bucket without talking to each other first.
    expect(await auth.consume('203.0.113.10', 60, now + 1)).toEqual({
      count: 1,
      resetAt: Date.UTC(2026, 8, 12, 10, 2),
    })
  })
})

describe('auth rate limits across backend processes', () => {
  const env = loadEnv({
    DATABASE_URL: databaseUrl,
    JWT_SECRET: '12345678901234567890123456789012',
    CORS_ORIGINS: 'http://localhost:5173',
    AUTH_RATE_LIMIT_MAX: '2',
    // Windows are aligned to the wall clock, so a default 60 s window could roll over between two
    // of the requests below and hand the second half a fresh budget. An hour cannot.
    AUTH_RATE_LIMIT_WINDOW_SECONDS: '3600',
    RATE_LIMIT_STORE: 'database',
    TRUST_PROXY: 'true',
    TRUSTED_PROXY_CLIENT_IP_HEADER: 'x-forwarded-for',
    TRUSTED_PROXY_CLIENT_IP_POSITION: 'last',
  })
  const prisma = createPrisma(databaseUrl)
  const peerPrisma = createPrisma(databaseUrl)
  // Two apps over two connections: the closest a test gets to two serverless container instances
  // that share nothing but the database.
  const apps = [createApp({ env, prisma }), createApp({ env, prisma: peerPrisma })] as const
  const register = (forwardedFor: string, app = apps[0]) =>
    app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': forwardedFor },
      body: JSON.stringify({ email: 'invalid', password: 'short' }),
    })

  beforeEach(async () => {
    await prisma.rateLimitBucket.deleteMany()
  })

  afterAll(async () => {
    await Promise.all([prisma.$disconnect(), peerPrisma.$disconnect()])
  })

  test('two backend processes enforce one combined budget for one client', async () => {
    expect((await register('203.0.113.10')).status).toBe(400)
    expect((await register('203.0.113.10', apps[1])).status).toBe(400)

    const limited = await register('203.0.113.10')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeTruthy()
    expect((await register('203.0.113.10', apps[1])).status).toBe(429)
    // Another client is still on its own budget, on either process.
    expect((await register('203.0.113.11', apps[1])).status).toBe(400)
  })

  test('counts a spoofed X-Forwarded-For chain against the address the proxy appended', async () => {
    expect((await register('198.51.100.1, 203.0.113.20')).status).toBe(400)
    expect((await register('198.51.100.2, 203.0.113.20')).status).toBe(400)
    expect((await register('198.51.100.3, 203.0.113.20')).status).toBe(429)
  })

  test('counts every address of one IPv6 /64 against one budget', async () => {
    expect((await register('2001:db8:1:2::1')).status).toBe(400)
    expect((await register('2001:db8:1:2:8f3a:51c2:9b07:e4d1')).status).toBe(400)
    expect((await register('2001:db8:1:2::2')).status).toBe(429)
    // The next /64 belongs to another subscriber, with its own budget.
    expect((await register('2001:db8:1:3::1')).status).toBe(400)
  })

  test('counts an IPv4-mapped IPv6 address against its IPv4 address', async () => {
    expect((await register('203.0.113.5')).status).toBe(400)
    expect((await register('::ffff:203.0.113.5')).status).toBe(400)
    expect((await register('203.0.113.5')).status).toBe(429)
  })

  test('refuses to start when a trusted proxy has no client IP position', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL: databaseUrl,
        JWT_SECRET: '12345678901234567890123456789012',
        CORS_ORIGINS: 'http://localhost:5173',
        TRUST_PROXY: 'true',
        TRUSTED_PROXY_CLIENT_IP_HEADER: 'x-forwarded-for',
      }),
    ).toThrow('TRUSTED_PROXY_CLIENT_IP_POSITION is required when TRUST_PROXY=true')
  })

  test('auth:sessions:cleanup drops spent windows and keeps the one still counting', async () => {
    const store = createDatabaseRateLimitStore(prisma, 'auth')
    const now = Date.UTC(2026, 8, 12, 3, 0, 10)
    await store.consume('spent', 60, now - 70_000)
    await store.consume('live', 60, now)
    const log = spyOn(console, 'log').mockImplementation(() => {})

    try {
      await runBackgroundJob('auth:sessions:cleanup', { env, prisma } as BackendRuntime, new Date(now))
    } finally {
      log.mockRestore()
    }

    expect((await prisma.rateLimitBucket.findMany()).map((row) => row.key)).toEqual(['live'])
  })
})
