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
import { dirname, extname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vitest'
import { filesToAskFor } from '../../../packages/runtime/src/claude/handed-files'
import { transcribeRecordingTool } from '../src/main/dictation/agent-tool'
import { DictationService, type OwnWay } from '../src/main/dictation/service'
import { SpeechFiles } from '../src/main/speech/on-its-way'
import type { Transcribed } from '../src/main/plugins/lifecycle/dictation'
import { hearFile } from '../src/main/voice/file'
import { undoneBy } from '../src/renderer/src/lib/own-call'
import { DICTATION_TEXT } from '../src/shared/dictation'

const SPEECH = { id: 'fictional-speech', name: 'Fictional Speech', note: 'It forgets recordings.' }
const OTHER = { id: 'fictional-other', name: 'Fictional Other', note: 'It keeps recordings.' }
const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

/** One computer: its plugins, its own way where it has one, and the tool an agent calls. */
function computer(
  way: {
    plugin?: (id: string, file: string, signal: AbortSignal) => Promise<Transcribed>
    own?: OwnWay
    chosen?: typeof SPEECH
  } = {},
) {
  const home = mkdtempSync(join(tmpdir(), 'brocrew-recordings-'))
  homes.push(home)
  const settings = join(home, 'settings.json')
  if (way.chosen) writeFileSync(settings, JSON.stringify({ dictation: way.chosen }))
  const transcribe = vi.fn(
    way.plugin ??
      (async (id: string, file: string) => {
        writeFileSync(file + DICTATION_TEXT, `${id} heard: ${readFileSync(file, 'utf8')}`)
        return { error: null }
      }),
  )
  const folder = join(home, 'dictation')
  const plugins = [SPEECH, OTHER]
  const service = new DictationService(
    new SpeechFiles(folder),
    settings,
    {
      dictationPlugins: async () => ({
        complete: true,
        installed: plugins.map(({ id }) => id),
        plugins,
      }),
      transcribe,
    },
    () => {},
    way.own,
  )
  const tool = transcribeRecordingTool(() => service.textOf, {
    said: (structured, text) => ({ structured, text }),
    malformed: (problems) => ({ structured: { problems }, text: problems.join(' ') }),
    inAFile: (text) => {
      const path = join(home, 'long.txt')
      writeFileSync(path, text)
      return { path, said: path }
    },
  })
  const recording = (name: string, sound: string) => {
    const path = join(home, 'downloads', name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, sound)
    return path
  }
  const ask = async (path: string, language?: string) =>
    (await tool.call({ recording: path, ...(language && { language }) })).text
  const left = () => (existsSync(folder) ? readdirSync(folder) : [])
  return { home, service, transcribe, recording, ask, left, tool }
}

/** The Mac's own way, as its helper would answer. */
const mac = (heard: string, confidence = 0.5) =>
  vi.fn<OwnWay>(async (file, language) => {
    writeFileSync(file + DICTATION_TEXT, heard)
    return { language: language ?? 'en_US', confidence }
  })

it('gives an agent the text of a voice message, by the plugin the person chose', async () => {
  const c = computer({ chosen: SPEECH, own: mac('not asked') })
  const file = c.recording('voice.ogg', 'purple robot')
  const answer = await c.ask(file)
  expect(answer).toBe(
    'Turned into text by Fictional Speech.\n\nfictional-speech heard: purple robot',
  )
  expect(undoneBy({ result: { ok: true, summary: answer } })).toBeUndefined()
  // The app's own copy with the file's own ending, and nothing beside the person's file.
  const given = c.transcribe.mock.calls[0]![1]
  expect(given).not.toBe(file)
  expect(extname(given)).toBe('.ogg')
  expect(readdirSync(dirname(file))).toEqual(['voice.ogg'])
  await vi.waitFor(() => expect(c.left()).toEqual([]))
})

it('sends a recording once, whether asked for again meanwhile or later', async () => {
  let answer!: () => void
  const c = computer({
    chosen: SPEECH,
    plugin: async (_id, file) => {
      await new Promise<void>((go) => (answer = go))
      writeFileSync(file + DICTATION_TEXT, 'purple robot')
      return { error: null }
    },
  })
  const first = c.ask(c.recording('one.ogg', 'the same sound'))
  await vi.waitFor(() => expect(c.transcribe).toHaveBeenCalledOnce())
  const again = c.ask(c.recording('copy-of-one.ogg', 'the same sound'))
  await vi.waitFor(() => expect(c.left()).toHaveLength(1))
  answer()
  expect(await again).toBe(await first)
  expect(await c.ask(c.recording('one.ogg', 'the same sound'))).toBe(await first)
  expect(c.transcribe).toHaveBeenCalledOnce()
})

it('asks the other one after the person chose anew, and never keeps a failure', async () => {
  const c = computer({ chosen: SPEECH })
  const file = c.recording('voice.ogg', 'purple robot')
  expect(await c.ask(file)).toContain('fictional-speech heard')
  await vi.waitFor(() => expect(c.service.state().plugins).not.toBeNull())
  c.service.choose(OTHER.id)
  expect(await c.ask(file)).toContain('fictional-other heard')
  const f = computer({
    chosen: SPEECH,
    plugin: async () => ({ error: 'I can’t read this kind of file.' }),
  })
  const odd = f.recording('notes.xyz', 'odd')
  const refused = await f.ask(odd)
  expect(refused).toBe(
    'Not turned into text: Fictional Speech says: I can’t read this kind of file.',
  )
  // So that the row in the conversation doesn't say it was.
  expect(undoneBy({ result: { ok: true, summary: refused } })).toBe('not-done')
  await f.ask(odd)
  expect(f.transcribe).toHaveBeenCalledTimes(2)
  expect(f.left()).toEqual([])
})

it('says that a recording may have arrived when the plugin gave no answer', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const c = computer({ chosen: SPEECH, plugin: () => Promise.reject(new Error('fictional end')) })
    expect(await c.ask(c.recording('voice.ogg', 'x'))).toBe(
      'Not turned into text: Fictional Speech gave no answer. It may have received the recording, so sending it again can cost again.',
    )
  } finally {
    warned.mockRestore()
  }
})

