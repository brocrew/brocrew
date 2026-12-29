import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import manifest from '../manifest-template.json'
import { parts } from '../src/speech.js'
import { A, adminToken, B, boot, temporary } from './fixture.js'

/** A player that records what it plays and says, and holds each until let go. */
function player({ holding = false } = {}) {
  const heard: string[] = []
  const waiting: Array<() => void> = []
  const turn = (what: string, signal: AbortSignal) => {
    heard.push(what)
    if (!holding) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      waiting.push(resolve)
      const stopped = () => {
        const at = waiting.indexOf(resolve)
        if (at >= 0) waiting.splice(at, 1)
        reject(new Error('stopped'))
      }
      signal.addEventListener('abort', stopped, { once: true })
    })
  }
  return {
    heard,
    /** Lets the one that sounds now end. */
    next: () => waiting.shift()?.(),
    introAvailable: () => true,
    intro: (text: string, signal: AbortSignal) => turn('computer: ' + text, signal),
    play: (file: string, signal: AbortSignal) => turn(readFileSync(file, 'utf8'), signal),
  }
}
type Booted = Awaited<ReturnType<typeof boot>>

function read(f: Booted, text: string, agent = A) {
  const file = join(temporary(), 'answer.txt')
  writeFileSync(file, text)
  const cancel = new AbortController()
  const lines: unknown[] = []
  const done = (async () => {
    const response = await fetch(f.url + '/v1/speak', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file, agent }),
      signal: cancel.signal,
    })
    let rest = ''
    for await (const chunk of response.body!) {
      rest += Buffer.from(chunk).toString('utf8')
      const found = rest.split('\n')
      rest = found.pop()!
      lines.push(...found.map((line) => JSON.parse(line)))
    }
    if (rest) lines.push(JSON.parse(rest))
    return { status: response.status, lines }
  })().catch(() => ({ status: 0, lines }))
  return { lines, done, stop: () => cancel.abort() }
}
const long = (words: string) => `${words} `.repeat(60).trim()

it('offers reading aloud, with inputs no older app refuses and the sentence about it', () => {
  expect(manifest.hooks[1]).toEqual({
    id: 'read-aloud',
    kind: 'speech.speak',
    api: 1,
    optional: true,
    inputs: [],
  })
  const note = manifest.ui.texts.find(({ id }) => id === 'read-aloud-note')!.text
  expect(note).toMatch(/your credits.*read by your computer, and nothing is sent/)
})

it('cuts a long text into parts that keep every word and no broken character', () => {
  const text = [long('One sentence here.'), 'x'.repeat(5000), '🙂'.repeat(1500)].join('\n')
  const made = parts(text)
  expect(made[0].length).toBeLessThanOrEqual(300)
  expect(made.every((part) => part.length <= 2000 && part === part.trim())).toBe(true)
  expect(made.every((part) => part.isWellFormed())).toBe(true)
  expect(made.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
})

it('says whether any agent speaks through it', async () => {
  const f = await boot()
  expect((await f.request('/v1/speak', adminToken)).body).toEqual({ used: false })
  await f.call('choose_voice', { voice_id: 'voice-a' })
  expect((await f.request('/v1/speak', adminToken)).body).toEqual({ used: true })
  expect((await f.request('/v1/speak')).status).toBe(401)
})

it('reads in the agent’s voice, a long answer part by part', async () => {
  const sound = player()
  const f = await boot({ player: sound })
  await f.call('choose_voice', { voice_id: 'voice-a' })
  const text = long('Here is a sentence of the answer.')
  expect(await read(f, text).done).toEqual({
    status: 200,
    lines: [{ state: 'playing' }, { state: 'played' }],
  })
  expect(f.provider.syntheses.map((one) => one.voice)).toEqual(parts(text).map(() => 'voice-a'))
  expect(sound.heard).toEqual(parts(text).map((part) => 'fake-mp3:' + part))
})

it('reads an agent without a voice in the computer’s own, sending nothing out', async () => {
  const sound = player()
  const f = await boot({ player: sound, withKey: false })
  expect((await read(f, 'No voice yet.', B).done).lines).toEqual([
    { state: 'playing' },
    { state: 'played' },
  ])
  expect(sound.heard).toEqual(['computer: No voice yet.'])
  expect(f.provider.syntheses).toEqual([])
})

it('says why, where the computer’s voice would say nothing of another writing', async () => {
  const sound = player()
  const f = await boot({ player: sound, withKey: false })
  expect((await read(f, 'مرحبا بكم جميعا, OK?', B).done).lines).toEqual([
    { error: "Your computer's voice can't read this, and this agent has no ElevenLabs voice yet." },
  ])
  expect(sound.heard).toEqual([])
})

it('waits for who is speaking, and nobody is talked over', async () => {
  const sound = player({ holding: true })
  const f = await boot({ player: sound })
  const first = read(f, 'First.', B)
  await vi.waitFor(() => expect(sound.heard).toHaveLength(1))
  const second = read(f, 'Second.', B)
  await vi.waitFor(() => expect(second.lines).toEqual([{ state: 'waiting' }]))
  expect(sound.heard).toHaveLength(1)
  sound.next()
  await vi.waitFor(() => expect(second.lines).toContainEqual({ state: 'playing' }))
  sound.next()
  expect((await second.done).lines.at(-1)).toEqual({ state: 'played' })
  await first.done
})

it('stops when the app closes the request, and makes nothing further', async () => {
  const sound = player({ holding: true })
  const f = await boot({ player: sound })
  await f.call('choose_voice', { voice_id: 'voice-a' })
  const text = long('Here is a sentence of the answer.').repeat(4)
  expect(parts(text).length).toBeGreaterThan(3)
  const reading = read(f, text)
  await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(2))
  reading.stop()
  await reading.done
  // The next reading starts at once: the stopped one holds no place.
  const after = read(f, 'After.', B)
  await vi.waitFor(() => expect(sound.heard.at(-1)).toBe('computer: After.'))
  sound.next()
  await after.done
  expect(f.provider.syntheses).toHaveLength(2)
})

it('tells the person in a sentence why it cannot read', async () => {
  const f = await boot()
  await f.call('choose_voice', { voice_id: 'voice-a' })
  const refused = async (sentence: string) =>
    expect(await read(f, 'Words.').done).toEqual({ status: 502, lines: [{ error: sentence }] })
  f.provider.revoke('text_to_speech')
  await refused('Add Text to Speech to your ElevenLabs key.')
  f.provider.refuseWith(401, 'quota_exceeded')
  await refused('Your ElevenLabs credits are used up.')
  await f.apply({ action: 'remove-key' })
  await refused('Add your ElevenLabs key in Settings → Plugins.')
})
