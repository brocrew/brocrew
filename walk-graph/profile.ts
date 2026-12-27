import { writeFileSync } from 'node:fs'
import { Session } from 'node:inspector/promises'
import { join } from 'node:path'
import { threadId } from 'node:worker_threads'

const directory = process.env.BROCREW_BENCH_PROFILES
const seen = new Map<string, number>()

export function shouldProfile(kind: string): boolean {
  if (!directory || (kind !== 'forest' && kind !== 'forest-nodes')) return false
  const ordinal = (seen.get(kind) ?? 0) + 1
  seen.set(kind, ordinal)
  return kind === 'forest' ? ordinal === 1 || ordinal === 3 : ordinal === 2 || ordinal === 9
}

export async function profileRead<T>(kind: string, id: number, read: () => T): Promise<T> {
  const session = new Session()
  session.connect()
  try {
    await session.post('Profiler.enable')
    await session.post('Profiler.setSamplingInterval', { interval: 1_000 })
    await session.post('Profiler.start')
    try {
      return read()
    } finally {
      const { profile } = await session.post('Profiler.stop')
      writeFileSync(join(directory!, `${kind}-${threadId}-${id}.cpuprofile`), JSON.stringify(profile))
    }
  } finally {
    session.disconnect()
  }
}
