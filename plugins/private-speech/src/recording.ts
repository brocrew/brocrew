import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import { EncodedPacketSink, FilePathSource, Input, MATROSKA, OGG, WEBM } from 'mediabunny'
import { OpusDecoder } from 'opus-decoder'

/** This file holds no sound that can be read here. */
export class Unreadable extends Error {}

/** What the engine listens at, in samples a second. */
export const RATE = 16_000

/** Dictation and voice messages: Opus sound in WebM or Ogg, read the same way on every computer. */
async function* opusSound(file: string): AsyncGenerator<Float32Array[]> {
  const input = new Input({ source: new FilePathSource(file), formats: [WEBM, MATROSKA, OGG] })
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => null)
    if (!track || track.codec !== 'opus') return
    const config = await track.getDecoderConfig()
    const channels = config?.numberOfChannels ?? 1
    if (channels > 2) return
    // Bytes 10 and 11 of an Opus header say how much of the beginning is only run-up.
    const header = config?.description
    const preSkip =
      header && header.byteLength >= 12
        ? (ArrayBuffer.isView(header)
            ? new DataView(header.buffer, header.byteOffset, header.byteLength)
            : new DataView(header)
          ).getUint16(10, true)
        : 0
    const decoder = new OpusDecoder({ sampleRate: RATE, channels, preSkip })
    await decoder.ready
    try {
      for await (const packet of new EncodedPacketSink(track).packets()) {
        const { channelData, samplesDecoded } = decoder.decodeFrame(packet.data)
        if (samplesDecoded) yield channelData
      }
    } finally {
      decoder.free()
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
    // The converter writes the sound last, behind the header block named "data".
    const head = Buffer.alloc(8192)
    const from = await fs.promises.open(plain)
    let start: number
    try {
      await from.read(head, 0, head.length, 0)
      start = head.indexOf('data') + 8
    } finally {
      await from.close()
    }
    if (start < 44) throw new Unreadable()
    let odd: Buffer = Buffer.alloc(0)
    for await (const read of fs.createReadStream(plain, { start, signal })) {
      const bytes = Buffer.concat([odd, read as Buffer])
      const samples = Float32Array.from(
        { length: bytes.length >> 1 },
        (_, at) => bytes.readInt16LE(at * 2) / 32768,
      )
      odd = bytes.subarray(samples.length * 2)
      yield [samples]
    }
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
  for await (const part of opusSound(file)) {
    signal.throwIfAborted()
    heard = true
    yield mono(part)
  }
  if (heard) return
  if (process.platform !== 'darwin') throw new Unreadable()
  for await (const part of macSound(file, scratch, signal)) yield mono(part)
}
