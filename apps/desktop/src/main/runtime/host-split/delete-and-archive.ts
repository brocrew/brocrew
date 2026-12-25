import { errorMessage } from '@brobot2/runtime/wire-values'
import { LedgerWrites } from './ledger-writes'
import type { LeftOnAServer, RuntimeHostDeps } from '../host-dependencies'
import { type SessionEnding } from '../session-disclosures'
import { type Caller } from '../conversation-caller'
import { providerDefinitions } from '../../providers/index'
import { join } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { providerSchema, type Provider } from '@brobot2/shared'
import { type ArchivedConversations } from '../../archived-file'
import {
  type FileLeft,
  memoryNotesOf,
  providerFilesOf,
  removeFromHome,
} from '../../conversation-files'
import type { TreeDeleted } from '../../database/index'
import type { ResumableSession, WorkRow } from '../../db/session-store'
import type { DeleteOutcome, DeletePart, DeleteVerdict } from '../../../shared/conversation-archive'
import { PROVIDER_NAME } from '../../../shared/runtime-ipc'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { LinkAnswers } from '../link-answers'
import { type WhatMadeItFalse } from '../reply-rails'
import type { PieceAConversationGave } from '../../../shared/task-contracts'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { type HostedSession } from './hosted-session'
import { type SetAsideFor } from './reopens'
import { NEWER_WORDS_AFTER_A_DELETE } from './wakes-and-restarts'
import { A_SERVICE_IT_MAY_BE, A_SERVICE_IT_STAYS } from './services-and-records'
import { type SessionSlot } from './session-slot'
import { FinalizeAndArchive } from './finalize-and-archive'
import { LibraryImport } from './library-import'
import { counted } from '../../../shared/count-words'
import { type TakeBackReady, type PieceEndings } from './piece-endings'
import type { ServiceStarts } from './service-starts'

type DeleteAndArchiveDeps = Pick<RuntimeHostDeps, 'door' | 'resourcesRoot' | 'store'>

/** What DeleteAndArchive reaches in RuntimeHost, each read only when called. */
interface DeleteAndArchiveHost {
  aTakeBackReady: PieceEndings['aTakeBackReady']
  afterTheTakeBackIsDown(ready: TakeBackReady, show: () => void, itsGiverStays: boolean): boolean
  forgetTheConversations(ids: readonly string[]): Promise<void>
  markNormalPoolsRemoving(pools: readonly { identity: string; giver: string }[]): void
  /** Where those of the tree that ran on a server are found there, read before they are deleted. */
  whatADeleteLeaves(tree: readonly string[]): readonly LeftOnAServer[]
  /** Ends them there now, or once their server is back. */
  endWhatADeleteLeft(tree: readonly string[], left: readonly LeftOnAServer[]): void
  moveTheListing(): void
  moveThePersons(): void
  normalPoolsInTree(tree: readonly string[]): readonly { identity: string; giver: string }[]
  pieceNamed(spelled: string): WorkRow | null
  providerHomeFor(
    row: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string | null
  settleBeforeUse(owner: string): Promise<void>
  settlePieceBeforeUse(spelled: string): Promise<void>
  settledForAPersonsWrite(conversation: string): Promise<void>
  stopTheTree(tree: readonly string[]): Promise<void>
  takeBackWhatALaterFactMadeFalse(piece: PieceAConversationGave, fact: WhatMadeItFalse): void
  takeTheProfileExecution(): void
  tellItsGiverThePieceEnded: PieceEndings['tellItsGiverThePieceEnded']
  tellOfTheTakeBack: PieceEndings['tellOfTheTakeBack']
  theServiceConversationIs: ServiceStarts['theServiceConversationIs']
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatToCallTheConversation(conversation: string): string
  writeTheTakeBack(ready: TakeBackReady): () => void
  aTurnWentIn(): WeakSet<HostedSession>
  archived(): ArchivedConversations
  finalizeAndArchive(): FinalizeAndArchive
  ledgerWrites(): LedgerWrites
  libraryImport(): LibraryImport
  linkAnswers(): LinkAnswers
  recordDeletions(): Map<Promise<DeleteOutcome>, () => void>
  settingAside(): Map<string, SetAsideFor>
  slots(): Map<string, SessionSlot>
  startsInFlight(): Map<string, Promise<string>>
  startupRepairs(): Set<string>
}

/**
 * Deleting a conversation and everything hanging below it, and the checks, the stop, the record and
 * what is told afterwards.
 */
export class DeleteAndArchive {
  constructor(
    private readonly readDeps: () => DeleteAndArchiveDeps,
    private readonly host: DeleteAndArchiveHost,
  ) {}

