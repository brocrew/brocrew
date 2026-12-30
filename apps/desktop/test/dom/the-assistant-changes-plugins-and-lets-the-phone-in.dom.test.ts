import { disposeRuntimeScreenFixture, installRuntimeScreenFixture } from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CHANGES } from '../../src/shared/asked-of-window'
import type { PhoneAccessState } from '../../src/shared/phone-access-setting'
import {
  READS_ALOUD,
  type PluginCard,
  type PluginsClient,
  type PluginSettingsReply,
  type PluginWindowReview,
} from '../../src/shared/plugin-settings'
import { askedScreen, change as asks, onAskedOfWindow, refused } from './asked-screen.fixture'
import { windowCleanup } from './harness'
import { settleFrames as settle } from './settle-dom'

const CONSENT = {
  reviewId: '00000000-0000-4000-8000-000000000001',
  displayedDetailsHash: 'b'.repeat(64),
}
// Stand-ins for main's QR code and the link in it.
const QR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='
const LINK = 'http://192.0.2.1:1/#fictional'

let cards: PluginCard[]
/** What the version to install changes against the installed one. */
let changes: PluginWindowReview['changes']
/** Holds back the answer to this kind of request until it is let go. */
let holds: { kind: string; until: Promise<void> } | undefined
let refuses: string | undefined

const request = vi.fn<PluginsClient['request']>(async (input): Promise<PluginSettingsReply> => {
  if (holds?.kind === input.kind) await holds.until
  if (input.kind === 'availability') return { ok: true, available: true }
  if (input.kind === refuses)
    return { ok: false, error: 'Plugin unavailable. Try again.', mutationFailure: 'network' }
  if (input.kind === 'prepare') return { ok: true, review: reviewOf(input.id, input.action) }
  if (input.kind === 'install' || input.kind === 'update')
    cards = cards.map((card) =>
      card.id === input.id
        ? {
            ...card,
            installed: true,
            state: 'Running',
            installedVersion: '1.0.2',
            updateVersion: undefined,
          }
        : card,
    )
  return { ok: true, cards }
})
function reviewOf(id: string, action: 'install' | 'update'): PluginWindowReview {
  const details = {
    version: '1.0.2',
    digest: 'a'.repeat(64),
    manifestSha256: 'c'.repeat(64),
    authors: ['fern-makers'],
    permissions: {
      description: 'Read fictional recipes.',
      resources: [{ id: 'recipes', label: 'Fictional recipes', read: true, write: false }],
    },
  }
  return {
    id,
    action,
    catalogueDigest: 'd'.repeat(64),
    consent: CONSENT,
    details,
    installed: action === 'update' ? { ...details, version: '1.0.1' } : null,
    changes,
  }
}
const sent = (kind: string) =>
  request.mock.calls.map(([input]) => input).filter((one) => one.kind === kind)

beforeEach(() => {
  installRuntimeScreenFixture()
  request.mockClear()
  holds = refuses = undefined
  changes = { authors: false, permissions: false }
  cards = [
    {
      id: 'fern',
      name: 'Fern',
      installed: true,
      state: 'Running',
      preparationRequired: true,
      installedVersion: '1.0.1',
      updateVersion: '1.0.2',
    },
    { id: 'maps', name: 'Maps', installed: false, state: 'Available', preparationRequired: true },
  ]
  window.api = {
    ...window.api,
    plugins: { request, onClosed: () => () => {} },
    onAskedOfWindow,
  }
})
const cleanUp = windowCleanup()
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await cleanUp()
})

const change = (kind: keyof typeof CHANGES, target = '') => asks(kind, { target })
/** Holds one kind of request; the answer lets it go. */
function hold(kind: string): () => void {
  let letGo = () => {}
  holds = { kind, until: new Promise((done) => (letGo = done)) }
  return letGo
}

it('updates a plugin that asks for nothing new in one go, where the person is', async () => {
  const m = await askedScreen()
  await expect(change('update-plugin', 'fern')).resolves.toEqual({
    done: true,
    says: 'Fern is updated to 1.0.2.',
  })
  expect(sent('update')).toEqual([{ kind: 'update', id: 'fern', consent: CONSENT }])
  expect(m.all('settings-screen')).toHaveLength(0)
})

it.each([
  ['new access', { authors: false, permissions: true }],
  ['a new publisher', { authors: true, permissions: false }],
])(
  'stops an update with %s at its review, and only the person’s press sends it',
  async (_, now) => {
    changes = now
    const m = await askedScreen()
    await expect(change('update-plugin', 'Fern')).resolves.toEqual(refused('not updated yet'))
    await settle()
    expect(sent('update')).toEqual([])
    expect(m.q('plugin-review-details').textContent).toContain('fern-makers')

    m.q('plugin-review-confirm').click()
    await expect
      .poll(() => sent('update'))
      .toEqual([{ kind: 'update', id: 'fern', consent: CONSENT }])
  },
)

it('gets a plugin ready to install, and only the person’s press installs it', async () => {
  const m = await askedScreen()
  await expect(change('install-plugin', 'Maps')).resolves.toEqual({
    done: true,
    says: expect.stringContaining('not installed yet'),
  })
  await settle()
  expect(sent('install')).toEqual([])
  expect(m.q('plugin-review-access').textContent).toContain('Fictional recipes')

  m.q('plugin-review-confirm').click()
  await expect
    .poll(() => sent('install'))
    .toEqual([{ kind: 'install', id: 'maps', consent: CONSENT }])
})

