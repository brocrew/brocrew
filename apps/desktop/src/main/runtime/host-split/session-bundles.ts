import {
  type ExportAsked,
  type ExportedSession,
  READING_SUFFIX,
  READING_NOTE,
  providerName,
  type ImportedBundle,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
// ⚑ **633 · the writer for the one export kind the RENDERER composes** — see that module for why
// this host writes bytes for it rather than folding a second transcript of its own.
import { writeReadingExport } from '../../archive/write-reading'
import { join } from 'node:path'
import {
  nativeExportSupport,
  linesAsRows,
  writeBundleExport,
  writeNativeExport,
  nativeExportPath,
  EmptyNativeTranscript,
  type SessionBundle,
} from '../../archive/export-session'
import { readBundleFile } from '../../archive/read-bundle'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { DEFAULT_PROFILE_ID } from '../../connections/homes'
import type { ResumableSession, SessionStore } from '../../db/session-store'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { BundleImports } from '../../database/bundle-imports'

type SessionBundlesDeps = {
  readonly store: Pick<
    SessionStore,
    'eventsFrom' | 'find' | 'findByProviderRef' | 'nextOrdinal' | 'recordedOne' | 'sourceSessionIds'
  >
} & Pick<RuntimeHostDeps, 'exportDirectory' | 'nativeTranscriptPath' | 'newSessionId'>

/** What SessionBundles reaches in RuntimeHost, each read only when called. */
interface SessionBundlesHost {
  bundleImports(): BundleImports
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  providerHomeFor(session: Pick<ResumableSession, 'adoptedAt' | 'profileId' | 'provider'>): string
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

  /**
   * Write a session back out (089): either as the provider's own file, or as one document that
   * depends on nothing. Both are read from the provider's own file, line by line, so a native export
   * is byte-identical to it; when that file is gone there is nothing to export, and the refusal says
   * so. What the file is good for differs by provider, and the result says which rather than leaving
   * "exported" to imply "restored".
   *
   * **Async since 053**, and the reason is a direct consequence of the bound: a session big enough
   * to need streaming is a session big enough that assembling it holds the thread that paints the
   * window for tens of seconds. That could not happen before, because on a session that size the
   * old whole-string version threw before it got started — so making the export POSSIBLE at that
   * scale is what made blocking at that scale possible too. It yields between window pulls now,
   * exactly as the sweep has since 046.
   */
  async exportSession(said: ExportAsked): Promise<ExportedSession> {
    const { sessionId } = said
    const kind = said.exportKind
    const targetDir = this.deps.exportDirectory()
    // 🔴 **706 · `recordedOne`, not `find` — `702` H-f's class, at this door** (`702` F-3).
    // ⛔ `find` answers *can resume use it*, and drops a row whose provider never named it — so the
    // palette's *"Export this conversation"* on an OPEN Claude conversation before Claude named it
    // (its first turn) was told *"no recorded session"* about the conversation on screen. ⚑ This
    // door's first question is *is it recorded*, and a stranger is still refused in the same words.
    if (this.deps.store.recordedOne(sessionId) === null) {
      throw new Error(`no recorded session: ${sessionId}`)
    }

    // 🔴 **633 · the readable kind, and the host WRITES it rather than composing it.**
    //
    // ⛔ **Before the provider's file and before `meta`**, deliberately: neither is a fact about this
    // kind. ⚑ A readable export carries no provider frames and no ledger entries of its own — it
    // is the renderer's fold of the ledger, already composed — so counting frames here would put a
    // number on the answer that describes a different file.
    //
    // ⚠️ **`resumable: false` is a MEASUREMENT and not a shrug**: Markdown is prose, no provider
    // reads it back, and `ExportedSession.note` exists precisely so *"exported"* is never read as
    // *"restored"*.
    if (said.exportKind === 'reading') {
      const outcome = await writeReadingExport(
        join(targetDir, `${sessionId}${READING_SUFFIX}`),
        said.body,
      )
      // ⛔ **A refusal is a THROW here and a sentence there**, which is this door's existing
      // posture: `exportSession` already throws for *the provider's file is gone*, and
      // `CommandPalette.vue` says in its own words that *"every main-side throw reaches the
      // renderer"*. ⚑ The sentence carries the size, which is what a person acts on.
      if (!outcome.ok) throw new Error(outcome.reason)
      return {
        kind,
        path: outcome.written.path,
        frames: 0,
        ledgerEntries: 0,
        resumable: false,
        note: READING_NOTE,
      }
    }

    // ⚑ **706 · the two kinds that carry the PROVIDER's id — and a row with none it can read.** A
    // native file is named by that id and a bundle is restored under it (`ExportableSession.ref`),
    // so `find`'s narrower answer is the right one HERE, and its null is said as what it is: the
    // provider never named the conversation, or its id no longer parses — never *"not recorded"*.
    const row = this.deps.store.find(sessionId)
    if (!row) {
      throw new Error("This conversation can't be exported.")
    }

    // ⚑ The provider's own file, wherever this row's home is — the person's own for a conversation
    // imported from it. Read a window at a time, never held whole.
    const path = this.deps.nativeTranscriptPath(
      row.provider,
      this.host.providerHomeFor(row),
      row.ref,
    )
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
      const written = await writeBundleExport(join(targetDir, `${sessionId}.brobot-session.json`), {
        meta: { ...meta, ...(sourceSessionIds.length === 0 ? {} : { sourceSessionIds }) },
        format: support.format,
        frames: linesAsRows(path),
        // The ledger is windowed for the same reason the frames are: a bundle carries BOTH, so
        // streaming only the file would have been a bound in name only.
        ledger: (from, limit) => this.deps.store.eventsFrom(sessionId, from, limit),
      })
      return {
        kind,
        path: written.path,
        // What was written, read off the writer.
        frames: written.frames,
        ledgerEntries: written.ledgerEntries,
        resumable: false,
        note: 'Export includes provider records and BroCrew history.',
      }
    }

    const written = await writeNativeExport(
      nativeExportPath(row.provider, targetDir, row.ref, row.createdAt, path),
      linesAsRows(path, true),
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

  /**
   * Take a bundle back in (089), as a session this app did not run — which is what it is.
   *
   * Recorded exactly like an adopted session (087), because the provenance is the same: the
   * conversation happened elsewhere, we hold a copy. Its ledger comes from the bundle rather than
   * being re-derived, so what comes back is what was exported. The provider's lines in the bundle
   * are not kept: no home here holds its file, so it can't be rebuilt or exported again.
   *
   * **All-or-nothing since 051** (048 §1 finding 5). This wrote the row, then one
   * committed transaction per ledger entry — and its idempotence check is the row. A failure after
   * entry N therefore left a conversation that stops mid-sentence behind a row that says "already
   * imported", so the next attempt returned that id without writing anything: a partial transcript
   * accepted as the history, permanently, with nothing reporting it. `importSnapshot` puts the
   * writes in one transaction, which does not make the failure less likely — it makes the state that
   * survived it impossible. There is no longer a moment when the row exists and the conversation
   * does not, so the early return below is a true statement rather than a hopeful one.
   */
  /**
   * ⛔ **Bring a bundle back — the half of the round trip that was never built** (214 §1).
   *
   * `213`: *"Export succeeded and BroBot described it as a self-contained copy… there was no
   * bundle/file import action or picker anywhere in the Sessions UI."* ⚑ **{@link importBundle} has
   * existed since `089` and had NO production caller** — `194` H4 says so in as many words while
   * reviewing it. The bytes were right the whole time; the door was missing.
   *
   * ## What this adds over `importBundle`, and why it is a separate method
   *
   * `importBundle` takes a `SessionBundle` — a value that is already known to be one. This takes a
   * PATH to a file a person chose, which is a completely different trust posture, so the reading
   * and the refusal live in {@link readBundleFile} and this is the seam that joins them to the
   * store. Splitting them is what lets the refusal be asserted without a database and the import be
   * asserted without a filesystem.
   *
   * ⚠️ **A refusal is a returned value, not an exception.** Every way this can say no is something
   * the person did — the wrong file, a file from a newer BroBot — and it belongs on the surface
   * that asked. The one thing that still throws is a store failure, which is not their business.
   *
   * ⚑ **`already: true` is not a failure and is not silence.** Re-importing the same conversation
   * returns the id it already has.
   *
   * ## 🔴 …and it used to say that about a file that was NEWER (236 §1)
   *
   * ⛔ **`194` H4 recorded it, `214` re-recorded it while adding the production caller that made it
   * reachable, and nobody read it back until `231` #7 went looking.** The dedup is by provider ref
   * and compared nothing else, so a bundle exported after a SECOND life of the conversation was
   * answered with *"you already have this"* — a sentence that was confidently wrong — and its new
   * half was dropped without a word.
   *
   * ## ⛔ The ruling: COMPARE and report; do not take it in
   *
   * ⚠️ **The defect is a false sentence, and what a false sentence needs is a true one.** The
   * comparison is two integers we already hold — `nextOrdinal` is how far our ledger goes,
   * `bundle.ledger.length` is how far the file's does — and it was simply never made. The reader
   * now learns WHICH copy is further on and by how much, which is the fact they were being denied.
   *
   * ⛔ **The two "take it in" designs were both rejected, and not for effort.**
   *  - **As a new generation** — `beginGeneration`/`promoteGeneration` exist and are callable from
   *    here, so this was available. ⚠️ A generation means *"a projection of the provider's file"*
   *    (065); a bundle's ledger is not that. Promoting one
   *    would REPLACE our ledger with the file's — losing anything ours holds that the file does not
   *    — while `derived`/`normalizerVersion` went on describing a derivation that never happened.
   *    Using a mechanism for something it does not mean is how `hasEvents` came to answer four
   *    different questions.
   *  - **Appending the new half** — two lives of one conversation have overlapping ordinals, and
   *    nothing in a bundle says which entries we already hold. Merging on a guess would write a
   *    transcript neither copy ever was. That is a real feature; it needs the store, and the store
   *    is not this dispatch's to change.
   *
   * ⚑ **Reporting forecloses neither.** When one of them is built, this comparison is the thing it
   * will branch on.
   *
   * ⚠️ **Counts, with the times carried alongside rather than deciding.** A count is what says the
   * conversation CONTINUED; `updatedAt` moves for reasons that are not new entries, so a re-export
   * of the same life would read as newer on time alone. Both are handed to the surface, because a
   * person reading *"the file holds 3 more"* wants to know when — and only the count decides.
   */
  async importBundleFile(path: string): Promise<ImportedBundle> {
    const read = readBundleFile(path)
    if (!read.ok) return { ok: false, reason: read.reason }
    const existing = this.deps.store.findByProviderRef(
      read.bundle.meta.provider,
      read.bundle.meta.ref.sessionId,
    )
    // ⛔ **Read BEFORE the import**, like `existing` itself: on the new-conversation path the row
    // this would measure is the one we are about to write, and comparing a bundle against the copy
    // of itself we just made would answer "the same" about every first import.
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

  /**
   * ⛔ **Is this file further on than the row we already hold?** (236 §1) — or `undefined` when it
   * is not, which is every ordinary re-import.
   *
   * ⚠️ **Strictly greater, never "different".** A file with FEWER entries is an older export and
   * needs no sentence of its own; *"you already have this"* is exactly true about it. Only an
   * ahead-ness a person could act on is worth interrupting them with.
   *
   * ⚑ **REACH on both sides, and the first version of this compared two different things** (found
   * reviewing this diff). `nextOrdinal` is `max(ordinal) + 1` — how far our ledger goes — and it was
   * being compared against `bundle.ledger.length`, which is how many rows the file has. Those agree
   * for every ledger this app writes, because ordinals are gap-free per session; they do not agree
   * for a file that has been edited, and a number in a sentence has to be true about the file it
   * was handed rather than about the file it expected. ⚠️ `nextOrdinal` is also scoped to the
   * ACTIVE generation, which is the one a reader is reading — so it is the right side of the
   * comparison as well as the cheap one.
   */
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
            sessionId: bundle.meta.ref.sessionId,
            cwd: bundle.meta.cwd,
            // ⛔ **An explicit `null` in the bundle SURVIVES; only a missing field defaults** (188 §1,
            // from 168 L5). `?? DEFAULT_PROFILE_ID` on the bundle's own value could not tell "this
            // conversation lived in the user's own home" from "this bundle does not say", and answered
            // `'default'` to both — so a bundle exported from a `~/.claude` row came back claiming a
            // home of ours while its file still sat in the user's home: two answers for where one
            // conversation lives. The third
            // fallback stays for a bundle whose `meta` predates the field, where absent really is
            // unknown — and `undefined` would otherwise reach a `NOT NULL`-free column as a silent hole.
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
    // A conversation starred before it was here is readable now, as after a home import.
    this.host.announceStarredRecordsChanged([taken.sessionId])
    return { sessionId: taken.sessionId }
  }
}
