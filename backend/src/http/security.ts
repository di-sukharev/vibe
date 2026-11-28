import type { Context, Env, MiddlewareHandler } from 'hono'
import { getConnInfo } from 'hono/bun'
import { bodyLimit } from 'hono/body-limit'
import ipaddr from 'ipaddr.js'
import { isIP } from 'node:net'

import type { AppEnv } from '../env'
import { createMemoryRateLimitStore } from '../rate-limit/memory-store'
import type { RateLimitStoreFactory } from '../rate-limit/port'
import { errorResponse } from './errors'

type IngressSecurityOptions = {
  bodyLimitBytes: number
  rateLimitMax: number
  rateLimitWindowSeconds: number
  /** Builds the counter store for the budget. Defaults to a process-local one; see rate-limit/port.ts. */
  store?: RateLimitStoreFactory
  trustedProxy: AppEnv['TRUSTED_PROXY']
}

type FixedWindowRateLimitOptions<E extends Env> = {
  errorMessage: string
  key: (c: Context<E>) => string
  max: number
  /** Bound on the default memory store's table. Ignored when `store` is given. */
  maxTrackedKeys?: number
  now?: () => number
  /** Builds the counter store for the budget. Defaults to a process-local one; see rate-limit/port.ts. */
  store?: RateLimitStoreFactory
  windowSeconds: number
}

export function createIngressSecurity(options: IngressSecurityOptions): MiddlewareHandler[] {
  return [
    bodyLimit({
      maxSize: options.bodyLimitBytes,
      onError: (c) => c.json(errorResponse('PAYLOAD_TOO_LARGE', 'Request body is too large'), 413),
    }),
    createIngressRateLimit(options),
  ]
}

function createIngressRateLimit(options: IngressSecurityOptions): MiddlewareHandler {
  const rateLimit = createFixedWindowRateLimit({
    errorMessage: 'Too many requests',
    key: (c) => rateLimitKey(clientAddress(c, options.trustedProxy)),
    max: options.rateLimitMax,
    store: options.store,
    windowSeconds: options.rateLimitWindowSeconds,
  })

  return async (c, next) => {
    if (c.req.method === 'OPTIONS' || c.req.method === 'GET') {
      await next()
      return
    }

    return rateLimit(c, next)
  }
}

/**
 * Fixed-window limiting over whichever store the caller hands in. The store owns the counting
 * and the window; this owns the budget, the headers and the refusal. The default store is
 * process-local, which is the whole truth only while one process serves every request - see
 * rate-limit/port.ts for the shared one.
 */
export function createFixedWindowRateLimit<E extends Env>(
  options: FixedWindowRateLimitOptions<E>,
): MiddlewareHandler<E> {
  const store = options.store
    ? options.store({ max: options.max })
    : createMemoryRateLimitStore({ max: options.max, maxTrackedKeys: options.maxTrackedKeys })
  const now = options.now ?? Date.now

  return async (c, next) => {
    const currentTime = now()
    const { count, resetAt } = await store.consume(
      options.key(c),
      options.windowSeconds,
      currentTime,
    )

    c.header('RateLimit-Limit', String(options.max))
    c.header('RateLimit-Remaining', String(Math.max(0, options.max - count)))
    c.header('RateLimit-Reset', String(Math.ceil(resetAt / 1000)))

    if (count > options.max) {
      return rateLimited(c, options, resetAt, currentTime)
    }

    await next()
  }
}

export function clientAddress(c: Context, trustedProxy: AppEnv['TRUSTED_PROXY']) {
  if (trustedProxy) {
    const addresses = c.req
      .header(trustedProxy.clientIpHeader)
      ?.split(',')
      .map((address) => address.trim())
      .filter(Boolean)
    const forwardedAddress = trustedProxy.clientIpPosition === 'first'
      ? addresses?.[0]
      : addresses?.at(-1)
    if (forwardedAddress && isIP(forwardedAddress)) return forwardedAddress
  }

  try {
    return getConnInfo(c).remote.address || 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * One IPv6 subscriber holds at least a /64 and can rotate addresses inside it, so the whole /64
 * shares one budget. Bun's dual-stack socket reports an IPv4 client as an IPv4-mapped address,
 * such as `::ffff:203.0.113.5`. That client keeps the budget of its IPv4 address, because the /64
 * of a mapped address holds every IPv4 client.
 */
function rateLimitKey(address: string) {
  if (!ipaddr.isValid(address)) return address
  const ip = ipaddr.process(address)
  return ip.kind() === 'ipv4'
    ? ip.toString()
    : `${ipaddr.IPv6.networkAddressFromCIDR(`${ip}/64`)}/64`
}

function rateLimited<E extends Env>(
  c: Context<E>,
  options: FixedWindowRateLimitOptions<E>,
  resetAt: number,
  now: number,
) {
  c.header('RateLimit-Limit', String(options.max))
  c.header('RateLimit-Remaining', '0')
  c.header('RateLimit-Reset', String(Math.ceil(resetAt / 1000)))
  c.header('Retry-After', String(Math.max(1, Math.ceil((resetAt - now) / 1000))))
  return c.json(errorResponse('RATE_LIMITED', options.errorMessage), 429)
}
