import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import manifest from '../manifest-template.json'
import { adminToken, boot, fakeProvider, KEY, temporary } from './fixture.js'

const recording = () => {
  const file = join(temporary(), 'recording.webm')
  writeFileSync(file, 'made-up sound')
  return file
}
type Booted = Awaited<ReturnType<typeof boot>>
const transcribe = (f: Booted, file: unknown = recording()) =>
  f.request('/v1/transcribe', adminToken, { file })

it('offers dictation to the app, with the sentence about where recordings go', () => {
  expect(manifest.hooks.filter(({ kind }) => kind === 'speech.transcribe')).toEqual([
    { id: 'dictation', kind: 'speech.transcribe', api: 1, optional: true, inputs: ['audio'] },
  ])
  const note = manifest.ui.texts.find(({ id }) => id === 'dictation-note')!.text
  expect(note.length).toBeLessThanOrEqual(200)
  expect(note).toContain('keeps them')
})

it('turns a recording into its text, sending it to ElevenLabs only then', async () => {
  const f = await boot()
  expect(f.provider.recordings).toEqual([])
  expect(await transcribe(f)).toMatchObject({ status: 200, body: { text: 'What was said.' } })
  expect(f.provider.recordings).toEqual([
    {
      model: 'scribe_v2',
      events: 'false',
      name: 'recording.webm',
      type: 'audio/webm',
      bytes: 'made-up sound',
    },
  ])
  // More than one host frame: the app reads this answer with its own limit.
  const long = 'word '.repeat(10_000).trim()
  f.provider.hears(long)
  expect((await transcribe(f)).body).toEqual({ text: long })
})

it.each([
  ['voice note.OGG', 'recording.ogg', 'audio/ogg'],
  ['meeting.m4a', 'recording.m4a', 'audio/mp4'],
  ['film.mp4', 'recording.mp4', 'video/mp4'],
  ['sound.weird', 'recording', 'application/octet-stream'],
])('sends an agent’s %s by its own kind, and its whole length', async (given, name, type) => {
  const f = await boot()
  const file = join(temporary(), given)
  const sound = 'made-up sound '.repeat(200_000)
  writeFileSync(file, sound)
  expect((await transcribe(f, file)).status).toBe(200)
  expect(f.provider.recordings).toEqual([
    { model: 'scribe_v2', events: 'false', name, type, bytes: sound },
  ])
})

/** A WAV file as the app makes a piece: 44 bytes of header, then the samples. */
function wav(samples: Buffer, rate = 16_000) {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + samples.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(samples.length, 40)
  return Buffer.concat([head, samples])
}

it('sends a piece that comes as WAV on as raw sound, and another WAV as it is', async () => {
  const f = await boot()
  const put = (bytes: Buffer) => {
    const file = join(temporary(), 'piece.wav')
    writeFileSync(file, bytes)
    return file
  }
  const samples = Buffer.from('s'.repeat(400_000))
  expect((await transcribe(f, put(wav(samples)))).status).toBe(200)
  // Words about the recording, longer than any first read, before the sound.
  const note = Buffer.alloc(8 + 6000)
  note.write('LIST', 0)
  note.writeUInt32LE(6000, 4)
  const plain = wav(samples)
  expect(
    (await transcribe(f, put(Buffer.concat([plain.subarray(0, 36), note, plain.subarray(36)]))))
      .status,
  ).toBe(200)
  const other = wav(Buffer.from('o'.repeat(4000)), 44_100)
  expect((await transcribe(f, put(other))).status).toBe(200)
  expect(await transcribe(f, put(wav(Buffer.alloc(100))))).toMatchObject({
    status: 200,
    body: { text: '' },
  })
  expect(f.provider.recordings).toEqual([
    {
      model: 'scribe_v2',
      events: 'false',
      name: 'recording.pcm',
      type: 'application/octet-stream',
      format: 'pcm_s16le_16',
      bytes: samples.toString(),
    },
    expect.objectContaining({ name: 'recording.pcm', bytes: samples.toString() }),
    {
      model: 'scribe_v2',
      events: 'false',
      name: 'recording.wav',
      type: 'audio/wav',
      bytes: other.toString(),
    },
  ])
})

