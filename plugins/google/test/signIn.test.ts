import fs from 'node:fs'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { ALL_SCOPES, FakeGoogle, GMAIL_SCOPES } from './fakeGoogle.js'
import { ANA, STUDIO, adminToken, boot, mcpToken } from './harness.js'

const ALL = ['gmail-read', 'gmail-drafts', 'drive-read', 'drive-save']
const link = async (f: Awaited<ReturnType<typeof boot>>, email: string, more = {}) => {
  f.visits.push({ email, ...more })
  expect(await f.apply({ action: 'connect' })).toEqual({ status: 200, body: { applied: true } })
  await f.settled()
}

it('links an account through the browser, with the full sign-in asked of Google', async () => {
  const f = await boot()
  await link(f, ANA)
  expect(f.google.authRequests).toHaveLength(1)
  const asked = f.google.authRequests[0]
  expect(asked).toMatchObject({
    client_id: f.google.client.id,
    response_type: 'code',
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
  })
  expect(asked.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
  expect(asked.scope.split(' ').sort()).toEqual(ALL_SCOPES.split(' ').sort())
  expect(await f.view()).toEqual({
    configured: true,
    signIn: { waiting: false, error: null },
    accounts: [{ email: ANA, caps: ALL, reconnect: false }],
    notice: null,
  })
  const stored = path.join(f.config.home, 'accounts.json')
  expect(JSON.parse(fs.readFileSync(stored, 'utf8'))).toMatchObject([
    { email: ANA, reconnect: false },
  ])
  if (process.platform !== 'win32') expect(fs.statSync(stored).mode & 0o777).toBe(0o600)
  expect(await f.call('list_accounts')).toEqual({
    accounts: [{ account: ANA, can: ALL }],
  })
})

it('links several accounts, and keeps them across a restart', async () => {
  const first = await boot()
  await link(first, ANA)
  await link(first, STUDIO)
  expect((await first.view()).accounts.map((one: { email: string }) => one.email)).toEqual([
    ANA,
    STUDIO,
  ])
  await first.stop()
  const again = await boot({ google: first.google, home: first.config.home })
  expect((await again.call('list_accounts')).accounts).toHaveLength(2)
})

it('works with what the person left ticked at Google, and names what they did not', async () => {
  const f = await boot()
  const reads = ['gmail.readonly', 'drive.readonly'].map(
    (one) => `https://www.googleapis.com/auth/${one}`,
  )
  await link(f, ANA, { scope: ['openid', 'email', ...reads].join(' ') })
  expect((await f.view()).accounts).toEqual([
    { email: ANA, caps: ['gmail-read', 'drive-read'], reconnect: false },
  ])
  expect((await f.call('gmail_labels')).labels).toHaveLength(2)
  expect((await f.call('drive_list')).files).toEqual([])
  const again = 'can connect it again in Settings → Plugins → Google.'
  expect(
    await f.refused('gmail_create_draft', { to: ['a@example.invalid'], subject: 's', body: 'b' }),
  ).toBe(`${ANA} did not allow Gmail drafts. The person ${again}`)
  expect(await f.refused('drive_create_folder', { name: 'x' })).toBe(
    `${ANA} did not allow saving to Drive. The person ${again}`,
  )
  const drafts = await boot()
  await link(drafts, STUDIO, { scope: ['openid', 'email', GMAIL_SCOPES[1]].join(' ') })
  expect(await drafts.refused('gmail_labels')).toBe(
    `${STUDIO} did not allow reading Gmail. The person ${again}`,
  )
  expect(
    (
      await drafts.call('gmail_create_draft', {
        to: ['a@example.invalid'],
        subject: 's',
        body: 'b',
      })
    ).id,
  ).toBeTruthy()
})

it.each([
  ['the person says no', { error: 'access_denied' }, 'denied'],
  ['Google returns another error', { error: 'server_error' }, 'failed'],
  ['nothing is ticked', { scope: 'openid email' }, 'denied'],
  ['Google gives no refresh token', { refresh: false }, 'failed'],
])('links nothing when %s', async (_name, visit, error) => {
  const f = await boot()
  await link(f, ANA, visit)
  expect(await f.view()).toMatchObject({ signIn: { waiting: false, error }, accounts: [] })
  expect(fs.existsSync(path.join(f.config.home, 'accounts.json'))).toBe(false)
})

it('ignores a visit with the wrong state, and gives up after its time', async () => {
  const f = await boot({ deps: { signInTimeoutMs: 300 } })
  f.visits.push({ email: ANA, wrongState: true })
  await f.apply({ action: 'connect' })
  expect((await f.view()).signIn.waiting).toBe(true)
  await f.settled()
  expect(await f.view()).toMatchObject({
    signIn: { waiting: false, error: 'timeout' },
    accounts: [],
  })
  expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(0)
})

it('links with only a client id when Google does not ask for the secret', async () => {
  const google = new FakeGoogle()
  google.secretRequired = false
  const f = await boot({ google, deps: { client: { id: google.client.id, secret: '' } } })
  await link(f, ANA)
  expect((await f.view()).accounts).toHaveLength(1)
})

it('is not set up in a build without the Google client, and opens no browser', async () => {
  const f = await boot({ deps: { client: { id: '', secret: 'unused' } } })
  await f.apply({ action: 'connect' })
  expect(await f.view()).toMatchObject({
    configured: false,
    signIn: { waiting: false, error: 'not-set-up' },
  })
  expect(f.opened).toEqual([])
})

it('fails, and says so, when the browser cannot be opened', async () => {
  const f = await boot({
    deps: {
      openBrowser: async () => {
        throw new Error('no browser')
      },
    },
  })
  await f.apply({ action: 'connect' })
  expect((await f.view()).signIn).toEqual({ waiting: false, error: 'failed' })
})

it('lets a second Connect replace one still waiting; the first listener is gone', async () => {
  const f = await boot()
  f.visits.push({ email: ANA, stay: true })
  await f.apply({ action: 'connect' })
  const stale = new URL(f.opened[0]).searchParams.get('redirect_uri')!
  await link(f, STUDIO)
  await expect(fetch(stale)).rejects.toThrow()
  expect((await f.view()).accounts.map((one: { email: string }) => one.email)).toEqual([STUDIO])
})

it('connects an account again in place, naming it to Google', async () => {
  const f = await boot({ linked: [{ email: ANA }] })
  f.google.endAccess(ANA)
  expect(await f.refused('gmail_labels')).toContain('needs to be connected again')
  expect((await f.view()).accounts).toEqual([{ email: ANA, caps: ALL, reconnect: true }])
  f.visits.push({ email: ANA })
  await f.apply({ action: 'connect', email: ANA })
  await f.settled()
  expect(f.google.authRequests[0].login_hint).toBe(ANA)
  expect((await f.view()).accounts).toEqual([{ email: ANA, caps: ALL, reconnect: false }])
  expect((await f.call('gmail_labels')).labels).toHaveLength(2)
})

it('disconnects an account at Google and here; agents lose it at once', async () => {
  const f = await boot({ linked: [{ email: ANA }, { email: STUDIO }] })
  const token = JSON.parse(fs.readFileSync(path.join(f.config.home, 'accounts.json'), 'utf8'))[0]
    .refreshToken
  expect(await f.apply({ action: 'disconnect', email: ANA })).toEqual({
    status: 200,
    body: { applied: true },
  })
  expect(f.google.revoked).toEqual([token])
  expect(
    (await f.call('list_accounts')).accounts.map((one: { account: string }) => one.account),
  ).toEqual([STUDIO])
  expect((await f.apply({ action: 'disconnect', email: ANA })).status).toBe(400)
})

it('still disconnects when Google cannot be told', async () => {
  const f = await boot({ linked: [{ email: ANA }] })
  f.google.revokeStatus = 500
  expect((await f.apply({ action: 'disconnect', email: ANA })).status).toBe(200)
  expect((await f.view()).accounts).toEqual([])
})

it('refuses malformed changes, other tokens and browser origins', async () => {
  const f = await boot({ linked: [{ email: ANA }] })
  for (const payload of [
    {},
    { action: 'unknown' },
    { action: 'disconnect' },
    { action: 'connect', email: 5 },
    { action: 'connect', other: true },
    { action: 'disconnect', email: 'x'.repeat(400) },
  ])
    expect((await f.apply(payload)).status, JSON.stringify(payload)).toBe(400)
  expect(
    (
      await f.request('/v1/configuration', adminToken, {
        payload: { action: 'connect' },
        configRevision: -1,
      })
    ).status,
  ).toBe(400)
  expect((await f.request('/v1/configuration')).status).toBe(401)
  expect((await f.request('/v1/configuration', mcpToken)).status).toBe(401)
  expect((await f.request('/mcp', adminToken, {})).status).toBe(401)
  expect(
    (await f.request('/v1/configuration', adminToken, undefined, 'https://fictional.invalid'))
      .status,
  ).toBe(403)
  expect((await f.view()).accounts).toHaveLength(1)
})

it('ends every link at Google before the plugin is removed', async () => {
  const f = await boot({ linked: [{ email: ANA }, { email: STUDIO }] })
  expect(await f.request('/v1/before-remove', adminToken, {})).toEqual({
    status: 200,
    body: { notice: null },
  })
  expect(f.google.revoked).toHaveLength(2)
  f.google.revokeStatus = 500
  const bad = await f.request('/v1/before-remove', adminToken, {})
  expect(bad.body.notice).toContain('third-party access')
})

it('links nothing from a code exchange that finishes after Connect was pressed again', async () => {
  const f = await boot()
  let release!: () => void
  f.google.hold = new Promise<void>((resolve) => (release = resolve))
  f.visits.push({ email: ANA })
  await f.apply({ action: 'connect' })
  await vi.waitFor(() => expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(1))
  f.google.hold = null
  await link(f, STUDIO)
  release()
  await f.settled()
  expect((await f.view()).accounts.map((one: { email: string }) => one.email)).toEqual([STUDIO])
})

it('keeps a replacing sign-in of the same account usable when the old one answers late', async () => {
  const f = await boot()
  let release!: () => void
  f.google.hold = new Promise<void>((resolve) => (release = resolve))
  f.visits.push({ email: ANA })
  await f.apply({ action: 'connect' })
  await vi.waitFor(() => expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(1))
  f.google.hold = null
  await link(f, ANA)
  release()
  await f.settled()
  // The late answer was discarded, and nothing was revoked: Google would end the new link too.
  expect(f.google.revoked).toEqual([])
  expect((await f.view()).accounts).toHaveLength(1)
  expect((await f.call('gmail_labels')).labels).toHaveLength(2)
})

it.each([
  ['Google is still answering when removal comes', false],
  ['Google answers by aborting, as a real request does', true],
])('says Google may still list BroCrew when removal comes while %s', async (_name, aware) => {
  const f = await boot()
  f.google.abortAware = aware
  let release!: () => void
  f.google.hold = new Promise<void>((resolve) => (release = resolve))
  f.visits.push({ email: ANA })
  await f.apply({ action: 'connect' })
  await vi.waitFor(() => expect(f.google.count('POST https://oauth2.googleapis.com/token')).toBe(1))
  const reply = await f.request('/v1/before-remove', adminToken, {})
  expect(reply.body.notice).toContain('third-party access')
  release()
  await f.settled()
  expect((await f.view()).accounts).toEqual([])
})

it('keeps saying so after the cut-short sign-in is long gone: timeout, or Connect again', async () => {
  const timedOut = await boot({ deps: { signInTimeoutMs: 200 } })
  timedOut.google.abortAware = true
  timedOut.google.hold = new Promise<void>(() => {})
  timedOut.visits.push({ email: ANA })
  await timedOut.apply({ action: 'connect' })
  await timedOut.settled()
  expect((await timedOut.view()).signIn.error).toBe('timeout')
  const first = await timedOut.request('/v1/before-remove', adminToken, {})
  expect(first.body.notice).toContain('third-party access')

  const replaced = await boot()
  replaced.google.abortAware = true
  replaced.google.hold = new Promise<void>(() => {})
  replaced.visits.push({ email: ANA })
  await replaced.apply({ action: 'connect' })
  await vi.waitFor(() =>
    expect(replaced.google.count('POST https://oauth2.googleapis.com/token')).toBe(1),
  )
  replaced.google.hold = null
  await link(replaced, STUDIO)
  const second = await replaced.request('/v1/before-remove', adminToken, {})
  expect(second.body.notice).toContain('third-party access')
})

it('says nothing needs checking when no sign-in was cut short', async () => {
  const f = await boot()
  await link(f, ANA)
  f.google.revokeStatus = 200
  expect((await f.request('/v1/before-remove', adminToken, {})).body.notice).toBeNull()
})

it('counts a revoke as done only when Google says so, or says it no longer knows the token', async () => {
  const f = await boot({ linked: [{ email: ANA }] })
  f.google.revokeStatus = 400
  expect((await f.request('/v1/before-remove', adminToken, {})).body.notice).toBeNull()
  f.google.revokeError = 'invalid_request'
  expect((await f.request('/v1/before-remove', adminToken, {})).body.notice).toContain(
    'third-party access',
  )
})

it('tells the person when Google could not confirm a Disconnect, until the next change', async () => {
  const f = await boot({ linked: [{ email: ANA }, { email: STUDIO }] })
  f.google.revokeStatus = 500
  await f.apply({ action: 'disconnect', email: ANA })
  expect((await f.view()).notice).toBe('unconfirmed')
  f.google.revokeStatus = 200
  await f.apply({ action: 'disconnect', email: STUDIO })
  expect((await f.view()).notice).toBeNull()
})

it('copies the address of the sign-in Connect is waiting on, and starts no second one', async () => {
  const f = await boot()
  f.visits.push({ email: ANA, stay: true })
  await f.apply({ action: 'connect' })
  expect(f.opened).toHaveLength(1)
  expect(await f.apply({ action: 'copy-link' })).toEqual({ status: 200, body: { applied: true } })
  expect((await f.view()).signIn).toEqual({ waiting: true, error: null, link: f.opened[0] })
  expect(f.opened).toHaveLength(1)
})

it('copies an address without opening a browser, and signs in where the person pastes it', async () => {
  const f = await boot()
  await f.apply({ action: 'copy-link' })
  const { signIn } = await f.view()
  expect(signIn.waiting).toBe(true)
  expect(f.opened).toEqual([])
  const asked = Object.fromEntries(new URL(signIn.link).searchParams)
  expect(asked.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
  f.visits.push({ email: ANA })
  await f.browse(signIn.link)
  await f.settled()
  expect(f.google.authRequests[0]).toMatchObject({
    client_id: f.google.client.id,
    prompt: 'consent',
  })
  expect((await f.view()).accounts.map((one: { email: string }) => one.email)).toEqual([ANA])
  expect((await f.view()).signIn).toEqual({ waiting: false, error: null })
})

it('has no address to copy where sign-in is not set up', async () => {
  const f = await boot({ deps: { client: { id: '', secret: 'unused' } } })
  await f.apply({ action: 'copy-link' })
  expect((await f.view()).signIn).toEqual({ waiting: false, error: 'not-set-up' })
})
