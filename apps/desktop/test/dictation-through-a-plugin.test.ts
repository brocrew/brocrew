import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import { registerDictationIpc } from '../src/main/dictation/ipc'
import { DictationService, type OwnWay } from '../src/main/dictation/service'
import { SpeechFiles } from '../src/main/speech/on-its-way'
import type { Transcribed } from '../src/main/plugins/lifecycle/dictation'
import type { SpeechPlugins } from '../src/main/plugins/lifecycle/speech'
import { DICTATION_CHANNELS } from '../src/shared/dictation'
import { VOICE_ERRORS } from '../src/shared/voice'

const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})
const SPEECH = { id: 'fictional-speech', name: 'Fictional Speech', note: 'It forgets recordings.' }
const ONE = 'one-fictional-recording'
const sound = new TextEncoder().encode('fictional sound')

function service(
  plugins: {
    list?: () => Promise<Omit<SpeechPlugins, 'installed'> & Partial<SpeechPlugins>>
    transcribe?: (id: string, file: string, signal: AbortSignal) => Promise<Transcribed>
  } = {},
  own?: OwnWay,
) {
  const home = mkdtempSync(join(tmpdir(), 'brocrew-dictation-'))
  homes.push(home)
  const folder = join(home, 'dictation')
  const settings = join(home, 'settings.json')
  const given = plugins.list ?? (async () => ({ complete: true, plugins: [SPEECH] }))
  const list = vi.fn(async (): Promise<SpeechPlugins> => {
    const said = await given()
    return { installed: said.plugins.map(({ id }) => id), ...said }
  })
  const transcribe = vi.fn(plugins.transcribe ?? (async () => ({ error: null })))
  const changed = vi.fn()
  const open = () =>
    new DictationService(
      new SpeechFiles(folder),
      settings,
      { dictationPlugins: list, transcribe },
      changed,
      own,
    )
  return { folder, settings, list, transcribe, changed, open, service: open() }
}
const left = (folder: string) => (existsSync(folder) ? readdirSync(folder) : [])

/** Until the plugins have been asked and any news was told. */
async function known(s: ReturnType<typeof service>, one = s.service): Promise<void> {
  one.state()
  await vi.waitFor(() => expect(s.list).toHaveBeenCalled())
  await vi.waitFor(() => expect(one.state().plugins).not.toBeNull())
}

it('keeps the choice for this computer beside its other settings', async () => {
  const s = service()
  writeFileSync(s.settings, JSON.stringify({ attention: { signals: false } }))
  expect(s.service.state()).toEqual({ chosen: null, plugins: null })
  await known(s)
  expect(s.changed).toHaveBeenCalledOnce()
  expect(s.service.choose(SPEECH.id)).toEqual({ chosen: SPEECH, plugins: [SPEECH] })
  expect(s.changed).toHaveBeenCalledTimes(2)
  expect(JSON.parse(readFileSync(s.settings, 'utf8'))).toEqual({
    attention: { signals: false },
    dictation: SPEECH,
  })
  expect(s.service.choose(null)).toEqual({ chosen: null, plugins: [SPEECH] })
  expect(JSON.parse(readFileSync(s.settings, 'utf8'))).toEqual({ attention: { signals: false } })
  expect(() => s.service.choose('fictional-other')).toThrow()
})

it('answers at once with what was chosen, before any plugin has answered', async () => {
  const s = service()
  await known(s)
  s.service.choose(SPEECH.id)
  s.list.mockImplementation(() => new Promise(() => {}))
  expect(s.open().state()).toEqual({ chosen: SPEECH, plugins: null })
})

