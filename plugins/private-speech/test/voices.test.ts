import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CALLER_AGENT, type CallerAgent } from '../../shared/conversation-messages.js'
import { silentLogger } from '../../shared/logger.js'
import { expectPlainWords } from '../../shared/test/wants-to.js'
import manifest from '../manifest-template.json'
import { parts } from '../src/voice-maker.js'
import { writingOut } from '../src/written-out.js'
import voices from '../voices/voices.json'
import { downloadServer, plugin } from './fixture.js'

const NORA = { slug: 'nora', name: 'Nora' }
const TOMAS = { slug: 'tomas', name: 'Tomas' }

/** Notes what it plays; with `holding`, each sound lasts until `next` is called or it is stopped. */
function player(holding = false) {
  const heard: string[] = []
  const ends: Array<() => void> = []
  const sound = (what: string, signal: AbortSignal) => {
    if (what.includes('silent')) return Promise.reject(new Error('no sound'))
    heard.push(what)
    if (!holding) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      ends.push(resolve)
      const stopped = () => {
        ends.splice(ends.indexOf(resolve), 1)
        reject(new Error('stopped'))
      }
      signal.addEventListener('abort', stopped, { once: true })
    })
  }
  return {
    heard,
    next: () => ends.shift()?.(),
    introAvailable: () => true,
    intro: (text: string, signal: AbortSignal) => sound(`computer: ${text}`, signal),
    play: (file: string, signal: AbortSignal) =>
      sound(fs.readFileSync(file).subarray(44).toString(), signal),
  }
}

