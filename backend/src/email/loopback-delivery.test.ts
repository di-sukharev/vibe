import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import type { PostboxEmailConfig, ResendEmailConfig } from './config'
import { createPostboxDelivery } from './postbox-delivery'
import { createResendDelivery } from './resend-delivery'

/**
 * Both drivers against a real HTTP server, over the real global `fetch`.
 *
 * This checks the request without a provider account: a wrong
 * method, a header the runtime strips, or a body that never reaches the wire shows up here. It is
 * the cheapest possible check on the one thing the live suites would otherwise own alone.
 *
 * Not a `*.live.test.ts`: it starts its own server on an ephemeral port and needs nothing
 * installed, so it belongs in the local integration run.
 */

type CapturedRequest = { method: string; path: string; headers: Record<string, string>; body: string }

let server: ReturnType<typeof Bun.serve>
let received: CapturedRequest[] = []
let reply = () => Response.json({ MessageId: 'loopback-id', id: 'loopback-id' })

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      received.push({
        method: request.method,
        path: url.pathname,
        headers: Object.fromEntries(request.headers.entries()),
        body: await request.text(),
      })

      return reply()
    },
  })
})

afterAll(() => {
  server.stop(true)
})

beforeEach(() => {
  received = []
  reply = () => Response.json({ MessageId: 'loopback-id', id: 'loopback-id' })
})

function endpoint() {
  return `http://127.0.0.1:${server.port}`
}

function postboxConfig(): PostboxEmailConfig {
  return {
    driver: 'postbox',
    endpoint: endpoint(),
    region: 'ru-central1',
    accessKeyId: 'YCAJEtest',
    secretAccessKey: 'YCPtest',
    from: 'Example <no-reply@example.com>',
    requestTimeoutMs: 5_000,
  }
}

function sendThroughPostbox() {
  return createPostboxDelivery(postboxConfig()).send(
    { to: 'user@example.com', subject: 'Reset', text: 'link' },
    { signal: AbortSignal.timeout(10_000) },
  )
}

describe('the runtime sends what the driver built', () => {
  test('Postbox: the signed headers survive the real fetch, host included', async () => {
    await sendThroughPostbox()

    const request = received[0]!
    expect({ method: request.method, path: request.path }).toEqual({
      method: 'POST',
      path: '/v2/email/outbound-emails',
    })
    // The signature covers `host`, so the value that arrives has to be the value that was signed.
    // A runtime that rewrote or dropped it would make every live send fail with a signature error.
    const signedHeaders = /SignedHeaders=([^,]*)/.exec(request.headers.authorization!)?.[1]!.split(';')
    expect(signedHeaders).toContain('host')
    expect(request.headers.host).toBe(`127.0.0.1:${server.port}`)
    expect(request.headers['x-amz-content-sha256']).toBe(
      new Bun.CryptoHasher('sha256').update(request.body).digest('hex'),
    )
    expect(JSON.parse(request.body)).toMatchObject({
      Destination: { ToAddresses: ['user@example.com'] },
      Content: { Simple: { Subject: { Charset: 'UTF-8' }, Body: { Text: { Charset: 'UTF-8' } } } },
    })
  })

  test('Resend: the bearer token and the body reach the wire', async () => {
    const config: ResendEmailConfig = {
      driver: 'resend',
      endpoint: endpoint(),
      apiKey: 'test-api-key',
      from: 'no-reply@example.com',
      requestTimeoutMs: 5_000,
    }

    await createResendDelivery(config).send(
      { to: 'user@example.com', subject: 'Reset', text: 'link' },
      { signal: AbortSignal.timeout(10_000) },
    )

    const request = received[0]!
    expect({ method: request.method, path: request.path }).toEqual({ method: 'POST', path: '/emails' })
    expect(request.headers.authorization).toBe('Bearer test-api-key')
    expect(request.headers['content-type']).toBe('application/json')
    expect(JSON.parse(request.body)).toMatchObject({ to: 'user@example.com', text: 'link' })
  })
})

describe('a Postbox 400 is classified by its error code', () => {
  // Postbox answers SESv2 errors as `{ "Code": "<name>", "message": "<text>" }`.
  const rejectWith = (code: string) => {
    reply = () => Response.json({ Code: code, message: 'Rejected for user@example.com' }, { status: 400 })
  }

  test.each([
    'ThrottlingException',
    'LimitExceededException',
    'SendingPausedException',
    'TooManyRequestsException',
    'MailFromDomainNotVerifiedException',
    'AccountSuspendedException',
  ])('%s is transient', async (code) => {
    rejectWith(code)

    await expect(sendThroughPostbox()).rejects.toMatchObject({
      kind: 'transient',
      details: { code, status: 400 },
    })
  })

  test('any other code is permanent', async () => {
    rejectWith('MessageRejected')

    await expect(sendThroughPostbox()).rejects.toMatchObject({
      kind: 'permanent',
      message: 'Postbox rejected the message with 400 (MessageRejected)',
    })
  })
})
