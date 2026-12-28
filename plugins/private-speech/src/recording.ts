import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import { EncodedPacketSink, FilePathSource, Input, MATROSKA, OGG, WAVE, WEBM } from 'mediabunny'
import { OpusDecoder } from 'opus-decoder'

/** This file holds no sound that can be read here. */
export class Unreadable extends Error {}

/** What the engine listens at, in samples a second. */
export const RATE = 16_000

/**
 * Dictation, live pieces and voice messages, read the same way on every computer: Opus sound in WebM
 * or Ogg, and WAV as the engine listens to it. Anything else gives nothing.
 */
async function* knownSound(file: string): AsyncGenerator<Float32Array[]> {
  const input = new Input({
    source: new FilePathSource(file),
    formats: [WEBM, MATROSKA, OGG, WAVE],
  })
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => null)
    const config = await track?.getDecoderConfig()
    if (!track || !config) return
    const { sampleRate, numberOfChannels: channels } = config
    const packets = new EncodedPacketSink(track).packets()
    if (track.codec === 'pcm-s16' && sampleRate === RATE && channels === 1) {
      for await (const { data } of packets) {
        const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength)
        const sample = (_: unknown, at: number) => bytes.getInt16(at * 2, true) / 32768
        yield [Float32Array.from({ length: data.byteLength >> 1 }, sample)]
      }
    } else if (track.codec === 'opus' && channels <= 2) {
      const decoder = new OpusDecoder({ sampleRate: RATE, channels })
      await decoder.ready
      try {
        for await (const packet of packets) {
          const { channelData, samplesDecoded } = decoder.decodeFrame(packet.data)
          if (samplesDecoded) yield channelData
        }
      } finally {
        decoder.free()
      }
    }
  } finally {
    input.dispose()
  }
}

/** Everything else macOS can play, turned into plain sound by its own converter. */
async function* macSound(
  file: string,
  scratch: string,
  signal: AbortSignal,
): AsyncGenerator<Float32Array[]> {
  const plain = path.join(scratch, `${randomBytes(8).toString('hex')}.wav`)
  try {
    const args = ['-f', 'WAVE', '-d', `LEI16@${RATE}`, '-c', '1', '--mix', file, plain]
    await promisify(execFile)('/usr/bin/afconvert', args, { signal }).catch(() => {
      signal.throwIfAborted()
      throw new Unreadable()
    })
    yield* knownSound(plain)
  } finally {
    await fs.promises.rm(plain, { force: true })
  }
}

/** A recording as one channel of sound, part by part, so that an hour never stands in memory. */
export async function* sound(
  file: string,
  scratch: string,
  signal: AbortSignal,
): AsyncGenerator<Float32Array> {
  let heard = false
  const mono = (channels: Float32Array[]) =>
    channels.length === 1
      ? channels[0]
      : channels[0].map((left, at) => (left + channels[1][at]) / 2)
  for await (const part of knownSound(file)) {
    signal.throwIfAborted()
    heard = true
    yield mono(part)
  }
  if (heard) return
  if (process.platform !== 'darwin') throw new Unreadable()
  for await (const part of macSound(file, scratch, signal)) {
    signal.throwIfAborted()
    yield mono(part)
  }
}
