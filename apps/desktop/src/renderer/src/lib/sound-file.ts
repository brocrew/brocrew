/** Sound as every engine reads it without a decoder: 16 bit, one channel, this many a second. */
const RATE = 16_000
const HEAD = 44

/** Sound at {@link RATE}, from -1 to 1, as a WAV file. */
function wave(samples: Float32Array): ArrayBuffer {
  const file = new DataView(new ArrayBuffer(HEAD + samples.length * 2))
  const text = (at: number, word: string): void => {
    for (let i = 0; i < word.length; i++) file.setUint8(at + i, word.charCodeAt(i))
  }
  text(0, 'RIFF')
  file.setUint32(4, HEAD - 8 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  file.setUint32(16, 16, true)
  file.setUint16(20, 1, true)
  file.setUint16(22, 1, true)
  file.setUint32(24, RATE, true)
  file.setUint32(28, RATE * 2, true)
  file.setUint16(32, 2, true)
  file.setUint16(34, 16, true)
  text(36, 'data')
  file.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, i) =>
    file.setInt16(HEAD + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 0x7fff), true),
  )
  return file.buffer
}

/** A recording of the window's own as a WAV file, for an engine that cannot read WebM. */
export async function asSoundFile(recording: Blob): Promise<ArrayBuffer> {
  const whole = await recording.arrayBuffer()
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(whole)
  return wave(sound.getChannelData(0))
}
