import { afterEach, expect, it, vi } from 'vitest'
import page from '../../../../plugins/elevenlabs/ui/index.html?raw'
import app from '../../../../plugins/elevenlabs/ui/app.js?raw'
import styles from '../../../../plugins/elevenlabs/ui/style.css?raw'
import base from '../../../../plugins/shared/ui/base.css?raw'
import settings from '../../../../plugins/shared/ui/settings.css?raw'
import loadState from '../../../../plugins/shared/ui/settings-load-state.js?raw'
import rpc from '../../../../plugins/shared/ui/rpc.js?raw'
import voiceStyles from '../../../../plugins/shared/ui/voices.css?raw'
import voices from '../../../../plugins/shared/ui/voices.js?raw'

const frames = new Map<HTMLIFrameElement, string>()
afterEach(() => {
  for (const [frame, url] of frames) {
    frame.remove()
    URL.revokeObjectURL(url)
  }
  frames.clear()
})

function fixture() {
  const snapshot = {
    configRevision: 0,
    keySaved: false,
    keyResult: null as string | null,
    intro: { enabled: false, template: '{agent-name} is talking' },
    assignments: [
      {
        slug: 'lark',
        name: 'Lark',
        voiceId: 'fixture-voice',
        voiceName: 'Fixture Voice',
        speed: 1.1,
      },
    ],
    voices: [] as Array<{ id: string; name: string; detail: string }>,
    voicesState: 'none',
    keyMissing: '',
    voicesProblem: '',
    balance: null as { plan: string; used: number; limit: number } | null,
    balanceNote: null as string | null,
    balanceMissing: '',
    permissions: ['text_to_speech', 'voices_read', 'user_read'],
    previewResult: '',
  }
  const submitted: Array<Record<string, unknown>> = []
  let reads = 0
  let lastKey = ''
  let opening = false
  window.addEventListener('message', (event) => {
    const { channel, requestId, method, payload } = event.data ?? {}
    if (channel !== 'brocrew-plugin-ui:v1' || (method !== 'read' && method !== 'proposeConfig'))
      return
    // As the app does, one change at a time: another while the browser opens is refused.
    if (method === 'proposeConfig' && (opening || payload.action === 'get-key')) {
      submitted.push(payload)
      const ok = !opening && !(window as unknown as { refuse?: boolean }).refuse
      const answer = () => window.postMessage({ channel, requestId, ok, data: {} }, location.origin)
      if (!ok) return answer()
      opening = true
      setTimeout(() => {
        opening = false
        snapshot.configRevision++
        answer()
      }, 80)
      return
    }
    if (method === 'proposeConfig') {
      submitted.push(payload)
      snapshot.configRevision++
      switch (payload.action) {
        case 'save-key':
          snapshot.keySaved = true
          lastKey = payload.key
          snapshot.keyResult =
            payload.key === 'fictional-wrong-key'
              ? 'refused'
              : payload.key === 'fictional-nameless-key'
                ? 'missing'
                : 'works'
          snapshot.balance = { plan: 'creator', used: 1234, limit: 100000 }
          snapshot.voicesState = 'loading'
          snapshot.voices = [
            { id: 'fixture-voice', name: 'Fixture Voice', detail: 'female · calm' },
            { id: 'fictional-voice-id-'.repeat(14), name: '(unnamed voice)', detail: '' },
          ]
          break
        case 'remove-key':
          snapshot.keySaved = false
          snapshot.voices = []
          snapshot.voicesState = 'none'
          snapshot.keyResult = null
          break
        case 'check-key':
          snapshot.balance = null
          if (lastKey === 'fictional-nameless-key') {
            snapshot.keyResult = 'works'
            snapshot.balanceNote = 'missing'
          } else {
            snapshot.keyResult = 'missing'
            snapshot.keyMissing = 'voices_read'
          }
          break
        case 'save-intro':
          snapshot.intro = { enabled: payload.enabled, template: payload.template }
          break
        case 'remove-voice':
          snapshot.assignments = []
          break
        case 'try-voice':
          snapshot.previewResult = 'Playing now.'
          break
      }
    }
    // The list is still loading for the read that follows a saved key, and ready at the next.
    const loading = method === 'read' && snapshot.voicesState === 'loading' && reads++ === 0
    if (method === 'read' && snapshot.voicesState === 'loading' && !loading)
      snapshot.voicesState = 'ready'
    const data: Record<string, unknown> =
      method === 'read'
        ? {
            ...snapshot,
            ...(loading && {
              voices: [],
              // Names come with the list: until it has loaded only the ids are known.
              assignments: snapshot.assignments.map((one) => ({ ...one, voiceName: undefined })),
            }),
          }
        : {}
    window.postMessage({ channel, requestId, ok: true, data }, location.origin)
  })
  Object.assign(window, { submitted })
}

