import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { FakeGoogle } from './fakeGoogle.js'
import { ANA, STUDIO, boot, temporary } from './harness.js'

const ALL = ['gmail-read', 'gmail-drafts', 'drive-read', 'drive-save']
const LINK = 'in Settings → Plugins → Google'

it('says there is no account, and how to link one', async () => {
  const f = await boot()
  expect(await f.refused('gmail_labels')).toBe(
    `No Google account is linked. The person can link one ${LINK}.`,
  )
  expect(await f.call('list_accounts')).toEqual({ accounts: [] })
})

it('uses the only account without being told, and asks which when there are several', async () => {
  const one = await boot({ linked: [{ email: ANA }] })
  expect((await one.call('gmail_labels')).labels).toHaveLength(2)
  const two = await boot({ linked: [{ email: ANA }, { email: STUDIO }] })
  expect(await two.refused('gmail_labels')).toBe(
    `Several Google accounts are linked. Say which with "account": ${ANA}, ${STUDIO}.`,
  )
  expect((await two.call('gmail_labels', { account: STUDIO.toUpperCase() })).labels).toHaveLength(2)
  expect(await two.refused('gmail_labels', { account: 'x@example.invalid' })).toBe(
    `x@example.invalid is not linked. Linked: ${ANA}, ${STUDIO}.`,
  )
})

it('keeps each account to its own mail', async () => {
  const f = await boot({ linked: [{ email: ANA }, { email: STUDIO }] })
  f.google.box(STUDIO).messages.push({
    id: 's1',
    threadId: 'ts1',
    labelIds: [],
    snippet: 'studio',
    headers: { Subject: 'Studio only' },
  })
  expect((await f.call('gmail_search', { account: ANA })).messages).toEqual([])
  expect((await f.call('gmail_search', { account: STUDIO })).messages).toHaveLength(1)
})

it('refreshes an access token once for calls made together, and again when Google ends it', async () => {
  const f = await boot({ linked: [{ email: ANA }] })
  await Promise.all([f.call('gmail_labels'), f.call('gmail_labels'), f.call('gmail_labels')])
  expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(1)
  await f.call('gmail_labels')
  expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(1)
  f.google.now += 3_600_000
  await f.call('gmail_labels')
  expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(2)
  // Google ends the token early: the call is retried once with a fresh one.
  f.google.expireAccessTokens()
  expect((await f.call('gmail_labels')).labels).toHaveLength(2)
  expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(3)
})

it('marks an account for reconnecting when Google ended its access, and the others go on', async () => {
  const f = await boot({ linked: [{ email: ANA }, { email: STUDIO }] })
  f.google.endAccess(ANA)
  expect(await f.refused('gmail_labels', { account: ANA })).toBe(
    `${ANA} needs to be connected again. The person can do it ${LINK}.`,
  )
  expect(await f.refused('gmail_labels', { account: ANA })).toContain('needs to be connected again')
  expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(1)
  expect((await f.call('gmail_labels', { account: STUDIO })).labels).toHaveLength(2)
  expect(await f.call('list_accounts')).toEqual({
    accounts: [
      { account: ANA, can: [], needsReconnect: true },
      { account: STUDIO, can: ALL },
    ],
  })
  // Still linked, never dropped: the file keeps it.
  expect(
    JSON.parse(fs.readFileSync(path.join(f.config.home, 'accounts.json'), 'utf8')),
  ).toHaveLength(2)
})

it('keeps an account linked when Google refuses a refresh for another reason', async () => {
  const f = await boot({ linked: [{ email: ANA }] })
  f.google.tokenFailure = 'temporarily_unavailable'
  expect(await f.refused('gmail_labels')).toBe('Google refused (400): temporarily_unavailable')
  expect((await f.view()).accounts[0].reconnect).toBe(false)
})

