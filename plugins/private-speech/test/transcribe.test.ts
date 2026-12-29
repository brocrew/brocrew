import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { wav } from '../src/pieces.js'
import { RATE } from '../src/recording.js'
import { downloadServer, plugin } from './fixture.js'

const recording = (name: string) => fileURLToPath(new URL(`recordings/${name}`, import.meta.url))
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
async function ready(
  options: Parameters<typeof plugin>[0] = {},
  engineIs?: Parameters<typeof plugin>[1],
) {
  const { engine } = await downloadServer()
  const one = await plugin({ engine, ...options }, engineIs)
  await one.act('download')
  await one.until('ready')
  const starts = () =>
    one.program
      .notes()
      .filter((line) => line.startsWith('start'))
      .map((line) => Number(line.split(' ')[1]))
  const heard = () => one.program.notes().filter((line) => line.startsWith('piece'))
  return { ...one, starts, heard, latest: () => starts().at(-1)! }
}

// The stand-in for the engine's program is a script, which Windows doesn't start.
describe.skipIf(process.platform === 'win32')('a recording', () => {
  it('becomes text, from the microphone and from a voice message', async () => {
    const one = await ready()
    for (const [name, text] of [
      ['short.webm', 'piece 1'],
      ['short.ogg', 'piece 2'],
    ]) {
      const answer = await one.transcribe(recording(name))
      expect(await answer.json()).toEqual({ text })
      expect(answer.status).toBe(200)
    }
    // One start for both, with both files of the engine in place.
    expect(one.program.notes().filter((line) => line.startsWith('start'))).toEqual([
      expect.stringMatching(/^start \d+ true true$/),
    ])
    const seconds = one.heard().map((line) => Number(line.split(' ')[1]))
    for (const length of seconds) expect(length).toBeCloseTo(3, 0)
  })

  it.runIf(process.platform === 'darwin')('may be any kind macOS plays', async () => {
    const one = await ready()
    expect(await (await one.transcribe(recording('short.m4a'))).json()).toEqual({ text: 'piece 1' })
    expect(fs.readdirSync(one.folders.scratch)).toEqual([])
  })

  it('may be a live piece, and one without words is no fault', async () => {
    const one = await ready({}, { wordless: true })
    const piece = path.join(one.folders.home, 'piece.wav')
    const tone = Float32Array.from({ length: 2 * RATE }, (_, at) => Math.sin(at / 6) / 3)
    fs.writeFileSync(piece, wav(tone))
    expect(await (await one.transcribe(piece)).json()).toEqual({ text: 'piece 1' })
    expect(Number(one.heard()[0].split(' ')[1])).toBeCloseTo(3, 1)
    fs.writeFileSync(piece, wav(new Float32Array(2 * RATE)))
    expect(await (await one.transcribe(piece)).json()).toEqual({ text: '' })
  })

  it('may be the beginning of one that is still being recorded', async () => {
    const one = await ready()
    const whole = fs.readFileSync(recording('long.webm'))
    const begun = path.join(one.folders.home, 'begun.webm')
    // Wherever it is cut: all sound up to there is heard. The whole one is 84.5 seconds long.
    for (const part of [0.05, 0.0703, 0.1117]) {
      const before = one.heard().length
      fs.writeFileSync(begun, whole.subarray(0, Math.floor(whole.length * part)))
      expect((await one.transcribe(begun)).status).toBe(200)
      const seconds = one
        .heard()
        .slice(before)
        .map((line) => Number(line.split(' ')[1]))
      expect(seconds).toHaveLength(1)
      expect(Math.abs(seconds[0] - 84.5 * part)).toBeLessThan(1.5)
    }
  })

  it('that isn’t one is told in a sentence', async () => {
    const one = await ready()
    const file = path.join(one.folders.home, 'letter.webm')
    fs.writeFileSync(file, 'Dear reader')
    const answer = await one.transcribe(file)
    expect(answer.status).toBe(415)
    expect(await answer.json()).toEqual({
      error: "Private Speech can't read this kind of recording.",
    })
    expect((await one.transcribe(path.join(one.folders.home, 'nothing.webm'))).status).toBe(400)
  })

  it('before the download says what to do', async () => {
    const { engine } = await downloadServer()
    const one = await plugin({ engine })
    const answer = await one.transcribe(recording('short.webm'))
    expect(answer.status).toBe(409)
    expect((await answer.json()).error).toContain('Download speech to text first')
    expect(one.program.notes()).toEqual([])
  })

  it('takes turns with a long one, piece by piece', async () => {
    const one = await ready()
    const long = one.transcribe(recording('long.webm'))
    while (one.heard().length < 1) await new Promise((resolve) => setTimeout(resolve, 5))
    const short = await (await one.transcribe(recording('short.webm'))).json()
    const all = (await (await long).json()).text
    // The short one was heard while pieces of the long one were still waiting.
    expect(all.split('piece ').filter(Boolean).length).toBeGreaterThan(2)
    expect(Number(short.text.split(' ')[1])).toBeLessThan(Number(all.trim().split(' ').at(-1)))
  })

  it('keeps its text when one piece has no words', async () => {
    const one = await ready({}, { wordless: true })
    const answer = await one.transcribe(recording('long.webm'))
    expect(answer.status).toBe(200)
    expect((await answer.json()).text).toMatch(/^piece 1 piece 3/)
  })

  it('stops when the person cancels', async () => {
    const one = await ready()
    const cancel = new AbortController()
    const long = one.transcribe(recording('long.webm'), cancel.signal).catch(() => 'cancelled')
    while (one.heard().length < 1) await new Promise((resolve) => setTimeout(resolve, 5))
    cancel.abort()
    expect(await long).toBe('cancelled')
    const until = one.heard().length + 1
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(one.heard().length).toBeLessThanOrEqual(until)
  })
})