  private get deps(): DeleteAndArchiveDeps {
    return this.readDeps()
  }

  aLaunchThatWroteNothing(session: HostedSession, ending: SessionEnding): string | null {
    if (ending === 'close-timeout' || ending === 'stream-failed') return null
    const asked = session.handle.launchedAs ?? null
    if (asked === null || session.handle.ref !== null || this.host.aTurnWentIn().has(session))
      return null
    return asked
  }

  carryOnAfterTheStop(conversations: readonly string[], earlierWordsEndBecause: string): void {
    return this.host.finalizeAndArchive().carryOnAfterTheStop(conversations, earlierWordsEndBecause)
  }

  deleteVerdict(sessionId: string): DeleteVerdict {
    const refused = (refusal: string): DeleteVerdict => ({ ok: false, refusal })
    if (this.deps.store.recordedOne(sessionId) === null) {
      return refused('There is no conversation by that name to delete.')
    }
    const name = (conversation: string): string => this.host.whatToCallTheConversation(conversation)
    const firstParent = this.deps.store.parentOf(sessionId)
    if (firstParent !== null) {
      let top = firstParent
      for (let parent = this.deps.store.parentOf(top); parent !== null;) {
        top = parent
        parent = this.deps.store.parentOf(top)
      }
      const topName = name(top)
      return refused(
        `${name(sessionId)} was started as a helper, so it is deleted only with ${topName}, the ` +
          `conversation at the top of its tree: delete ${topName}, or archive this one.`,
      )
    }
    const tree = this.deps.store.conversationTree(sessionId)
    const parts: DeletePart[] = []
    const helpers = tree
      .slice(1)
      .map((conversation) => ({ conversation, name: name(conversation) }))
    parts.push({
      id: 'records',
      kind: 'records',
      conversation: sessionId,
      says:
        `Its messages, pieces of work and the files kept for them, and its questions` +
        (helpers.length === 0
          ? '.'
          : `, with the same of the ${counted(helpers.length, 'helper')} below it: ${helpers.map((helper) => helper.name).join(', ')}.`),
      paths: [],
      bytes: null,
    })
    const stays = ['Copies of what it sent to other conversations stay in theirs.']
    const cannot = [
      'The recovery copies in the data folder still hold its records until newer copies replace ' +
        'them; restoring one would bring those records back, but not the files a delete removes. ' +
        'A delete doesn’t remove them: each is a copy of all your conversations, so removing one ' +
        'would take every other conversation’s recovery point with it.',
    ]
    const providers = new Set<Provider>()
    for (const conversation of tree) {
      const row = this.deps.store.recordedOne(conversation)
      if (row === null) continue
      providers.add(row.provider)
      if (row.foundInUserHome) {
        stays.push(
          `${name(conversation)}’s transcript in your own ${PROVIDER_NAME[row.provider]} folder: ` +
            'BroCrew never changes your own folders.',
        )
        continue
      }
      const home = this.host.providerHomeFor(row)
      if (home === null) {
        // Its transcript and notes are on the server, and removing a conversation deletes nothing there.
        stays.push(`${name(conversation)}’s files on the server: BroCrew deletes nothing there.`)
        continue
      }
      const sessions = this.deps.store.providerSessionsOf(conversation)
      const files = providerFilesOf(row.provider, home, sessions)
      if (files.length > 0) {
        parts.push({
          id: `files:${conversation}`,
          kind: 'provider-files',
          conversation,
          says:
            `${name(conversation)}’s transcript and what ${PROVIDER_NAME[row.provider]} kept for it ` +
            `in its agent’s folder (${counted(files.length, 'item')}).`,
          paths: files.map((file) => file.path),
          bytes: files.reduce((total, file) => total + file.bytes, 0),
        })
      }
      for (const note of memoryNotesOf(row.provider, home, sessions)) {
        parts.push({
          id: `note:${note.path}`,
          kind: 'memory-note',
          conversation,
          says:
            `A memory note ${name(conversation)} wrote: “${note.name}”` +
            (note.description === null ? '.' : ` — ${note.description}`),
          paths: [note.path],
          bytes: note.bytes,
        })
      }
    }
    for (const provider of providerSchema.options) {
      if (!providers.has(provider)) continue
      cannot.push(...providerDefinitions[provider].transcripts.whatDeletionLeaves())
    }
    if (parts.some((part) => part.kind === 'provider-files')) {
      stays.push(
        'A transcript you keep while deleting the records is found again as a conversation the ' +
          'next time BroCrew checks its agents’ folders.',
      )
    }
    const ends = [
      ...tree.flatMap((conversation) =>
        this.host.slots().has(conversation)
          ? [
              `${name(conversation)} is running: it is stopped first if the records or its ` +
                'transcript are ticked.',
            ]
          : [],
      ),
      ...this.questionsOthersAskedOf(sessionId).map(
        ({ asker, recipient }) =>
          `The question ${name(asker)} asked ${recipient === sessionId ? 'it' : name(recipient)} ends unanswered.`,
      ),
    ]
    return {
      ok: true,
      conversation: sessionId,
      name: name(sessionId),
      helpers,
      parts,
      ends,
      stays,
      cannot,
    }
  }