it('sets a damaged accounts file aside and tells the person, instead of overwriting it', async () => {
  const f = await boot()
  const file = path.join(f.config.home, 'accounts.json')
  await f.stop()
  fs.writeFileSync(file, '{"half": ')
  const again = await boot({ google: f.google, home: f.config.home })
  expect(await again.call('list_accounts')).toEqual({ accounts: [] })
  expect((await again.view()).notice).toBe('damaged')
  const aside = fs
    .readdirSync(f.config.home)
    .filter((name) => name.startsWith('accounts.json.damaged-'))
  expect(aside).toHaveLength(1)
  expect(fs.readFileSync(path.join(f.config.home, aside[0]), 'utf8')).toBe('{"half": ')
})

it('does not start, and leaves the file alone, when the accounts file cannot be read', async () => {
  const home = temporary()
  fs.mkdirSync(path.join(home, 'accounts.json'))
  await expect(boot({ home })).rejects.toThrow()
  expect(fs.statSync(path.join(home, 'accounts.json')).isDirectory()).toBe(true)
})

it('gives the status and Google’s own reason when Google is busy, not a made-up line', async () => {
  const google = new FakeGoogle()
  const busy = async (input: string | URL | Request, init?: RequestInit) =>
    String(input).includes('/labels')
      ? new Response(JSON.stringify({ error: { message: 'Rate Limit Exceeded' } }), { status: 429 })
      : google.fetch(input, init)
  const f = await boot({ google, linked: [{ email: ANA }], deps: { fetch: busy as typeof fetch } })
  expect(await f.refused('gmail_labels')).toBe('Google refused (429): Rate Limit Exceeded')
})

it.each([
  ['fetch failed', 'Google could not be reached.'],
  ['TimeoutError', 'Google did not answer in time.'],
])('says that no answer came, and whether something may have been done: %s', async (how, says) => {
  const google = new FakeGoogle()
  let down: 'all' | 'after the sign-in' | undefined
  const failing = async (input: string | URL | Request, init?: RequestInit) => {
    if (down === 'all' || (down && !String(input).includes('/token')))
      throw how === 'TimeoutError' ? new DOMException('late', how) : new TypeError(how)
    return google.fetch(input, init)
  }
  const f = await boot({
    google,
    linked: [{ email: ANA }],
    deps: { fetch: failing as typeof fetch },
  })
  const draft = { to: ['ines@example.org'], subject: 'Boats', body: 'Hello' }
  const tryAgain = `${says} Try again in a minute; if it stays like this, the person can check the internet connection.`
  // Nothing was sent to Gmail when not even the sign-in answered.
  down = 'all'
  expect(await f.refused('gmail_create_draft', draft)).toBe(tryAgain)
  down = 'after the sign-in'
  expect(await f.refused('gmail_labels')).toBe(tryAgain)
  expect(await f.refused('gmail_create_draft', draft)).toBe(
    `${says} It isn't known whether this was done; check before you do it again.`,
  )
})

it('says the same when an answer breaks off in the middle', async () => {
  const google = new FakeGoogle()
  let cut = false
  const half = async (input: string | URL | Request, init?: RequestInit) => {
    if (!cut || String(input).includes('/token')) return google.fetch(input, init)
    const body = new ReadableStream({
      start(answer) {
        answer.enqueue(new TextEncoder().encode('{"id":'))
      },
      pull(answer) {
        answer.error(new TypeError('terminated'))
      },
    })
    return new Response(body, { status: 200 })
  }
  const f = await boot({ google, linked: [{ email: ANA }], deps: { fetch: half as typeof fetch } })
  cut = true
  expect(await f.refused('gmail_labels')).toMatch(/^Google could not be reached\. Try again/)
  expect(
    await f.refused('gmail_create_draft', {
      to: ['ines@example.org'],
      subject: 'Boats',
      body: 'Hello',
    }),
  ).toMatch(/^Google could not be reached\. It isn't known whether this was done;/)
})

it('does not blame the connection for another failure', async () => {
  const google = new FakeGoogle()
  let broken = false
  const failing = async (input: string | URL | Request, init?: RequestInit) => {
    if (broken) throw new Error('EIO: i/o error, read')
    return google.fetch(input, init)
  }
  const f = await boot({
    google,
    linked: [{ email: ANA }],
    deps: { fetch: failing as typeof fetch },
  })
  broken = true
  expect(await f.refused('gmail_labels')).toBe('EIO: i/o error, read')
})