describe.skipIf(process.platform === 'win32')('the engine’s program', () => {
  it('starts once after the download, before anybody records', async () => {
    const one = await ready()
    while (!one.starts().length) await new Promise((resolve) => setTimeout(resolve, 10))
    await one.transcribe(recording('short.webm'))
    expect(one.starts()).toHaveLength(1)
  })
  it('is let go after a while, and starts again for the next recording', async () => {
    const one = await ready({ idleMs: 50 })
    await one.transcribe(recording('short.webm'))
    const first = one.latest()
    while (alive(first)) await new Promise((resolve) => setTimeout(resolve, 10))
    expect((await one.transcribe(recording('short.webm'))).status).toBe(200)
    expect(one.latest()).not.toBe(first)
  })
  it('ends with the plugin', async () => {
    const one = await ready()
    await one.transcribe(recording('short.webm'))
    const [first] = one.starts()
    expect(alive(first)).toBe(true)
    await one.close()
    expect(alive(first)).toBe(false)
  })
  it('ends before its files are deleted', async () => {
    const one = await ready()
    await one.transcribe(recording('short.webm'))
    const [first] = one.starts()
    await one.act('delete')
    expect(alive(first)).toBe(false)
    expect((await one.view()).speech.state).toBe('none')
  })
  it('ends at once when deleted while it is still starting', async () => {
    const { engine } = await downloadServer()
    // Never answers, and says that it runs.
    const one = await plugin({ engine }, { script: '#!/bin/sh\necho $$ > pid\nexec sleep 60\n' })
    await one.act('download')
    const pid = path.join(one.folders.scratch, 'pid')
    while (!fs.existsSync(pid) || !fs.readFileSync(pid, 'utf8').trim())
      await new Promise((resolve) => setTimeout(resolve, 10))
    const began = performance.now()
    expect((await one.act('delete')).status).toBe(200)
    expect(performance.now() - began).toBeLessThan(2000)
    expect(alive(Number(fs.readFileSync(pid, 'utf8')))).toBe(false)
    expect((await one.view()).speech.state).toBe('none')
  })
  it('that doesn’t start is told in a sentence', async () => {
    const { engine } = await downloadServer()
    const one = await plugin({ engine }, { script: '#!/bin/sh\nexit 1\n' })
    await one.act('download')
    await one.until('ready')
    const answer = await one.transcribe(recording('short.webm'))
    expect(answer.status).toBe(503)
    expect((await answer.json()).error).toContain("couldn't start")
  })
  it('is started afresh after it died', async () => {
    const one = await ready()
    await one.transcribe(recording('short.webm'))
    process.kill(one.starts()[0], 'SIGKILL')
    while (alive(one.starts()[0])) await new Promise((resolve) => setTimeout(resolve, 5))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect((await one.transcribe(recording('short.webm'))).status).toBe(200)
  })
})