  deleteConversation(
    sessionId: string,
    ticked: readonly string[],
    by: Caller,
  ): Promise<DeleteOutcome> {
    if (!ticked.includes('records')) return this.deleteSelectedParts(sessionId, ticked, by)
    let stopWaiting!: () => void
    const quitReachedProviderBound = new Promise<void>((resolve) => {
      stopWaiting = resolve
    })
    const deletion = this.deleteSelectedParts(sessionId, ticked, by, quitReachedProviderBound)
    this.host.recordDeletions().set(deletion, stopWaiting)
    const settled = () => this.host.recordDeletions().delete(deletion)
    void deletion.then(settled, settled)
    return deletion
  }

  /** Each piece held outside `tree` below its work waits out what a take-back waits out first. */
  async untilWhatHangsBelowCanBeTakenBack(tree: readonly string[]): Promise<void> {
    for (const piece of this.deps.store.piecesHeldOutsideBelow(tree)) {
      if (this.host.startupRepairs().size > 0) await this.host.settlePieceBeforeUse(piece)
    }
  }

  whatHangsBelowReady(
    tree: readonly string[],
    by: Caller,
  ): { readonly ready: readonly TakeBackReady[] } | { readonly waits: () => Promise<unknown> } {
    const ready: TakeBackReady[] = []
    for (const piece of this.deps.store.piecesHeldOutsideBelow(tree)) {
      const one = this.host.aTakeBackReady(piece, by)
      if (one.ok) {
        ready.push(one)
        continue
      }
      const { rail } = one.outcome.refused
      if (
        rail === 'that-piece-was-already-answered' ||
        rail === 'that-piece-was-already-closed' ||
        rail === 'that-piece-was-already-taken-back'
      )
        continue
      const row = this.host.pieceNamed(piece)
      if (row !== null && rail === 'that-conversation-has-not-started')
        return { waits: () => this.host.settledForAPersonsWrite(row.owner) }
      if (row !== null && rail === 'that-work-is-being-sent')
        return {
          waits: () => this.host.slots().get(row.owner)?.session?.flushing ?? Promise.resolve(),
        }
      throw new Error(`${row?.label ?? piece} below it could not be taken back: ${rail}`)
    }
    return { ready }
  }