it('shows a plugin it got ready, though the person had filtered it out', async () => {
  cards = cards.map((card) => (card.id === 'fern' ? { ...card, kinds: [READS_ALOUD] } : card))
  const m = await askedScreen()
  m.q('rail-plugins').click()
  await expect.poll(() => m.all('plugin-card').length).toBe(2)
  m.q(`plugins-job-${READS_ALOUD}`).click()
  await expect.poll(() => m.all('plugin-card').length).toBe(1)
  await expect(change('install-plugin', 'Maps')).resolves.toMatchObject({ done: true })
  await expect.poll(() => m.all('plugin-card').length).toBe(2)
  await expect.poll(() => m.all('plugin-review-access').length).toBe(1)
})

it('leaves both to the person where nothing says what a plugin may reach', async () => {
  cards = cards.map((card) => ({ ...card, preparationRequired: undefined }))
  const m = await askedScreen()
  await expect(change('update-plugin', 'Fern')).resolves.toEqual(refused('not updated yet'))
  await expect(change('install-plugin', 'Maps')).resolves.toEqual({
    done: true,
    says: expect.not.stringContaining('may reach'),
  })
  await settle()
  expect([...sent('update'), ...sent('install')]).toEqual([])
  expect(m.all('plugin-update')).toHaveLength(1)
  expect(m.all('plugin-install')).toHaveLength(1)
})

it('finishes an update the person walks away from, and drops an install they do', async () => {
  const m = await askedScreen()
  m.q('rail-plugins').click()
  await expect.poll(() => m.all('plugin-card').length).toBe(2)
  const prepared = hold('prepare')
  const updating = change('update-plugin', 'Fern')
  await expect.poll(() => sent('prepare').length).toBe(1)
  m.q('rail-team').click()
  await expect.poll(() => m.all('plugins-section').length).toBe(0)
  prepared()
  await expect(updating).resolves.toMatchObject({ done: true })
  expect(sent('update')).toHaveLength(1)
  expect(sent('cancel-prepare')).toEqual([])

  const ready = hold('prepare')
  const installing = change('install-plugin', 'Maps')
  await expect.poll(() => sent('prepare').length).toBe(2)
  m.q('rail-team').click()
  await expect.poll(() => sent('cancel-prepare').length).toBe(1)
  ready()
  await expect(installing).resolves.toEqual(refused('cancelled'))
  expect(sent('install')).toEqual([])
})

it('opens the page a plugin is set up on, and changes nothing else while it is open', async () => {
  const m = await askedScreen()
  await expect(change('set-up-plugin', 'Fern')).resolves.toEqual({
    done: true,
    says: expect.stringContaining('The page of Fern is open'),
  })
  expect(m.all('plugin-configuration')).toHaveLength(1)
  expect(sent('configure')).toEqual([expect.objectContaining({ id: 'fern' })])
  await expect(change('update-plugin', 'Fern')).resolves.toEqual(refused('closes it with Done'))
  expect(sent('update')).toEqual([])
})

it('says why nothing was done', async () => {
  await askedScreen()
  await expect(change('update-plugin', 'Garden')).resolves.toEqual(
    refused('There is no plugin called Garden. There are: Fern, Maps.'),
  )
  await expect(change('update-plugin', 'Maps')).resolves.toEqual(refused('is not installed'))
  await expect(change('set-up-plugin', 'Maps')).resolves.toEqual(refused('is not installed'))
  await expect(change('install-plugin', 'Fern')).resolves.toEqual(refused('installed already'))
  refuses = 'update'
  await expect(change('update-plugin', 'Fern')).resolves.toEqual(refused("Couldn't update Fern."))
  cards = cards.map((card) => ({ ...card, updateVersion: undefined }))
  await expect(change('update-plugin', 'Fern')).resolves.toEqual(
    refused('no newer version of Fern than 1.0.1'),
  )
  expect(sent('install')).toEqual([])
})

it('lets the phone in, shows the code to the person and not to the assistant, and turns it off', async () => {
  let state: PhoneAccessState = { on: false }
  let tell: (next: PhoneAccessState) => void = () => {}
  const start = vi.fn(async () => state)
  const stop = vi.fn(async () => {
    state = { on: false }
    tell(state)
    return state
  })
  window.api = {
    ...window.api,
    phoneAccess: {
      read: async () => state,
      start,
      stop,
      onChanged: (listener) => {
        tell = listener
        return () => {}
      },
      onShow: () => () => {},
    },
  }
  const m = await askedScreen()
  await expect(change('start-phone-access')).resolves.toEqual(refused('did not start'))

  m.q('rail-team').click()
  start.mockImplementation(async () => {
    state = { on: true, qr: QR, link: LINK }
    tell(state)
    return state
  })
  const said = await change('start-phone-access')
  expect(said).toEqual({ done: true, says: expect.stringContaining('QR code is in Settings') })
  expect(JSON.stringify(said)).not.toMatch(/192\.0\.2\.1|fictional|base64/)
  await expect.poll(() => m.all('phone-access-qr').length).toBe(1)

  await expect(change('stop-phone-access')).resolves.toEqual({
    done: true,
    says: expect.stringContaining('Phone access is off'),
  })
  await expect.poll(() => m.all('phone-access-qr').length).toBe(0)
  await expect(change('stop-phone-access')).resolves.toEqual(refused('off already'))
  expect(stop).toHaveBeenCalledTimes(1)
})

it('says that phone access is not there where it does not exist', async () => {
  const m = await askedScreen()
  await expect(change('start-phone-access')).resolves.toEqual(refused('not available'))
  await expect(change('stop-phone-access')).resolves.toEqual(refused('not available'))
  expect(m.all('settings-screen')).toHaveLength(0)
})