it('asks again while the plugins start or change, and keeps the chosen one meanwhile', async () => {
  const s = service()
  await known(s)
  s.service.choose(SPEECH.id)
  s.changed.mockClear()
  s.list.mockClear()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    s.list.mockRejectedValueOnce(new Error('fictional start'))
    s.list.mockResolvedValueOnce({ complete: false, installed: [], plugins: [] })
    const later = s.open()
    expect(later.state()).toEqual({ chosen: SPEECH, plugins: null })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(s.list).toHaveBeenCalledTimes(2)
    expect(later.state()).toEqual({ chosen: SPEECH, plugins: null })
    expect(s.changed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(later.state()).toEqual({ chosen: SPEECH, plugins: [SPEECH] })
    expect(s.changed).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it('stops asking after a minute without an answer, and when the app closes', async () => {
  const s = service({ list: () => Promise.reject(new Error('fictional end')) })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    s.service.state()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(s.list).toHaveBeenCalledTimes(20)
    s.service.state()
    s.service.close()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(s.list).toHaveBeenCalledTimes(21)
  } finally {
    vi.useRealTimers()
  }
})

it('acts as if nothing were chosen once the plugin is gone, and again as before when it is back', async () => {
  const s = service()
  await known(s)
  s.service.choose(SPEECH.id)
  s.list.mockResolvedValueOnce({ complete: true, installed: [], plugins: [] })
  await vi.waitFor(() => expect(s.service.state()).toEqual({ chosen: null, plugins: [] }))
  await vi.waitFor(() => expect(s.service.state()).toEqual({ chosen: SPEECH, plugins: [SPEECH] }))
})

it('does not count in another workspace of this computer, which has no such plugin', async () => {
  const s = service()
  await known(s)
  s.service.choose(SPEECH.id)
  // The same settings for the whole computer, and plugins of its own.
  const list = vi.fn(async () => ({ complete: true, installed: ['fictional-other'], plugins: [] }))
  const other = new DictationService(
    new SpeechFiles(join(s.folder, '..', 'other')),
    s.settings,
    { dictationPlugins: list, transcribe: s.transcribe },
    vi.fn(),
  )
  await vi.waitFor(() => expect(other.state()).toEqual({ chosen: null, plugins: [] }))
  // There is nothing to choose there, and the first keeps its choice.
  expect(() => other.choose(SPEECH.id)).toThrow()
  expect(s.service.state().chosen).toEqual(SPEECH)
  expect(s.transcribe).not.toHaveBeenCalled()
})

it('keeps a saved choice whose installed version lacks dictation out of the picker', async () => {
  const s = service()
  await known(s)
  s.service.choose(SPEECH.id)
  s.list.mockResolvedValue({ complete: true, installed: [SPEECH.id], plugins: [] })
  const later = s.open()
  await known(s, later)
  expect(later.state()).toEqual({
    chosen: { ...SPEECH, unavailable: 'This plugin doesn’t offer this here.' },
    plugins: [],
  })
  expect(() => later.choose(SPEECH.id)).toThrow()
  later.choose(null)
  await vi.waitFor(() => expect(later.state()).toEqual({ chosen: null, plugins: [] }))
})

it('keeps the last verified choice if the service is temporarily incomplete', async () => {
  const s = service()
  await s.service.refresh()
  s.service.choose(SPEECH.id)
  s.list.mockResolvedValue({ complete: false, installed: [], plugins: [] })
  expect(await s.service.refresh()).toEqual({ chosen: SPEECH, plugins: [SPEECH] })
  s.service.close()
})

it('keeps a saved choice while it becomes unavailable and then ready again', async () => {
  const s = service()
  await known(s)
  s.service.choose(SPEECH.id)
  const unavailable = 'Finish the fictional setup.'
  s.list.mockResolvedValue({
    complete: true,
    installed: [SPEECH.id],
    plugins: [{ ...SPEECH, unavailable }],
  })
  await vi.waitFor(() =>
    expect(s.service.state()).toEqual({
      chosen: { ...SPEECH, unavailable },
      plugins: [{ ...SPEECH, unavailable }],
    }),
  )
  expect(() => s.service.choose(SPEECH.id)).toThrow()
  expect(JSON.parse(readFileSync(s.settings, 'utf8')).dictation).toEqual(SPEECH)
  s.list.mockResolvedValue({ complete: true, installed: [SPEECH.id], plugins: [SPEECH] })
  await vi.waitFor(() => expect(s.service.state()).toEqual({ chosen: SPEECH, plugins: [SPEECH] }))
})

it('leaves Settings and Cancel their way to the plugins while recordings wait', async () => {
  const s = service({
    transcribe: (_id, _file, signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  })
  const waiting = ['a', 'b', 'c', 'd'].map((id) => s.service.transcribe(id, SPEECH.id, sound))
  await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalledTimes(4))
  expect(await s.service.transcribe('e', SPEECH.id, sound)).toEqual({
    ok: false,
    error: 'Other recordings are still on their way. Try again later.',
  })
  s.service.cancel('a')
  expect(await waiting[0]).toEqual({ ok: false, error: null })
  waiting.push(s.service.transcribe('e', SPEECH.id, sound))
  await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalledTimes(5))
  s.service.close()
  await Promise.all(waiting)
})

it('opens although a recording left behind cannot be deleted', () => {
  const s = service()
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    // A folder's name no system takes stands in for one that is held.
    expect(
      () =>
        new DictationService(
          new SpeechFiles('fictional\0folder'),
          s.settings,
          { transcribe: s.transcribe },
          vi.fn(),
        ),
    ).not.toThrow()
    expect(warned).toHaveBeenCalledOnce()
  } finally {
    warned.mockRestore()
  }
})