it('says that nothing was sent when the plugin is not running', async () => {
  const c = computer({ chosen: SPEECH, plugin: async () => ({ off: true }) })
  expect(await c.ask(c.recording('voice.ogg', 'x'))).toMatch(
    /^Not turned into text: Fictional Speech isn't running, so nothing was sent\./,
  )
  expect(await c.service.transcribe('fictional-press', SPEECH.id, new Uint8Array(4))).toEqual({
    ok: false,
    error: null,
    off: true,
  })
})

it('lets agents wait for their turn and keeps a place for the person', async () => {
  const answers: (() => void)[] = []
  const c = computer({
    chosen: SPEECH,
    plugin: async (_id, file) => {
      await new Promise<void>((go) => answers.push(go))
      writeFileSync(file + DICTATION_TEXT, 'text')
      return { error: null }
    },
  })
  const asked = Array.from({ length: 5 }, (_, i) => c.ask(c.recording(`${i}.ogg`, `sound ${i}`)))
  await vi.waitFor(() => expect(answers).toHaveLength(3))
  const persons = c.service.transcribe('fictional-press', SPEECH.id, new Uint8Array(4))
  await vi.waitFor(() => expect(answers).toHaveLength(4))
  for (let i = 0; i < 6; i++) {
    await vi.waitFor(() => expect(answers.length).toBeGreaterThan(i))
    answers[i]!()
  }
  expect(await persons).toEqual({ ok: true, text: 'text' })
  for (const one of asked) expect(await one).toContain('text')
})

it('lets the words of a person who speaks come while agents’ recordings are on their way', async () => {
  /** By what they hold: they don't arrive in the order they were asked for. */
  const agents = new Map<string, () => void>()
  const c = computer({
    chosen: SPEECH,
    plugin: async (_id, file, signal) => {
      if (extname(file) === '.ogg')
        await new Promise<void>((go, stop) => {
          agents.set(readFileSync(file, 'utf8'), go)
          signal.addEventListener('abort', () => stop(signal.reason as Error))
        })
      writeFileSync(file + DICTATION_TEXT, `heard ${extname(file)}`)
      return { error: null }
    },
  })
  const say = (id: string, soFar: boolean) =>
    c.service.transcribe(id, SPEECH.id, new Uint8Array(4), soFar)
  const asked = [0, 1, 2].map((i) => c.ask(c.recording(`${i}.ogg`, `sound ${i}`)))
  await vi.waitFor(() => expect(agents.size).toBe(3))
  expect(await say('piece-one', true)).toEqual({ ok: true, text: 'heard .wav' })
  expect(await say('piece-two', true)).toEqual({ ok: true, text: 'heard .wav' })
  expect(await say('whole', false)).toEqual({ ok: true, text: 'heard .webm' })
  agents.get('sound 0')!()
  expect(await asked[0]).toContain('heard .ogg')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  c.service.close()
  for (const one of asked.slice(1)) expect(await one).not.toContain('heard')
  await vi.waitFor(() => expect(c.left()).toEqual([]))
})