async function speaking({ holding = false, downloaded = true } = {}) {
  const { engine } = await downloadServer()
  const hears = player(holding)
  const one = await plugin({
    engine: { ...engine, id: 'hears' },
    voiceEngine: engine,
    player: hears,
  })
  if (downloaded) {
    await one.act('download', { part: 'voices' })
    await one.until('ready', 'voices')
  }
  const client = await one.agent()
  async function call(
    agent: CallerAgent,
    name: string,
    args: Record<string, unknown> = {},
    signal?: AbortSignal,
  ) {
    const { content, isError } = (await client.callTool(
      { name, arguments: args, _meta: { [CALLER_AGENT]: agent } },
      undefined,
      { signal },
    )) as { content: Array<{ text: string }>; isError?: boolean }
    return isError ? content[0].text : JSON.parse(content[0].text)
  }
  /** Reads a text aloud as the app has it done; gives each line of the answer. */
  async function read(text: string, agent = NORA, signal?: AbortSignal) {
    const file = path.join(one.folders.scratch, 'answer.txt')
    fs.writeFileSync(file, text)
    const answer = await (await one.send('/v1/speak', { file, agent }, signal)).text()
    return answer
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  }
  const says = () => one.program.notes().filter((line) => line.startsWith('says'))
  const see = async (met: () => boolean) => {
    for (let tries = 0; !met(); tries++) {
      if (tries > 500) throw new Error(`never: ${met}`)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  return { ...one, hears, call, read, says, see }
}

describe('the voices', () => {
  it('are 24 made-up ones, each with its clip', () => {
    expect(voices).toHaveLength(24)
    expect(new Set(voices.map(({ id }) => id)).size).toBe(24)
    for (const { id } of voices)
      expect(
        fs
          .readFileSync(new URL(`../voices/${id}.flac`, import.meta.url))
          .subarray(0, 4)
          .toString(),
      ).toBe('fLaC')
  })
  it('are picked by agents, one for each, and kept', async () => {
    const one = await speaking()
    const list = await one.call(NORA, 'list_voices')
    expect(list).toHaveLength(24)
    expect(list[0]).toMatchObject({ id: 'calm', labels: { sounds: 'woman, low, warm' }, others: 0 })
    expect(await one.call(NORA, 'choose_voice', { voice_id: 'calm' })).toEqual({
      voiceId: 'calm',
      name: 'Calm',
    })
    expect(await one.call(TOMAS, 'choose_voice', { voice_id: 'calm' })).toContain(
      'already used by Nora (nora)',
    )
    expect((await one.view()).assignments).toEqual([
      { slug: 'nora', name: 'Nora', voiceName: 'Calm' },
    ])
    await one.act('remove-voice', { slug: 'nora' })
    expect((await one.view()).assignments).toEqual([])
  })
})

describe('an agent that speaks', () => {
  it('has the person asked in plain words', async () => {
    const { engine } = await downloadServer()
    const { tools } = await (await (await plugin({ engine })).agent()).listTools()
    expectPlainWords(tools as Parameters<typeof expectPlainWords>[0], {
      list_voices: 'see the Private Speech voices',
      choose_voice: 'choose its Private Speech voice',
      speak: 'speak aloud with Private Speech',
    })
  })
  it('is heard sentence by sentence, in its own voice, with numbers in words', async () => {
    const one = await speaking()
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    const text = `The fee is €19.90. ${'All of the other seats are taken by now, as far as I can see. '.repeat(3)}`
    expect(await one.call(NORA, 'speak', { text })).toMatchObject({
      made: 'Speech made by Private Speech.',
      playback: 'Played to the end on the person’s computer.',
    })
    expect(one.hears.heard.length).toBeGreaterThan(1)
    expect(one.hears.heard[0]).toContain('nineteen euros')
    const clip = fs.readFileSync(new URL('../voices/calm.flac', import.meta.url), 'base64')
    // Always the same clip and the same beginning, so that it sounds the same every time.
    for (const line of one.says()) expect(line).toContain(`says 1 ${clip.slice(0, 5)} `)
  })
  it('waits while another speaks, and nothing is made for it before its turn', async () => {
    const one = await speaking({ holding: true })
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    await one.call(TOMAS, 'choose_voice', { voice_id: 'dry' })
    const first = one.call(NORA, 'speak', { text: 'I am first.' })
    await one.see(() => one.hears.heard.length === 1)
    const second = one.call(TOMAS, 'speak', { text: 'I am second.' })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(one.hears.heard).toEqual(['I am first.'])
    expect(one.says()).toHaveLength(1)
    one.hears.next()
    expect((await first).waited).toBeUndefined()
    await one.see(() => one.hears.heard.length === 2)
    one.hears.next()
    expect((await second).waited).toBe('It waited behind 1 message first.')
  })
  it('is stopped at once, while it speaks and while its speech is made', async () => {
    const one = await speaking({ holding: true })
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    for (const [text, begun] of [
      ['Stop me.', () => one.hears.heard.length === 1],
      ['I am made slowly.', () => one.says().length === 2],
    ] as const) {
      const stop = new AbortController()
      const call = one.call(NORA, 'speak', { text }, stop.signal).catch(() => 'stopped')
      await one.see(begun)
      stop.abort()
      expect(await call).toBe('stopped')
    }
    // The engine is told too, so that it is free for the next one.
    await one.see(() => one.program.notes().includes('left'))
    expect(one.hears.heard).toEqual(['Stop me.'])
  })
  it('is told the truth when a later part could not be made', async () => {
    const one = await speaking()
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    const text = `${'This part is long enough to stand alone, as you can hear. '.repeat(2)}\nThis is impossible.`
    expect(await one.call(NORA, 'speak', { text })).toBe(
      'Not played to the end: Private Speech could not make the speech. Try again.',
    )
  })
  it('is told what was heard when the computer stops playing', async () => {
    const one = await speaking()
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    const failed = `the computer’s audio player failed. Private Speech made the speech. The person can check the sound on their computer.`
    const first = 'This part is long enough to stand alone, as you can hear. '.repeat(2)
    expect(await one.call(NORA, 'speak', { text: 'This stays silent.' })).toBe(
      `Not played: ${failed}`,
    )
    expect(await one.call(NORA, 'speak', { text: `${first}\nThis stays silent.` })).toBe(
      `Not played to the end: ${failed}`,
    )
    expect(await one.call(NORA, 'speak', { text: ' \n' })).toBe('Not played: the text is empty.')
  })
  it('is told what to do before the voices are downloaded', async () => {
    const one = await speaking({ downloaded: false })
    for (const tool of ['list_voices', 'speak'])
      expect(await one.call(NORA, tool, tool === 'speak' ? { text: 'Hello.' } : {})).toBe(
        'The voices are not downloaded. The person can download them in Settings → Plugins → Private Speech.',
      )
  })
})

describe('reading aloud', () => {
  it('is offered to the app, in use once an agent has a voice', async () => {
    expect(manifest.hooks[1]).toEqual({
      id: 'read-aloud',
      kind: 'speech.speak',
      api: 1,
      optional: true,
      inputs: [],
    })
    expect(manifest.ui.texts.map(({ id }) => id)).toContain('read-aloud-note')
    const one = await speaking()
    const standing = async () => (await one.get('/v1/speak')).json()
    expect(await standing()).toEqual({ used: false })
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    expect(await standing()).toEqual({ used: true })
  })
  it('uses the voice of the agent, and the computer’s own for one without', async () => {
    const one = await speaking()
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    expect(await one.read('Here is the answer.')).toEqual([
      { state: 'playing' },
      { state: 'played' },
    ])
    expect(await one.read('No voice yet.', TOMAS)).toEqual([
      { state: 'playing' },
      { state: 'played' },
    ])
    expect(one.hears.heard).toEqual(['Here is the answer.', 'computer: No voice yet.'])
    expect(one.says()).toHaveLength(1)
  })
  it('stops the sound when the app closes the request', async () => {
    const one = await speaking({ holding: true })
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    const stop = new AbortController()
    const reading = one.read('A long answer.', NORA, stop.signal).catch(() => 'stopped')
    await one.see(() => one.hears.heard.length === 1)
    stop.abort()
    expect(await reading).toBe('stopped')
    const next = one.read('The next answer.')
    await one.see(() => one.hears.heard.length === 2)
    one.hears.next()
    expect((await next).at(-1)).toEqual({ state: 'played' })
  })
  it('says what to do once the voices are deleted, and leaves speech to text alone', async () => {
    const one = await speaking()
    await one.act('download')
    await one.until('ready')
    await one.call(NORA, 'choose_voice', { voice_id: 'calm' })
    await one.act('delete', { part: 'voices' })
    expect(await one.read('Here is the answer.')).toEqual([
      { error: 'Download the voices first, in Settings → Plugins → Private Speech.' },
    ])
    const { speech, voices: now } = await one.view()
    expect([speech.state, now.state]).toEqual(['ready', 'none'])
    // The agent keeps its voice for when they are back.
    expect((await one.view()).assignments).toHaveLength(1)
  })
})

describe('trying a voice in the settings', () => {
  it('plays the sample and says so', async () => {
    const one = await speaking()
    await one.act('try-voice', { voiceId: 'dry', text: 'Good morning.' })
    await one.see(() => one.hears.heard.length === 1)
    expect(one.hears.heard).toEqual(['Good morning.'])
    expect((await one.view()).sample).toBe('Playing now.')
    // As an agent would say it, also what comes after the page has its answer.
    const long = 'This part is long enough to stand alone, as you can hear. '.repeat(2)
    await one.act('try-voice', { voiceId: 'dry', text: `${long}\nThe fee is €19.90 this month.` })
    await one.see(() => one.hears.heard.at(-1)!.includes('nineteen euros'))
  })
})

describe('writing numbers out', () => {
  it('leaves a text as it stands when the library fails', () => {
    const text = 'The fee is €19.90 this month.'
    expect(writingOut('/nowhere', silentLogger)(text)(text)).toBe(text)
  })
})

describe('the parts a text is made in', () => {
  it('end where sentences do, short ones together', () => {
    const bracketed = [...parts('(I did not send it.) Saved [twice].\n()', (line) => line)]
    expect(bracketed).toEqual(['I did not send it. Saved twice.'])
    const long =
      'This sentence is quite long, so that it stands alone, whatever comes before or after it here.'
    const made = [...parts(`Done. It is saved.\n${long} ${long}`, (line) => line)]
    expect(made).toEqual(['Done. It is saved.', long, long])
  })
})