it('treats every plugin that offers this alike, by what it brings itself', async () => {
  const other = { id: 'fictional-other', name: 'Fictional Other', note: 'It keeps them.' }
  const s = service({ list: async () => ({ complete: true, plugins: [SPEECH, other] }) })
  await known(s)
  for (const plugin of [other, SPEECH, other]) {
    expect(s.service.choose(plugin.id)).toEqual({ chosen: plugin, plugins: [SPEECH, other] })
    expect(s.open().state().chosen).toEqual(plugin)
  }
})

it('gives a piece the plugin could not hear a sentence, so that no more go, and a whole recording none', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const s = service({
    transcribe: async () => {
      throw new Error('The fictional plugin is not running.')
    },
  })
  expect(await s.service.transcribe('fictional-piece-one', SPEECH.id, sound, true)).toEqual({
    ok: false,
    error: expect.any(String),
  })
  expect(await s.service.transcribe('fictional-whole-one', SPEECH.id, sound)).toEqual({
    ok: false,
    error: null,
  })
})

it('lets a piece of a recording going on go only alone, as a WAV file, and gives its place to every whole one', async () => {
  const s = service({
    transcribe: (_id, _file, signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  })
  const early = s.service.transcribe('early', SPEECH.id, sound, true)
  await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalledTimes(1))
  expect(await s.service.transcribe('second-early', SPEECH.id, sound, true)).toEqual({
    ok: false,
    error: null,
  })
  const [, piece, soFar] = s.transcribe.mock.calls[0]!
  expect(piece).toMatch(/recording\.wav$/)
  const whole = ['a', 'b', 'c', 'd'].map((id) => s.service.transcribe(id, SPEECH.id, sound))
  expect(soFar.aborted).toBe(true)
  expect(await early).toEqual({ ok: false, error: null })
  await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalledTimes(5))
  for (const [, file] of s.transcribe.mock.calls.slice(1)) expect(file).toMatch(/recording\.webm$/)
  expect(await s.service.transcribe('late-early', SPEECH.id, sound, true)).toEqual({
    ok: false,
    error: null,
  })
  expect(s.transcribe).toHaveBeenCalledTimes(5)
  s.service.close()
  await Promise.all(whole)
  expect(left(s.folder)).toEqual([])
})

it('hands the plugin a file and leaves nothing of it behind', async () => {
  let seen = ''
  const s = service({
    transcribe: async (_id, file) => {
      seen = readFileSync(file, 'utf8')
      expect(file).toMatch(/\.webm$/)
      writeFileSync(file + '.txt', ' Fictional words. \n')
      return { error: null }
    },
  })
  expect(await s.service.transcribe(ONE, SPEECH.id, sound)).toEqual({
    ok: true,
    text: 'Fictional words.',
  })
  expect(seen).toBe('fictional sound')
  expect(left(s.folder)).toEqual([])
})

it.each([
  [
    'the plugin’s sentence',
    async () => ({ error: 'Add a fictional key.' }),
    'Add a fictional key.',
  ],
  ['no answer', () => Promise.reject(new Error('fictional end')), null],
])('answers a failure with %s and deletes the files', async (_, transcribe, error) => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const s = service({ transcribe })
  expect(await s.service.transcribe(ONE, SPEECH.id, sound)).toEqual({ ok: false, error })
  expect(left(s.folder)).toEqual([])
  warned.mockRestore()
})

it('turns a recording into text on this computer when nobody else is named, and asks no plugin', async () => {
  const own = vi.fn<OwnWay>(async (file) => {
    expect(file).toMatch(/\.wav$/)
    writeFileSync(file + '.txt', readFileSync(file, 'utf8').toUpperCase())
    return { language: 'en_US' }
  })
  const s = service({}, own)
  expect(await s.service.transcribe(ONE, null, sound)).toEqual({
    ok: true,
    text: 'FICTIONAL SOUND',
  })
  expect(s.transcribe).not.toHaveBeenCalled()
  expect(left(s.folder)).toEqual([])
})

it.each([
  ['dictation', VOICE_ERRORS.dictation],
  ['empty', VOICE_ERRORS.empty],
  ['file', VOICE_ERRORS.recognition],
])('says in words for a person why this computer has no text: %s', async (error, words) => {
  const s = service({}, async () => ({ error }))
  expect(await s.service.transcribe(ONE, null, sound)).toEqual({ ok: false, error: words })
  expect(left(s.folder)).toEqual([])
})

