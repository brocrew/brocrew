import { counted } from '../../src/main/database/window-work-reading'
import type { SessionStore } from '../../src/main/db/session-store'
import { WindowReadUnavailable } from '../../src/main/database/window-reads'
import type { AppDatabase } from '../../src/main/db/connection'
import { WindowReadEngine } from '../../src/main/db/window-read-engine'
import { windowWriterSampler } from '../../src/main/database/window-writer-stamp'
import type { TestHostDeps as RuntimeHostDeps } from './test-host'

/** Canonical snapshot reads for host fixtures; real-thread behavior is tested separately. */
export function snapshotWindowReads(
  file: string,
  writer: AppDatabase,
): Pick<RuntimeHostDeps, 'windowReader' | 'windowWriterStamp'> {
  const engine = new WindowReadEngine(file)
  return {
    windowReader: {
      read: async (query) => engine.read(query),
      close: async () => engine.close(),
    },
    windowWriterStamp: windowWriterSampler(writer, () => true),
  }
}

/** The open work a footer fixture is answered with; the real reader has its own parity test. */
export function footerCandidateReads(
  store: SessionStore,
  writer: AppDatabase,
): Pick<RuntimeHostDeps, 'windowReader' | 'windowWriterStamp'> {
  return {
    windowWriterStamp: windowWriterSampler(writer, () => true),
    windowReader: {
      read: async (query) => {
        if (query.kind !== 'pieces-given') throw new WindowReadUnavailable()
        return {
          kind: 'pieces-given',
          pieces: counted((unread) => {
            const openOf = (givers: readonly string[]) =>
              givers.flatMap((giver) => store.piecesGivenBy(giver, unread, 'open'))
            const open = openOf(query.givers)
            const holders = new Set(query.andTheirHolders ? open.map((piece) => piece.owner) : [])
            for (const giver of query.givers) holders.delete(giver)
            return [...open, ...openOf([...holders])]
          }),
        }
      },
      close: async () => {},
    },
  }
}