it('is for the app alone', async () => {
  const f = await boot()
  expect((await f.request('/v1/transcribe', undefined, { file: recording() })).status).toBe(401)
  expect(f.provider.recordings).toEqual([])
})

const refused = async (f: Booted, sentence: string, file?: unknown) => {
  const answer = await transcribe(f, file)
  expect(answer.status).toBeGreaterThanOrEqual(400)
  expect(answer.body).toEqual({ error: sentence })
}

it('tells the person in a sentence why there is no text', async () => {
  const f = await boot({ withKey: false })
  await refused(f, 'Add your ElevenLabs key in Settings → Plugins.')
  await f.apply({ action: 'save-key', key: KEY })
  const unread = "Couldn't read the recording."
  await refused(f, unread, join(temporary(), 'gone.webm'))
  await refused(f, unread, 7)
  expect(f.provider.recordings).toEqual([])

  f.provider.revoke('speech_to_text')
  await refused(f, 'Add Speech to Text to your ElevenLabs key.')
  f.provider.refuseWith(401, 'quota_exceeded')
  await refused(f, 'Your ElevenLabs credits are used up.')
  f.provider.refuseWith(403, 'forbidden')
  await refused(f, 'ElevenLabs refused your key. Check it in Settings → Plugins.')
  f.provider.refuseWith(500, 'server_error')
  await refused(f, "Couldn't turn this recording into text.")
})

it('says when ElevenLabs cannot be reached', async () => {
  const provider = await fakeProvider()
  // Nothing listens on this port.
  const f = await boot({ provider: { ...provider, baseUrl: 'http://127.0.0.1:1' }, withKey: false })
  await f.apply({ action: 'save-key', key: KEY })
  await refused(f, "Couldn't reach ElevenLabs. Check your internet connection.")
})

it('stays up when the saved key cannot be read', async () => {
  const f = await boot({ withKey: false })
  // A folder where the key file belongs: reading it fails, as an unreadable file does.
  mkdirSync(join(f.home, 'api-key'))
  await refused(f, "Couldn't turn this recording into text.")
  rmSync(join(f.home, 'api-key'), { recursive: true })
  await f.apply({ action: 'save-key', key: KEY })
  expect((await transcribe(f)).status).toBe(200)
})

it.each(['<html>Bad gateway</html>', '{}', 'null'])(
  'does not blame the connection for an answer with no text in it: %s',
  async (answer) => {
    const f = await boot()
    f.provider.answers(answer)
    await refused(f, "Couldn't turn this recording into text.")
  },
)

it('gives up on an answer that never comes', async () => {
  const f = await boot({ transcribeMs: 200 })
  f.provider.neverAnswers()
  await refused(f, 'ElevenLabs took too long to answer.')
})

it('drops its request to ElevenLabs when the app gives up', async () => {
  const f = await boot()
  f.provider.neverAnswers()
  const cancel = new AbortController()
  const asked = fetch(f.url + '/v1/transcribe', {
    method: 'POST',
    headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ file: recording() }),
    signal: cancel.signal,
  }).catch(() => 'cancelled')
  await vi.waitFor(() => expect(f.provider.recordings).toHaveLength(1))
  cancel.abort()
  expect(await asked).toBe('cancelled')
  await vi.waitFor(() => expect(f.provider.recordings[0].bytes).toBe('dropped'))
})

it('gives an agent the words of a voice message, from its path alone', async () => {
  const f = await boot()
  const file = join(temporary(), 'voice.ogg')
  writeFileSync(file, 'made-up sound')
  expect(await f.call('transcribe', { file })).toEqual({ text: 'What was said.' })
  expect(f.provider.recordings).toEqual([
    {
      model: 'scribe_v2',
      events: 'false',
      name: 'recording.ogg',
      type: 'audio/ogg',
      bytes: 'made-up sound',
    },
  ])
  const missing = join(temporary(), 'gone.ogg')
  expect(await f.refuse('transcribe', { file: missing })).toContain(
    `There is no file at ${missing}.`,
  )
  expect(f.provider.recordings).toHaveLength(1)
})