  async deleteSelectedParts(
    sessionId: string,
    ticked: readonly string[],
    by: Caller,
    quitReachedProviderBound?: Promise<void>,
  ): Promise<DeleteOutcome> {
    if (this.host.startupRepairs().size > 0) {
      for (const owner of this.deps.store.conversationTree(sessionId)) {
        await this.host.settleBeforeUse(owner)
      }
    }
    const listed = this.deleteVerdict(sessionId)
    if (!listed.ok) return { done: false, refusal: listed.refusal }
    if (ticked.length === 0) {
      return { done: false, refusal: 'Nothing was ticked, so nothing was deleted.' }
    }
    const service = ticked.includes('records') ? this.host.theServiceOf(listed.conversation) : null
    if (service === 'unknown') return { done: false, refusal: A_SERVICE_IT_MAY_BE }
    const changed: DeleteOutcome = {
      done: false,
      refusal: 'What this conversation holds changed since the list was read: read it again.',
    }
    if (!ticked.every((id) => listed.parts.some((part) => part.id === id))) return changed
    const tree = [listed.conversation, ...listed.helpers.map(({ conversation }) => conversation)]
    if (ticked.includes('records')) {
      try {
        this.host.normalPoolsInTree(tree)
      } catch (error) {
        return {
          done: false,
          refusal:
            errorMessage(error) ===
            'This conversation shares workers with another conversation. Archive it instead.'
              ? errorMessage(error)
              : 'Nothing was deleted: this app could not record which workers it was removing.',
        }
      }
    }
    if (tree.some((conversation) => this.host.settingAside().has(conversation))) {
      return { done: false, refusal: 'This conversation is already being archived or deleted.' }
    }
    const stopping = ticked.includes('records')
      ? tree
      : tree.filter((conversation) => ticked.includes(`files:${conversation}`))
    const settingAsideFor: SetAsideFor = ticked.includes('records') ? 'delete' : 'its-files'
    this.host.linkAnswers().invalidate()
    for (const conversation of stopping) this.host.settingAside().set(conversation, settingAsideFor)
    let recordsDeleted = false
    let normalPoolsMarked = false
    try {
      await this.host.stopTheTree(stopping)
      // Once quit has finished its bounded provider wait, a still-starting conversation keeps its records.
      const starts = stopping.flatMap(
        (conversation) => this.host.startsInFlight().get(conversation) ?? [],
      )
      const settled = Promise.allSettled(starts)
      const reachedBound =
        (await (starts.length && quitReachedProviderBound
          ? Promise.race([settled, quitReachedProviderBound])
          : settled)) === undefined
      const running = stopping.find(
        (id) => this.host.slots().has(id) || (reachedBound && this.host.startsInFlight().has(id)),
      )
      if (running !== undefined) {
        return {
          done: false,
          refusal:
            `${this.host.whatToCallTheConversation(running)} didn’t stop in time, so nothing was ` +
            'deleted. Try again in a moment.',
        }
      }
      const verdict = this.deleteVerdict(sessionId)
      if (!verdict.ok) return { done: false, refusal: verdict.refusal }
      const parts = new Map(verdict.parts.map((part) => [part.id, part]))
      const now = [verdict.conversation, ...verdict.helpers.map(({ conversation }) => conversation)]
      if (ticked.some((id) => !parts.has(id)) || now.join('\n') !== tree.join('\n')) return changed
      if (ticked.includes('records')) {
        try {
          const pools = this.host.normalPoolsInTree(tree)
          this.host.markNormalPoolsRemoving(pools)
          normalPoolsMarked = pools.length > 0
        } catch (error) {
          console.warn(`runtime host could not mark workers as going: ${errorMessage(error)}`)
          return {
            done: false,
            refusal:
              'Nothing was deleted: this app could not record which workers it was removing.',
          }
        }
      }
      if (service !== null) {
        try {
          this.host.theServiceConversationIs(service, sessionId, 'going')
        } catch (error) {
          console.warn(`runtime host could not mark ${sessionId} as going: ${errorMessage(error)}`)
          return { done: false, refusal: A_SERVICE_IT_STAYS }
        }
      }
      const removed: string[] = []
      const left: FileLeft[] = []
      for (const id of ticked) {
        const part = parts.get(id)
        if (part === undefined || part.kind === 'records') continue
        const row = this.deps.store.recordedOne(part.conversation)
        if (row === null) continue
        const home = this.host.providerHomeFor(row)
        if (home === null) continue
        const leftHere = await removeFromHome(home, part.paths)
        left.push(...leftHere)
        if (leftHere.length === 0) removed.push(id)
      }
      if (!ticked.includes('records')) return { done: true, removed, left, recordsKept: null }
      if (left.length > 0) {
        if (service !== null) this.host.theServiceConversationIs(service, sessionId, 'kept')
        return {
          done: true,
          removed,
          left,
          recordsKept:
            'Its records are kept, so what was left can still be found and deleted: close what ' +
            'has it open, then delete again.',
        }
      }
      const ranIn = tree.flatMap((one) => this.deps.store.recordedOne(one) ?? [])
      let wasStarred: boolean
      let deleted: TreeDeleted
      let showEndings: readonly (() => void)[]
      let givenFromOutside: readonly PieceAConversationGave[]
      let takenBackBelow: readonly { readonly ready: TakeBackReady; readonly show: () => void }[]
      let leftOnServers: readonly LeftOnAServer[]
      let rowsRemoved = false
      try {
        leftOnServers = this.host.whatADeleteLeaves(tree)
        // What the delete does not read goes first, a batch at a time with main free between
        // batches, so the one transaction below holds main only for the rows its decisions read.
        // What the window does not show goes before what it does, so the tree keeps its turns, its
        // status and its queued messages until the last stretch.
        for (const stage of ['what-the-window-does-not-show', 'the-rest'] as const) {
          for (const conversation of tree) {
            for (;;) {
              if (this.deps.store.removeRowsBeforeTheDelete(conversation, tree, stage) === 0) break
              rowsRemoved = true
              // A real turn of the event loop, whatever a caller has done to its timers.
              await nextTurn()
            }
          }
        }
        for (;;) {
          await this.untilWhatHangsBelowCanBeTakenBack(tree)
          const result = this.deps.store.atomically(() => {
            const questions = this.questionsOthersAskedOf(sessionId)
            const settling = [...new Set(questions.map(({ asker }) => asker))].filter(
              (asker) =>
                this.host.startupRepairs().has(asker) ||
                this.host.slots().get(asker)?.session === null,
            )
            if (settling.length > 0) return { settling } as const
            const below = this.whatHangsBelowReady(tree, by)
            if ('waits' in below) return { waits: below.waits } as const

            const endings = questions.map(({ asker, requestId, recipient }) =>
              this.host.ledgerWrites().appendInTheTransaction(asker, {
                type: 'question_recipient_ended',
                requestId,
                recipient,
              }),
            )
            const starred = this.host.libraryImport().hasStarredRecord(tree)
            // Read in the stretch that deletes them: the open pieces it holds for a giver outside.
            // Only a conversation that holds a piece a giver outside gave can hold one.
            const given = this.deps.store
              .ownersOfWorkGivenFromOutside(tree)
              .flatMap((owner) =>
                this.deps.store
                  .openPiecesOf(owner)
                  .filter(
                    (piece): piece is PieceAConversationGave =>
                      piece.giver !== null && !tree.includes(piece.giver),
                  ),
              )
            // Taken back in the transaction that deletes them, deepest first: a delete that fails
            // takes nothing back.
            const takenBack = below.ready.map((ready) => ({
              ready,
              show: this.host.writeTheTakeBack(ready),
            }))
            return {
              deleted: this.deps.store.deleteTheTree(tree),
              endings,
              starred,
              given,
              takenBack,
            } as const
          })
          if (result.deleted !== undefined) {
            deleted = result.deleted
            showEndings = result.endings
            wasStarred = result.starred
            givenFromOutside = result.given
            takenBackBelow = result.takenBack
            break
          }
          if (result.waits !== undefined) {
            const waited = result.waits().then(() => true)
            if (
              !(await (quitReachedProviderBound
                ? Promise.race([waited, quitReachedProviderBound.then(() => false)])
                : waited))
            )
              throw new Error('A conversation holding work below it did not settle before quit.')
            continue
          }

          const settled = Promise.all(
            result.settling.map((asker) => this.host.settledForAPersonsWrite(asker)),
          )
          if (
            (await (quitReachedProviderBound
              ? Promise.race([settled, quitReachedProviderBound])
              : settled)) === undefined
          )
            throw new Error('A conversation that asked it a question did not settle before quit.')
        }
      } catch (error) {
        if (service !== null) this.host.theServiceConversationIs(service, sessionId, 'kept')
        console.warn(`runtime host could not delete ${sessionId}'s records: ${errorMessage(error)}`)
        return {
          done: true,
          removed,
          left,
          recordsKept: rowsRemoved
            ? 'Couldn’t finish deleting. Most of its history is already gone. Delete again to finish.'
            : 'BroCrew couldn’t delete its records, so they are as they were; something may have ' +
              'been added to this conversation since the list was read. Delete again to try once more.',
        }
      }
      recordsDeleted = true
      this.host.endWhatADeleteLeft(tree, leftOnServers)
      // Said at the commit: what follows can be slow, or throw.
      this.host.theWorldMoved('conversations')
      if (wasStarred) this.host.theWorldMoved('starred-conversations')
      this.host.theWorldMoved('work')
      if (service !== null) this.host.theServiceConversationIs(service, sessionId, 'gone')
      if (normalPoolsMarked) this.host.takeTheProfileExecution()
      // Forgotten at once, so a start planned for one of them finds nothing in the awaits below.
      const attemptsForgotten = this.host.forgetTheConversations(tree)
      removed.push('records')
      for (const show of showEndings) show()
      // Each piece taken back below it, once down: shown, then its holder told, as a take-back does.
      for (const { ready, show } of takenBackBelow) {
        const itsGiverStays = ready.piece.giver !== null && !tree.includes(ready.piece.giver)
        const tookBackTheMessage = this.host.afterTheTakeBackIsDown(ready, show, itsGiverStays)
        this.host
          .tellOfTheTakeBack(ready, tookBackTheMessage, undefined, itsGiverStays)
          .catch((error) =>
            console.warn(
              `runtime host could not tell of ${ready.piece.label}: ${errorMessage(error)}`,
            ),
          )
      }
      // Each ends for its giver as a piece a person closed does.
      for (const piece of givenFromOutside) {
        this.host.takeBackWhatALaterFactMadeFalse(piece, 'taken-back-by-person')
        void this.host.tellItsGiverThePieceEnded(piece, 'closed', null, { who: 'a-person' })
      }
      for (const { profileId, cwd } of ranIn)
        if (profileId !== null) this.deps.door.leaveFolder?.(profileId, cwd)
      const root = this.deps.resourcesRoot?.() ?? null
      if (root !== null) {
        // Asked again at each removal: a keep in the awaits between can name the same bytes again.
        for (const file of deleted.filesNoOneNames) {
          const path = join(root, file.sha256, file.name)
          left.push(...(await removeFromHome(root, [path], () => deleted.noOneNames(file))))
        }
      }
      try {
        this.host.archived().remove(tree)
        this.host.moveTheListing()
        this.host.moveThePersons()
      } catch (error) {
        console.warn(
          `runtime host could not take deleted conversations out of the archive: ${errorMessage(error)}`,
        )
      }
      await attemptsForgotten
      return { done: true, removed, left, recordsKept: null }
    } finally {
      this.host.linkAnswers().invalidate()
      if (normalPoolsMarked && !recordsDeleted) this.host.takeTheProfileExecution()
      for (const conversation of stopping) this.host.settingAside().delete(conversation)
      if (!recordsDeleted) this.carryOnAfterTheStop(stopping, NEWER_WORDS_AFTER_A_DELETE)
    }
  }

  /** The open questions conversations outside its tree routed to one in it, asked by this app. */
  questionsOthersAskedOf(
    sessionId: string,
  ): readonly { readonly asker: string; readonly requestId: string; readonly recipient: string }[] {
    const tree = new Set(this.deps.store.conversationTree(sessionId))
    const open: { asker: string; requestId: string; recipient: string }[] = []
    for (const recipient of tree) {
      for (const request of this.deps.store.questionsRoutedTo(recipient)) {
        if (!REQUEST_IS_OPEN[request.state] || tree.has(request.askedBy)) continue
        if (request.went.is !== 'the-agent-the-asker-named' && request.went.is !== 'the-parent') {
          continue
        }
        const asked = this.deps.store.questionsRaisedIn(request.askedBy).get(request.requestId)
        if (asked?.raisedBy !== 'this-app') continue
        open.push({ asker: request.askedBy, requestId: request.requestId, recipient })
      }
    }
    return open
  }
}
