import { Worker } from 'node:worker_threads'
import { PastWorkSearchReader } from '../../src/main/database/past-work-search-reader'
import type { TranscriptRead } from '../../src/shared/last-exchange'

async function main(): Promise<void> {
  const [, , bundle, file, session, query] = process.argv
  if (!bundle || !file || !session || !query)
    throw new Error('Missing transcript fixture arguments.')
  const worker = new Worker(bundle, {
    workerData: { file },
    resourceLimits: { maxOldGenerationSizeMb: 96 },
  })
  const reader = new PastWorkSearchReader(() => worker)
  try {
    const page = await reader.readTranscript(session, JSON.parse(query) as TranscriptRead)
    process.stdout.write(
      JSON.stringify({
        matched: page.matched,
        older: page.older,
        ordinals: page.turns.map((turn) => turn.at),
      }),
    )
  } finally {
    await reader.close()
  }
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
