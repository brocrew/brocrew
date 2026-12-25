import { afterEach, expect, it, vi } from 'vitest'
import html from '../../../../plugins/google/ui/index.html?raw'
import script from '../../../../plugins/google/ui/app.js?raw'
import css from '../../../../plugins/google/ui/style.css?raw'
import loadScript from '../../../../plugins/shared/ui/settings-load-state.js?raw'
import rpcScript from '../../../../plugins/shared/ui/rpc.js?raw'
import copyScript from '../../../../plugins/shared/ui/copy-text.js?raw'
import baseCss from '../../../../plugins/shared/ui/base.css?raw'

const cleanup: Array<() => void> = []
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
})

interface Account {
  email: string
  caps: string[]
  reconnect: boolean
}
const ALL = ['gmail-read', 'gmail-drafts', 'drive-read', 'drive-save']
const ANA = 'ana.example@gmail.com'
const STUDIO = 'ana@studio-example.org'
const OLD = 'old.example@gmail.com'
const SIGN_IN_LINK = 'https://accounts.example.test/auth?client_id=fictional&state=abc123'

async function settingsPage(
  accounts: Account[],
  signIn: { waiting: boolean; error: string | null; link?: string } = {
    waiting: false,
    error: null,
  },
  notice: string | null = null,
) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'width: 900px; height: 800px; border: 0'
  const fixture = `
    window.fixture = {
      requests: [],
      snapshot: { configRevision: 0, configured: true, notice: ${JSON.stringify(notice)}, signIn: ${JSON.stringify(signIn)}, accounts: ${JSON.stringify(accounts)} }
    }
    window.addEventListener('message', (event) => {
      const packet = event.data
      if (packet?.channel !== 'brocrew-plugin-ui:v1' || typeof packet.ok === 'boolean') return
      window.fixture.requests.push(packet)
      if (packet.method === 'proposeConfig' && packet.payload.action === 'copy-link' && !window.fixture.snapshot.signIn.waiting)
        window.fixture.snapshot.signIn = { waiting: true, error: null, link: ${JSON.stringify(SIGN_IN_LINK)} }
      if (packet.method === 'proposeConfig' && packet.payload.action === 'disconnect')
        window.fixture.snapshot.accounts = window.fixture.snapshot.accounts.filter((a) => a.email !== packet.payload.email)
      if (packet.method === 'read' && window.fixture.failReads)
        return window.postMessage({ channel: packet.channel, requestId: packet.requestId, ok: false, error: 'unavailable' }, location.origin)
      window.postMessage({ channel: packet.channel, requestId: packet.requestId, ok: true, data: packet.method === 'read' ? window.fixture.snapshot : {} }, location.origin)
    })
  `
  // Each stylesheet and script the page names is put inline, as the app's own view does.
  const inline: Record<string, string> = {
    'base.css': `<style>${baseCss}</style>`,
    'style.css': `<style>${css}</style>`,
    'rpc.js': `<script>${rpcScript}</script>`,
    'copy-text.js': `<script>${copyScript}</script>`,
    'settings-load-state.js': `<script>${loadScript}</script>`,
    'app.js': `<script>${fixture}</script><script>${script}</script>`,
  }
  const source = html.replace(
    /<(?:link|script)[^>]*(?:href|src)="([^"]+)"[^>]*>(?:<\/script>)?/g,
    (_tag, name: string) => {
      const piece = inline[name]
      if (piece === undefined)
        throw new Error(`The page names ${name}, which the test does not inline`)
      return piece
    },
  )
  // A blob page, not srcdoc: the page posts to its own origin, which srcdoc does not have.
  frame.src = URL.createObjectURL(new Blob([source], { type: 'text/html' }))
  cleanup.push(() => {
    frame.remove()
    URL.revokeObjectURL(frame.src)
  })
  await new Promise((loaded) => {
    frame.onload = loaded
    document.body.append(frame)
  })
  const doc = frame.contentDocument!
  await vi.waitFor(() => expect(doc.querySelector('#accounts')!.hasAttribute('hidden')).toBe(false))
  const fixtureState = (
    frame.contentWindow as unknown as {
      fixture: { requests: Array<{ method: string; payload: { action?: string; email?: string } }> }
    }
  ).fixture
  const text = (selector: string) =>
    doc.querySelector(selector)!.textContent!.replace(/\s+/g, ' ').trim()
  const rows = (selector: string) =>
    [...doc.querySelectorAll(`${selector} li`)].map((li) => li.querySelector('b')!.textContent)
  const press = (label: string, within: string) =>
    [...doc.querySelectorAll<HTMLButtonElement>(`${within} button`)]
      .find((b) => b.textContent === label)!
      .click()
  // The page copies by selecting its link and asking the document to copy; a headless runner has
  // no clipboard to read, so the assertion is the text selected at that moment.
  const copied: string[] = []
  let refuse = false
  doc.execCommand = (command: string) => {
    if (command !== 'copy' || refuse) return false
    copied.push((doc.activeElement as HTMLTextAreaElement).value)
    return true
  }
  const sent = () =>
    fixtureState.requests.filter((r) => r.method === 'proposeConfig').map((r) => r.payload)
  const failReads = () =>
    ((frame.contentWindow as unknown as { fixture: { failReads: boolean } }).fixture.failReads =
      true)
  const endSignIn = () =>
    Object.assign(
      (frame.contentWindow as unknown as { fixture: { snapshot: object } }).fixture.snapshot,
      { signIn: { waiting: false, error: null } },
    )
  return {
    doc,
    text,
    rows,
    press,
    sent,
    copied,
    refuseCopy: () => (refuse = true),
    failReads,
    endSignIn,
  }
}