it('does it on the Mac by itself where nobody chose a plugin, one after another', async () => {
  let now = 0
  let most = 0
  const own = vi.fn<OwnWay>(async (file, language) => {
    most = Math.max(most, ++now)
    await new Promise((go) => setTimeout(go, 5))
    now--
    writeFileSync(file + DICTATION_TEXT, 'purple robot')
    return { language: language ?? 'en_US' }
  })
  const c = computer({ own })
  const file = c.recording('voice.ogg', 'one')
  const both = await Promise.all([c.ask(file), c.ask(c.recording('two.ogg', 'two'))])
  expect(both[0]).toBe(
    'Transcribed on this Mac with its recognition for American English (en-US).\n\npurple robot',
  )
  expect(most).toBe(1)
  expect(c.transcribe).not.toHaveBeenCalled()
  // Another language is another question about the same recording.
  expect(await c.ask(file, 'fr-FR')).toContain('French (France) (fr-FR)')
  expect(own).toHaveBeenCalledTimes(3)
})

it('says how confident the Mac was, and which languages it knows', async () => {
  const c = computer({ own: mac('bonjour similar you should', 0.21739130434782608) })
  expect(await c.ask(c.recording('french.ogg', 'x'))).toBe(
    'Transcribed on this Mac with its recognition for American English (en-US); its mean confidence in the words was 0.21739130434782608 (0 to 1).\n\nbonjour similar you should',
  )
  const none = computer({ own: async () => ({ error: 'local', languages: 'en_US fr_FR' }) })
  expect(await none.ask(none.recording('darija.ogg', 'x'), 'ary')).toMatch(
    /no speech recognition of its own for Moroccan Arabic.*French \(France\) \(fr-FR\).*name it/,
  )
})

it('answers at once while macOS asks the person, and goes on with the same recording', async () => {
  let allow!: () => void
  let asks = true
  const own = vi.fn<OwnWay>(async (file, _language, asking) => {
    if (asks) {
      asking(true)
      await new Promise<void>((go) => (allow = go))
      asking(false)
    }
    await new Promise((go) => setTimeout(go, 5))
    writeFileSync(file + DICTATION_TEXT, 'purple robot')
    return { language: 'en_US' }
  })
  const c = computer({ own })
  const file = c.recording('voice.ogg', 'x')
  const other = c.recording('other.ogg', 'y')
  const [first, second] = await Promise.all([c.ask(file), c.ask(other)])
  expect(first).toContain('press Allow')
  // It waits behind the same question, and hears so at once.
  expect(second).toContain('press Allow')
  expect(await c.ask(file)).toContain('press Allow')
  expect(own).toHaveBeenCalledOnce()
  asks = false
  allow()
  await Promise.resolve()
  expect(await c.ask(file)).toContain('purple robot')
  expect(await c.ask(other)).toContain('purple robot')
  expect(own).toHaveBeenCalledTimes(2)
})

it('says so when the person said no to macOS', async () => {
  let asks = true
  const c = computer({
    own: async (_file, _language, asking) => {
      if (asks) asking(true)
      await new Promise((go) => setTimeout(go, 5))
      asks = false
      return { error: 'speech' }
    },
  })
  const file = c.recording('voice.ogg', 'x')
  expect(await c.ask(file)).toContain('press Allow')
  await vi.waitFor(() => expect(c.left()).toEqual([]))
  // The question no longer stands.
  expect(await c.ask(file)).toContain('System Settings → Privacy & Security → Speech Recognition')
})

it('says that a plugin found no speech, and does not send the recording again', async () => {
  const c = computer({
    chosen: SPEECH,
    plugin: async (_id, file) => {
      writeFileSync(file + DICTATION_TEXT, ' ')
      return { error: null }
    },
  })
  const file = c.recording('silence.ogg', 'x')
  expect(await c.ask(file)).toBe('Fictional Speech found no speech in this recording.')
  await c.ask(file)
  expect(c.transcribe).toHaveBeenCalledOnce()
})

