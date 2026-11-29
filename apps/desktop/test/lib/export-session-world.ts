import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach } from 'vitest'
import { claudeProjectDirName } from '@brobot2/runtime/claude'
import { nativeTranscriptPath } from '../../src/main/archive/native-file'
import { openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { discoverEveryHomeIn } from '../helpers/discover-every-home'
import {
  homesPerProfileUnder,
  hostsOverAScratchDatabase,
  providerConfigOf,
} from './hosts-over-a-scratch-database'

const here = dirname(fileURLToPath(import.meta.url))
const migrations = join(here, '../../src/main/db/migrations')

export type ExportTranscriptFixture = { sessionId: string; cwd: string; text: string }

export function exportSessionWorld(transcriptFixture: () => ExportTranscriptFixture) {
  let userData: string
  const scratch = hostsOverAScratchDatabase('brobot2-export-')

  function plantFixture(): string {
    const fixture = transcriptFixture()
    const home = join(userData, 'provider-homes', 'default', 'default', 'claude')
    const projectDir = join(home, 'projects', claudeProjectDirName(fixture.cwd))
    mkdirSync(projectDir, { recursive: true })
    const path = join(projectDir, `${fixture.sessionId}.jsonl`)
    writeFileSync(path, fixture.text)
    return path
  }

  function buildHost(
    overrides: Partial<ConstructorParameters<typeof RuntimeHost>[0]> = {},
    ownStore: SessionStore = scratch.store,
  ) {
    return scratch.host({
      store: ownStore,
      discoverSessions: () => discoverEveryHomeIn(userData),
      nativeTranscriptPath,
      ...homesPerProfileUnder(() => userData),
      readProviderConfig: providerConfigOf('CLAUDE_CONFIG_DIR', 'programmatic'),
      ...overrides,
    })
  }

  /** Import the real transcript and hand back the session it was recorded as. */
  async function archivedSession(): Promise<string> {
    plantFixture()
    await buildHost().adoptSessions()
    return scratch.store.resumable()[0]?.sessionId ?? ''
  }

  beforeEach(() => {
    userData = join(scratch.dir, 'userData')
    mkdirSync(userData, { recursive: true })
  })

  /** A second database, standing in for the other machine. */
  const otherMachine = (name: string): { store: SessionStore; host: RuntimeHost } => {
    const otherDb = scratch.alsoClose(openDatabase(join(scratch.dir, name)))
    applyMigrations(otherDb, migrations)
    const other = createSessionStore(otherDb)
    return { store: other, host: buildHost({ store: other }, other) }
  }

  return {
    scratch,
    get userData() {
      return userData
    },
    plantFixture,
    buildHost,
    archivedSession,
    otherMachine,
  }
}