const two: Account[] = [
  { email: ANA, caps: ALL, reconnect: false },
  { email: STUDIO, caps: ['gmail-read', 'drive-read'], reconnect: false },
]

it('shows each linked account and what it allows, with the button to add another', async () => {
  const p = await settingsPage(two)
  expect(p.text('#status')).toBe('2 linked')
  expect(p.rows('#list')).toEqual([ANA, STUDIO])
  expect(p.doc.querySelectorAll('#list li .who span')[0]!.textContent).toBe('Gmail · Drive')
  expect(p.doc.querySelectorAll('#list li .who span')[1]!.textContent).toBe(
    'Gmail (read only) · Drive (read only)',
  )
  expect(p.text('#connect')).toBe('Add another account')
  expect(p.doc.querySelector<HTMLElement>('#attention-section')!.hidden).toBe(true)
  expect(p.text('#help')).toContain('no tool for sending')
  expect(p.doc.documentElement.scrollWidth).toBeLessThanOrEqual(p.doc.documentElement.clientWidth)
})

it('asks before disconnecting, and only the confirmed Disconnect is sent', async () => {
  const p = await settingsPage(two)
  p.doc
    .querySelectorAll<HTMLButtonElement>('#list li')[1]!
    .querySelector<HTMLButtonElement>('button')!
    .click()
  expect(p.text('.ask p')).toBe(`Disconnect ${STUDIO}? Agents lose this account.`)
  expect(p.sent()).toEqual([])
  p.press('Cancel', '#list')
  expect(p.doc.querySelector('.ask')).toBeNull()
  p.doc
    .querySelectorAll<HTMLButtonElement>('#list li')[1]!
    .querySelector<HTMLButtonElement>('button')!
    .click()
  p.press('Disconnect', '#list .ask')
  await vi.waitFor(() => expect(p.sent()).toEqual([{ action: 'disconnect', email: STUDIO }]))
  await vi.waitFor(() => expect(p.rows('#list')).toEqual([ANA]))
  expect(p.text('#status')).toBe('1 linked')
})

it('asks again to connect an account Google ended, apart from the working ones', async () => {
  const p = await settingsPage([...two, { email: OLD, caps: ALL, reconnect: true }])
  expect(p.text('#status')).toBe('2 linked')
  expect(p.rows('#list')).toEqual([ANA, STUDIO])
  expect(p.rows('#attention')).toEqual([OLD])
  expect(p.text('#attention li .who span')).toBe('Google ended access. Connect it again.')
  p.press('Connect again', '#attention')
  await vi.waitFor(() => expect(p.sent()).toEqual([{ action: 'connect', email: OLD }]))
})

it('starts with one Connect button and says what is happening or went wrong', async () => {
  const p = await settingsPage([], { waiting: true, error: 'denied' })
  expect(p.text('#status')).toBe('No accounts linked.')
  expect(p.text('#help')).toBe(
    'Link a Google account. Agents can then read its Gmail and Drive, make drafts and save files.',
  )
  expect(p.text('#connect')).toBe('Connect account')
  expect(p.doc.querySelector<HTMLElement>('#waiting')!.hidden).toBe(false)
  expect(p.text('#problem')).toBe('Google was not connected.')
  p.press('Connect account', '#accounts')
  await vi.waitFor(() => expect(p.sent()).toEqual([{ action: 'connect' }]))
})

it('says plainly when Google did not confirm a Disconnect', async () => {
  const p = await settingsPage(two, { waiting: false, error: null }, 'unconfirmed')
  expect(p.text('#problem')).toContain('Google did not confirm')
})

it('has a Copy link beside Connect account that puts the sign-in link on the clipboard', async () => {
  const p = await settingsPage([])
  expect([...p.doc.querySelectorAll('.actions button')].map((b) => b.textContent)).toEqual([
    'Connect account',
    'Copy link',
  ])
  p.press('Copy link', '#accounts')
  await vi.waitFor(() => expect(p.copied).toEqual([SIGN_IN_LINK]))
  expect(p.sent()).toEqual([{ action: 'copy-link' }])
  expect(p.text('#copied')).toBe('Copied.')
  expect(p.doc.querySelector('textarea')).toBeNull()
})

it('says after Copy link that the person opens the link, and after Connect that the browser opens', async () => {
  const p = await settingsPage([])
  expect(p.text('#opens')).toBe('Your browser opens.')
  p.press('Copy link', '#accounts')
  await vi.waitFor(() => expect(p.text('#copied')).toBe('Copied.'))
  expect(p.text('#opens')).toBe('Open the link in a browser on this computer.')
  p.press('Connect account', '#accounts')
  expect(p.text('#opens')).toBe('Your browser opens.')
  p.press('Copy link', '#accounts')
  await vi.waitFor(() =>
    expect(p.text('#opens')).toBe('Open the link in a browser on this computer.'),
  )
  p.endSignIn()
  await vi.waitFor(() => expect(p.text('#opens')).toBe('Your browser opens.'), 4000)
})

it('copies the link of the sign-in already waiting, and says when it cannot copy', async () => {
  const p = await settingsPage([], { waiting: true, error: null, link: SIGN_IN_LINK })
  p.refuseCopy()
  p.press('Copy link', '#accounts')
  await vi.waitFor(() => expect(p.text('#copied')).toBe('Couldn’t copy it.'))
  expect(p.copied).toEqual([])
  expect(p.sent()).toEqual([{ action: 'copy-link' }])
})

it('copies nothing from an earlier read when the read after Copy link fails', async () => {
  const p = await settingsPage([], { waiting: true, error: null, link: SIGN_IN_LINK })
  p.failReads()
  p.press('Copy link', '#accounts')
  await vi.waitFor(() => expect(p.text('#copied')).toBe('Couldn’t copy it.'))
  expect(p.copied).toEqual([])
})