async function openPage() {
  const frame = document.createElement('iframe')
  const scripts = new Map([
    ['rpc.js', rpc],
    ['settings-load-state.js', loadState],
    // A page made in memory has no neighbours to import from, so the two stand in one script.
    ['app.js', voices.replaceAll('export function', 'function') + app.replace(/^import .*\n/, '')],
  ])
  const source = page
    .replace('<link rel="stylesheet" href="base.css" />', `<style>${base}</style>`)
    .replace('<link rel="stylesheet" href="settings.css" />', `<style>${settings}</style>`)
    .replace('<link rel="stylesheet" href="voices.css" />', `<style>${voiceStyles}</style>`)
    .replace('<link rel="stylesheet" href="style.css" />', `<style>${styles}</style>`)
    .replace(/<script[^>]*src="([^"]+)"><\/script>/g, (_, file: string) =>
      [
        '<script>',
        file === 'app.js' ? `(${fixture.toString()})();\n` : '',
        scripts.get(file),
        '</script>',
      ].join(''),
    )
  frame.width = '380'
  frame.height = '600'
  const url = URL.createObjectURL(new Blob([source], { type: 'text/html' }))
  frames.set(frame, url)
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }))
  frame.src = url
  document.body.append(frame)
  await loaded
  const doc = frame.contentDocument!
  const input = (id: string) => doc.getElementById(id) as HTMLInputElement
  const voices = () => [...doc.querySelectorAll<HTMLButtonElement>('#voice-list button')]
  const button = (id: string) => doc.getElementById(id) as HTMLButtonElement
  const press = (id: string) => (doc.getElementById(id) as HTMLButtonElement).click()
  const submit = (id: string) => (doc.getElementById(id) as HTMLFormElement).requestSubmit()
  const shows = (id: string, words: string) =>
    vi.waitFor(() => expect(doc.getElementById(id)?.textContent).toContain(words))
  await shows('key-status', 'Not set')
  const history = (frame.contentWindow as unknown as { submitted: Array<Record<string, unknown>> })
    .submitted
  return { doc, input, voices, button, press, submit, shows, history }
}

it('says a permission is missing when ElevenLabs names none this plugin knows', async () => {
  const p = await openPage()
  p.input('key').value = 'fictional-nameless-key'
  p.submit('key-form')
  await p.shows('key-result', 'ElevenLabs refused this key: a permission is missing.')
  p.press('check-key')
  await p.shows('key-balance', 'Balance is not available to this key: a permission is missing.')
})

it('leads to ElevenLabs’ page for keys, and keeps what is typed', async () => {
  const p = await openPage()
  expect(p.button('get-key').textContent).toBe('Get a key from ElevenLabs')
  p.input('key').value = 'half-a-ke'
  p.input('intro-template').value = 'Typed but not saved'
  p.press('get-key')
  await vi.waitFor(() => expect(p.history).toEqual([{ action: 'get-key' }]))
  await vi.waitFor(() => expect(p.button('get-key').matches(':disabled')).toBe(false))
  expect(p.input('key').value).toBe('half-a-ke')
  expect(p.input('intro-template').value).toBe('Typed but not saved')
  // It belongs to the key box, and goes with it.
  p.submit('key-form')
  await p.shows('key-status', 'Saved')
  expect(p.button('get-key').offsetHeight).toBe(0)
})

it('takes a double-click on the link as one, and a press that works clears an old failure', async () => {
  const p = await openPage()
  const status = () => p.doc.getElementById('status')?.textContent
  p.press('get-key')
  p.press('get-key')
  await vi.waitFor(() => expect(p.button('get-key').matches(':disabled')).toBe(false))
  expect(p.history).toEqual([{ action: 'get-key' }])
  expect(status()).toBe('')
  const page = p.doc.defaultView as unknown as { refuse?: boolean }
  page.refuse = true
  p.press('get-key')
  await p.shows('status', 'Plugin unavailable. Try again.')
  page.refuse = false
  await vi.waitFor(() => expect(p.button('get-key').matches(':disabled')).toBe(false))
  p.press('get-key')
  await vi.waitFor(() => expect(status()).toBe(''))
})

it('tells the person at once that a saved key was refused', async () => {
  const p = await openPage()
  p.input('key').value = 'fictional-wrong-key'
  p.submit('key-form')
  await p.shows('key-result', 'ElevenLabs refused this key.')
})

it('redraws only the voice list while it loads, leaving an unsaved intro alone', async () => {
  const p = await openPage()
  p.input('key').value = 'fictional-key'
  p.submit('key-form')
  await p.shows('key-status', 'Saved')
  expect(p.doc.getElementById('voice-note')?.textContent).toBe('Loading voices…')
  const voiceCell = () => p.doc.querySelector('#voices tr td:nth-child(2)')?.textContent
  expect(voiceCell()).toBe('fixture-voice')
  p.input('intro-template').value = 'Typed but not saved'
  await vi.waitFor(() => expect(p.voices().length).toBeGreaterThan(1), { timeout: 4000 })
  // The table gets the names with the list.
  expect(voiceCell()).toBe('Fixture Voicefixture-voice')
  expect(p.input('intro-template').value).toBe('Typed but not saved')
})