it('says what is missing where nobody chose, and what is wrong with a file', async () => {
  const c = computer()
  expect(await c.ask(c.recording('voice.ogg', 'x'))).toContain('Nobody has chosen')
  const m = computer({ own: mac('x') })
  expect(await m.ask(join(m.home, 'not-there.ogg'))).toBe(
    `Not turned into text: There is no file ${join(m.home, 'not-there.ogg')}.`,
  )
  expect(await m.ask(m.home)).toContain('could not be read')
  // Never read in another way than a provider's check did: no home folder, no space cut off.
  for (const given of ['voice.ogg', '~/voice.ogg', ` ${m.recording('voice.ogg', 'x')}`])
    expect(await m.ask(given)).toContain('full path')
  expect(await m.ask(`${m.recording('voice.ogg', 'x')} `)).toContain('There is no file')
  expect(await m.ask(m.recording('voice.ogg', 'x'), 'rather French')).toContain('language')
  await vi.waitFor(() => expect(m.left()).toEqual([]))
})

it('reads only a file that a provider’s check was shown, however its path is written', async () => {
  const c = computer({ own: mac('purple robot') })
  const file = c.recording('voice.ogg', 'x')
  const written = [
    file,
    ` ${file}`,
    `${file} `,
    '~/voice.ogg',
    'downloads/voice.ogg',
    join(dirname(file), '.', 'voice.ogg'),
  ]
  const read: string[] = []
  for (const recording of written) {
    if (!(await c.ask(recording)).includes('purple robot')) continue
    read.push(recording)
    expect(await filesToAskFor({ recording }, c.home, new Set(), null)).toEqual([file])
  }
  expect(read).toContain(file)
})

it('puts a long text into a file and says where', async () => {
  // In bytes: Arabic takes two for most letters.
  const arabic = 'روبوت '.repeat(3_000)
  const a = computer({ own: mac(arabic) })
  expect(await a.ask(a.recording('arabic.ogg', 'x'))).toContain('is in this file')
  const c = computer({ own: mac('purple robot '.repeat(4_000)) })
  const answered = await c.tool.call({ recording: c.recording('hour.ogg', 'x') })
  const { path } = answered.structured!.content as { path: string }
  expect(answered.text).toContain(path)
  expect(answered.text.length).toBeLessThan(1_500)
  expect(readFileSync(path, 'utf8')).toBe('purple robot '.repeat(4_000).trim())
})

it('ends what is on its way when the app closes', async () => {
  const c = computer({
    own: (_file, _language, _asking, signal) =>
      new Promise((resolve) => {
        if (signal.aborted) resolve({ error: 'protocol' })
        signal.addEventListener('abort', () => resolve({ error: 'protocol' }))
      }),
  })
  const asked = c.ask(c.recording('voice.ogg', 'x'))
  await vi.waitFor(() => expect(c.left()).toHaveLength(1))
  c.service.close()
  expect(await asked).toContain('stopped unexpectedly')
})

it('reads the Mac helper line by line and ends it when asked', async () => {
  const launched = (lines: readonly string[]) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      kill: vi.fn(() => child.emit('close')),
    })
    queueMicrotask(() => child.stdout.end(lines.map((line) => `${line}\n`).join('')))
    if (lines.length) child.stdout.on('end', () => setTimeout(() => child.emit('close')))
    return child as unknown as ChildProcess
  }
  const asking: boolean[] = []
  const args: (readonly string[])[] = []
  const hear = (lines: readonly string[], signal = new AbortController().signal) =>
    hearFile(
      'helper',
      '/tmp/a.ogg',
      'fr-FR',
      (is) => asking.push(is),
      signal,
      (given) => {
        args.push(given)
        return launched(lines)
      },
    )
  expect(
    await hear([
      '{"state":"permission"}',
      '{"state":"transcribing","language":"fr_FR"}',
      '{"state":"written","confidence":"0.75"}',
    ]),
  ).toEqual({ language: 'fr_FR', confidence: 0.75 })
  expect(asking).toEqual([true, false, false])
  expect(args[0]).toEqual(['--file', '/tmp/a.ogg', '/tmp/a.ogg.txt', 'fr-FR'])
  expect(await hear(['{"error":"local","languages":"en_US"}'])).toEqual({
    error: 'local',
    languages: 'en_US',
  })
  expect(await hear(['not a line of its own'])).toEqual({ error: 'protocol' })
  const stop = new AbortController()
  const ended = hear([], stop.signal)
  stop.abort()
  expect(await ended).toEqual({ error: 'protocol' })
})