it('ends this computer’s own way when the person cancels', async () => {
  const own = vi.fn<OwnWay>(
    (_file, _language, _asking, signal) =>
      new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve({ error: 'protocol' })),
      ),
  )
  const s = service({}, own)
  const sent = s.service.transcribe(ONE, null, sound)
  await vi.waitFor(() => expect(own).toHaveBeenCalled())
  s.service.cancel(ONE)
  expect(await sent).toMatchObject({ ok: false })
  expect(left(s.folder)).toEqual([])
})

it('clears at the start what a crash left behind', () => {
  const s = service()
  const recording = join(s.folder, 'recording-fictional', 'recording.webm')
  mkdirSync(dirname(recording), { recursive: true })
  writeFileSync(recording, 'fictional sound')
  s.open()
  expect(left(s.folder)).toEqual([])
})

/** The app's windows on one side, plugins that never answer on the other. */
function overTheBridge(microphone: (ask: boolean) => Promise<boolean> = async () => true) {
  const s = service({
    transcribe: (_id, _file, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('fictional cancel'))),
      ),
  })
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const window = new EventEmitter()
  const event = { sender: window as unknown as WebContents } as IpcMainInvokeEvent
  const stop = registerDictationIpc(
    {
      handle: (name: string, handler: never) => handlers.set(name, handler),
      removeHandler: (name: string) => handlers.delete(name),
    } as unknown as IpcMain,
    s.service,
    microphone,
    (candidate) => candidate === event,
  )
  const bytes = sound.buffer.slice(0) as ArrayBuffer
  const ask = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args)
  const send = (id: string) => ask(DICTATION_CHANNELS.transcribe, id, SPEECH.id, bytes)
  return { ...s, handlers, window, stop, ask, send, bytes }
}

it('ends a recording’s way when the person cancels, and only for the app’s own windows', async () => {
  const s = overTheBridge()
  for (const end of [() => s.ask(DICTATION_CHANNELS.cancel, ONE), () => s.stop()]) {
    const sent = s.send(ONE)
    await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalled())
    s.transcribe.mockClear()
    expect(s.ask(DICTATION_CHANNELS.choose, null)).toMatchObject({ chosen: null })
    expect(() => s.handlers.get(DICTATION_CHANNELS.read)!({})).toThrow()
    end()
    expect(await sent).toEqual({ ok: false, error: null })
    expect(left(s.folder)).toEqual([])
  }
  expect(s.changed).toHaveBeenCalled()
  expect(s.handlers.size).toBe(0)
})

it('takes a recording for this computer’s own way only when the window says so plainly', async () => {
  const s = overTheBridge()
  expect(() => s.ask(DICTATION_CHANNELS.transcribe, ONE, undefined, s.bytes)).toThrow()
  expect(await s.ask(DICTATION_CHANNELS.transcribe, ONE, null, s.bytes)).toEqual({
    ok: false,
    error: null,
  })
  expect(s.transcribe).not.toHaveBeenCalled()
})

it('asks about the microphone unless the window says plainly not to', async () => {
  const microphone = vi.fn(async (ask: boolean) => ask)
  const s = overTheBridge(microphone)
  expect(await s.ask(DICTATION_CHANNELS.microphone)).toBe(true)
  expect(await s.ask(DICTATION_CHANNELS.microphone, 'no')).toBe(true)
  expect(await s.ask(DICTATION_CHANNELS.microphone, false)).toBe(false)
  expect(microphone.mock.calls).toEqual([[true], [true], [false]])
})

it('tells a piece of a recording going on from a whole one only by a plain yes', async () => {
  const s = overTheBridge()
  const early = s.ask(
    DICTATION_CHANNELS.transcribe,
    'fictional-early-one',
    SPEECH.id,
    s.bytes,
    true,
  )
  await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalledTimes(1))
  const whole = s.ask(DICTATION_CHANNELS.transcribe, ONE, SPEECH.id, s.bytes, 'yes')
  expect(await early).toEqual({ ok: false, error: null })
  await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalledTimes(2))
  s.stop()
  expect(await whole).toEqual({ ok: false, error: null })
})

it.each(['did-navigate', 'render-process-gone', 'destroyed'])(
  'gives its places back when the window of the recordings is gone: %s',
  async (gone) => {
    const s = overTheBridge()
    for (let round = 0; round < 2; round++) {
      s.transcribe.mockClear()
      const sent = ['a', 'b', 'c', 'd'].map((one) => s.send(`fictional-${one}-recording`))
      await vi.waitFor(() => expect(s.transcribe).toHaveBeenCalledTimes(4))
      s.window.emit(gone)
      for (const one of sent) expect(await one).toEqual({ ok: false, error: null })
      expect(s.window.listenerCount(gone)).toBe(0)
    }
    expect(left(s.folder)).toEqual([])
  },
)
