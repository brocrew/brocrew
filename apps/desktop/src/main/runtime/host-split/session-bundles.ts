import {
  type ExportAsked,
  type ExportedSession,
  providerName,
  type ImportedBundle,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { join } from 'node:path'
import {
  nativeExportSupport,
  noOwnRecord,
  linesAsRows,
  writeBundleExport,
  writeNativeExport,
  nativeExportPath,
  EmptyNativeTranscript,
  EXPORT_FRAME_BATCH,
  yieldToLoop,
  type SessionBundle,
} from '../../archive/export-session'
import { readBundleFile } from '../../archive/read-bundle'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import type { ResumableSession, SessionStore } from '../../db/session-store'
import type { BundleImports } from '../../database/index'
import type { RuntimeHostDeps } from '../host-dependencies'

type SessionBundlesDeps = {
  readonly store: Pick<
    SessionStore,
    | 'eventsFrom'
    | 'find'
    | 'findByProviderRef'
    | 'theActiveGeneration'
    | 'nextOrdinal'
    | 'recordedOne'
    | 'sourceSessionIds'
  >
} & Pick<RuntimeHostDeps, 'door' | 'exportDirectory' | 'nativeTranscriptPath' | 'newSessionId'>

/** What SessionBundles reaches in RuntimeHost, each read only when called. */
interface SessionBundlesHost {
  bundleImports(): BundleImports
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  providerHomeFor(
    session: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string | null
  announceStarredRecordsChanged(recordIds: Iterable<string>): void
}

/** Whole conversations written out as one bundle file, and bundles brought back in. */
export class SessionBundles {
  constructor(
    private readonly readDeps: () => SessionBundlesDeps,
    private readonly host: SessionBundlesHost,
  ) {}

  private get deps(): SessionBundlesDeps {
    return this.readDeps()
  }

  async exportSession(said: ExportAsked, cancelled: () => boolean): Promise<ExportedSession> {
    const betweenBatches = async (): Promise<void> => {
      await yieldToLoop()
      if (cancelled()) throw new Error('BroCrew is closing, so the export stopped.')
    }
    const { sessionId } = said
    const kind = said.exportKind
    const targetDir = this.deps.exportDirectory()
    if (this.deps.store.recordedOne(sessionId) === null) {
      throw new Error(`no recorded session: ${sessionId}`)
    }

    const row = this.deps.store.find(sessionId)
    if (!row) {
      throw new Error("This conversation can't be exported.")
    }

    // Read the provider file a window at a time rather than holding it whole.
    const home = this.host.providerHomeFor(row)
    if (home === null) {
      throw new Error('This conversation ran on a server, so there is nothing to export here.')
    }
    const notRead = noOwnRecord(row.provider)
    if (notRead !== undefined) throw new Error(`${notRead} There is no file of it to export.`)
    const path = this.deps.nativeTranscriptPath(row.provider, home, row.ref)
    if (path === null) {
      throw new Error(
        `${providerName(row.provider)}'s file for this conversation is gone, so there is nothing to export.`,
      )
    }
    const support = nativeExportSupport(row.provider)
    const meta = {
      sessionId,
      provider: row.provider,
      ref: row.ref,
      cwd: row.cwd,
      profileId: row.profileId,
      status: row.status,
      adoptedAt: row.adoptedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
    if (kind === 'bundle') {
      const sourceSessionIds = this.deps.store.sourceSessionIds(sessionId)
      const written = await writeBundleExport(
        join(targetDir, `${sessionId}.brobot-session.json`),
        {
          meta: { ...meta, ...(sourceSessionIds.length === 0 ? {} : { sourceSessionIds }) },
          format: support.format,
          frames: linesAsRows(path),
          // The ledger is windowed for the same reason the frames are: a bundle carries BOTH, so
          // streaming only the file would have been a bound in name only.
          ledger: (from, limit) => this.deps.store.eventsFrom(sessionId, from, limit),
          generation: () => this.deps.store.theActiveGeneration(sessionId),
        },
        { betweenBatches },
      )
      return {
        kind,
        path: written.path,
        frames: written.frames,
        ledgerEntries: written.ledgerEntries,
        resumable: false,
        note: 'Export includes provider records and BroCrew history.',
      }
    }

    const written = await writeNativeExport(
      nativeExportPath(row.provider, targetDir, row.ref, row.createdAt, path),
      linesAsRows(path, true),
      EXPORT_FRAME_BATCH,
      betweenBatches,
    ).catch((error: unknown) => {
      if (error instanceof EmptyNativeTranscript) {
        throw new Error(
          `${providerName(row.provider)}'s file for this conversation has no complete record, so there is nothing to export.`,
        )
      }
      throw error
    })
    return { kind, path: written.path, frames: written.frames, ledgerEntries: 0, ...support }
  }

  async importBundleFile(path: string): Promise<ImportedBundle> {
    const read = readBundleFile(path)
    if (!read.ok) return { ok: false, reason: read.reason }
    const existing = this.deps.store.findByProviderRef(
      read.bundle.meta.provider,
      read.bundle.meta.ref.sessionId,
    )
    const behind = existing === null ? undefined : this.bundleAheadOf(existing, read.bundle)
    try {
      const { sessionId } = await this.importBundle(read.bundle)
      return {
        ok: true,
        sessionId,
        already: existing !== null,
        ...(behind === undefined ? {} : { behind }),
        provider: read.bundle.meta.provider,
        cwd: read.bundle.meta.cwd,
        events: read.bundle.ledger.length,
      }
    } catch (error) {
      // `unreadable bundle version: N` arrives here, and it is the one refusal whose wording belongs
      // to `importBundle` rather than to the reader: that method owns the list of shapes it can read.
      return { ok: false, reason: errorMessage(error) }
    }
  }

  private bundleAheadOf(
    sessionId: string,
    bundle: SessionBundle,
  ): { held: number; inFile: number; heldAt: number | null; fileAt: number } | undefined {
    const held = this.deps.store.nextOrdinal(sessionId)
    const inFile = bundle.ledger.reduce((reach, entry) => Math.max(reach, entry.ordinal + 1), 0)
    if (inFile <= held) return undefined
    return {
      held,
      inFile,
      heldAt: this.deps.store.recordedOne(sessionId)?.updatedAt ?? null,
      fileAt: bundle.meta.updatedAt,
    }
  }

  async importBundle(bundle: SessionBundle, profileId?: string): Promise<{ sessionId: string }> {
    // Every shape we have ever written. A version-1 bundle (089) has no per-entry time, which is
    // a gap to fill rather than a reason to refuse a conversation we can read perfectly well —
    // and `created_at` is NOT NULL, so an unfilled gap would fail mid-import and leave a session
    // row with no events behind it.
    if (bundle.bundleVersion !== 1 && bundle.bundleVersion !== 2) {
      throw new Error(`unreadable bundle version: ${String(bundle.bundleVersion)}`)
    }
    const sourceIds = [bundle.meta.sessionId, ...(bundle.meta.sourceSessionIds ?? [])]
    const ledger = bundle.ledger.map((entry) => ({
      ordinal: entry.ordinal,
      event: entry.event,
      at: entry.at ?? bundle.meta.updatedAt,
    }))
    // The look for a conversation that already holds this provider ref and the write are one
    // command: a second import of the same bundle joins the first one's conversation.
    const taken = await this.host.bundleImports().takeIn(
      {
        provider: bundle.meta.provider,
        providerSessionId: bundle.meta.ref.sessionId,
        sourceIds,
        ledger,
      },
      {
        asNew: () => ({
          session: {
            id: this.deps.newSessionId(),
            provider: bundle.meta.provider,
            connectionId: this.deps.door.chosen(bundle.meta.provider).id,
            sessionId: bundle.meta.ref.sessionId,
            cwd: bundle.meta.cwd,
            profileId:
              profileId ??
              (bundle.meta.profileId === undefined ? DEFAULT_PROFILE_ID : bundle.meta.profileId),
            createdAt: bundle.meta.createdAt,
            updatedAt: bundle.meta.updatedAt,
            rotation: bundle.meta.ref.rotation,
          },
          sourceSessionId: bundle.meta.sessionId,
          sourceSessionIds: bundle.meta.sourceSessionIds,
          derivedThrough: bundle.raw.frames.length,
          // The times come from the bundle, not from now: a transferred conversation keeps the
          // timeline it had where it happened. A version-1 bundle carries none, so its entries take the
          // session's own recorded time — the closest thing to the truth that bundle contains.
          ledger,
        }),
      },
    )
    if (taken.already) return { sessionId: taken.sessionId }
    this.host.theWorldMoved('conversations')
    this.host.announceStarredRecordsChanged([taken.sessionId])
    return { sessionId: taken.sessionId }
  }
}
