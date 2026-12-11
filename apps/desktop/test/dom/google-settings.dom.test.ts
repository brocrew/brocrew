import { afterEach, expect, it, vi } from 'vitest'
import html from '../../../../plugins/google/ui/index.html?raw'
import script from '../../../../plugins/google/ui/app.js?raw'
import css from '../../../../plugins/google/ui/style.css?raw'
import loadScript from '../../../../plugins/shared/ui/settings-load-state.js?raw'
import rpcScript from '../../../../plugins/shared/ui/rpc.js?raw'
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

async function settingsPage(
  accounts: Account[],
  signIn = { waiting: false, error: null as string | null },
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
      if (packet.method === 'proposeConfig' && packet.payload.action === 'disconnect')
        window.fixture.snapshot.accounts = window.fixture.snapshot.accounts.filter((a) => a.email !== packet.payload.email)
      window.postMessage({ channel: packet.channel, requestId: packet.requestId, ok: true, data: packet.method === 'read' ? window.fixture.snapshot : {} }, location.origin)
    })
  `
  // Each stylesheet and script the page names is put inline, as the app's own view does.
  const inline: Record<string, string> = {
    'base.css': `<style>${baseCss}</style>`,
    'style.css': `<style>${css}</style>`,
    'rpc.js': `<script>${rpcScript}</script>`,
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
  const sent = () =>
    fixtureState.requests.filter((r) => r.method === 'proposeConfig').map((r) => r.payload)
  return { doc, text, rows, press, sent }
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
  expect(p.text('#help')).toContain('never send')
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
  expect(p.text('#help')).toBe('Link a Google account. Agents then use its Gmail drafts and Drive.')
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