it('saves, checks, replaces and removes a key without putting it back in the page', async () => {
  const p = await openPage()
  const key = 'fictional-key-from-the-person'
  expect(p.input('key').type).toBe('password')
  expect(p.voices()).toHaveLength(0)
  expect(p.button('try-voice').disabled).toBe(true)
  expect(p.doc.getElementById('voice-note')?.textContent).toBe('No voices')
  p.input('key').value = key
  p.submit('key-form')
  await p.shows('key-status', 'Saved')
  expect(p.history[0]).toEqual({ action: 'save-key', key })
  expect(p.input('key').value).toBe('')
  expect(p.doc.body.textContent).not.toContain(key)
  await p.shows('key-result', 'Works')
  await p.shows('key-balance', 'Plan creator. 1,234 of 100,000 characters used.')
  expect(p.doc.getElementById('key-permissions')?.textContent).toContain(
    'text_to_speech, voices_read, user_read',
  )
  p.press('check-key')
  await p.shows('key-result', 'missing the voices_read permission')
  expect(p.doc.getElementById('key-balance')?.textContent).toBe('')
  p.press('replace-key')
  expect(p.input('key').value).toBe('')
  p.input('key').value = 'fictional-replacement'
  p.submit('key-form')
  await vi.waitFor(() => expect(p.history.at(-1)?.key).toBe('fictional-replacement'))
  await vi.waitFor(() => expect(p.doc.querySelector('fieldset')?.disabled).toBe(false))
  p.press('remove-key')
  await p.shows('key-status', 'Not set')
})

it('edits the intro, tries a voice, and removes an agent’s assignment', async () => {
  const p = await openPage()
  expect(p.input('intro-enabled').checked).toBe(false)
  expect(p.doc.querySelector('#voices')?.textContent).toContain('Lark (lark)')
  expect(p.doc.documentElement.scrollWidth).toBeLessThanOrEqual(p.doc.documentElement.clientWidth)
  const template = 'Now speaking from {agent-slug}. '.repeat(6)
  p.input('intro-enabled').click()
  p.input('intro-template').value = template
  expect(p.input('intro-template').maxLength).toBe(-1)
  p.submit('intro-form')
  await vi.waitFor(() => {
    expect(p.history.at(-1)).toEqual({ action: 'save-intro', enabled: true, template })
    expect(p.doc.querySelector('fieldset')?.disabled).toBe(false)
  })
  p.input('intro-enabled').click()
  p.input('intro-template').value = ''
  p.submit('intro-form')
  await vi.waitFor(() => {
    expect(p.history.at(-1)).toEqual({ action: 'save-intro', enabled: false, template: '' })
    expect(p.doc.querySelector('fieldset')?.disabled).toBe(false)
  })
  p.input('key').value = 'fictional-key'
  p.submit('key-form')
  await p.shows('key-status', 'Saved')
  const voiceId = 'fictional-voice-id-'.repeat(14)
  const text = 'Here is a longer sample. '.repeat(60)
  await vi.waitFor(() => expect(p.voices()).toHaveLength(2), { timeout: 4000 })
  // A plain list in the page, not a native menu that opens away from its box.
  expect(p.doc.getElementById('voice-list')?.tagName).toBe('UL')
  expect(p.voices().map((one) => one.textContent)).toEqual([
    'Fixture Voicefemale · calm',
    '(unnamed voice)',
  ])
  expect(p.button('try-voice').disabled).toBe(true)
  p.voices()[1]!.click()
  expect(p.voices().map((one) => one.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
  expect(p.button('try-voice').disabled).toBe(false)
  expect(p.doc.querySelector('#voices tr td:nth-child(2)')?.textContent).toBe(
    'Fixture Voicefixture-voice',
  )
  expect(p.doc.querySelector('#voices tr td:nth-child(3)')?.textContent).toBe('1.1')
  expect(p.input('try-text').maxLength).toBe(-1)
  p.input('try-text').value = text
  p.submit('try-form')
  await p.shows('preview-result', 'Playing now.')
  expect(p.history.at(-1)).toEqual({
    action: 'try-voice',
    voiceId,
    text,
  })
  p.doc.querySelector<HTMLButtonElement>('#voices button')!.click()
  await vi.waitFor(() => expect(p.doc.querySelector('#voices')?.childElementCount).toBe(0))
  expect(p.history.at(-1)).toEqual({ action: 'remove-voice', slug: 'lark' })
})
