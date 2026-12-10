import { ProviderLimitReads } from './provider-limits-and-person-reads'
import type { LaunchRegistry } from '../launch-registry'
import { CutTurnContinuations } from './cut-turn-continuations'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type RuntimeEventSink } from '../conversation-caller'
import { type Provider } from '@brobot2/shared'
import { type ArchivedConversations } from '../../archived-file'
import type { LeftRunning, OpenTurn } from '../../db/session-store'
import type { LedgerWalk } from '../../../shared/question-contracts'
import {
  type ProviderLimitAccountLife,
  type ProviderLimitSeen,
} from '../../../shared/provider-limit'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import {
  newNoticeId,
  withoutOldCuts,
  type CutRecord,
  type CutState,
  type KeptCuts,
  type NotContinuedBecause,
} from '../../turns-the-app-cut-file'
import { type Startable } from './deliveries'
import { type HostedSession } from './hosted-session'
import {
  A_CUT_TURN_IS_CONTINUED_WITHIN_MS,
  A_LIMIT_IS_WAITED_FOR_AT_MOST_MS,
  AUTOMATIC_CONTINUATIONS_IN_A_ROW,
  continuationsInARow,
  theTurnWasCut,
} from './wakes-and-restarts'
import { type SessionSlot, onItsWayOut } from './session-slot'

type RestartCutsDeps = Pick<RuntimeHostDeps, 'store' | 'turnsTheAppCut'>

/** What RestartCuts reaches in RuntimeHost, each read only when called. */
interface RestartCutsHost {
  aProgramsWakeComes(conversation: string, noticeId: string | undefined): boolean
  askItsGiversAgain(conversation: string): void
  continueOnItsLife(conversation: string, owned: boolean, noticeId: string): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  goAtTheReset(provider: Provider, until: number): void
  invalidateProviderLimitFacts(): ReturnType<ProviderLimitReads['invalidateProviderLimitFacts']>
  keptStopped(sessionId: string): boolean
  limitAccountSnapshot(): ProviderLimitAccountLife[] | undefined
  notContinued(conversation: string, why: NotContinuedBecause): void
  prepareProviderLimitFacts(
    ...args: Parameters<ProviderLimitReads['prepareProviderLimitFacts']>
  ): ReturnType<ProviderLimitReads['prepareProviderLimitFacts']>
  releaseTheFirstBatch(conversation: string): void
  runsOrStartsHere(sessionId: string): boolean
  startable(sessionId: string): Startable | null
  theCutHasAged(record: CutRecord): boolean
  theLimitsCutsOf(provider: Provider): readonly string[]
  theOpenTurnOf(session: HostedSession): OpenTurn | null
  theResetItWaitsFor(provider: Provider, account?: string | null): number | null
  wakeInRestartOrder(conversation: string, noticeId?: string): Promise<void>
  aProgramStartsAgainAfterMs(): number
  archived(): ArchivedConversations
  cutHoldsTheFirstBatch(): Set<string>
  cutTurnContinuations(): CutTurnContinuations
  cutsAreReadable(): boolean
  setCutsAreReadable(value: boolean): void
  cutsKept(): KeptCuts
  setCutsKept(value: KeptCuts): void
  cutsThisLaunchContinues(): Set<string>
  identityKnown(): WeakMap<HostedSession, string | null>
  lastLimitWake(): Map<Provider, number>
  lastPacedStart(): number
  setLastPacedStart(value: number): void
  launches(): LaunchRegistry
  limitAccountLives(): Map<string, Map<number, string | null>>
  limitLines(): Map<Provider, Promise<void>>
  limitWakesApartMs(): number
  limitWakesPlanned(): Set<string>
  lookAtTheLimitAgainMs(): number
  now(): () => number
  piecesTheCutsWereOn(): Map<string, string>
  providerLimitEpoch(): number
  restartWakes(): Promise<void>
  setRestartWakes(value: Promise<void>): void
  signInChangedAt(): Map<Provider, number>
  slots(): Map<string, SessionSlot>
  sparedAtTheLaunch(): Map<string, string>
  startComingAfterTheRestart(): Set<string>
  startsInFlight(): Map<string, Promise<string>>
  wallsForTheHold(): { readonly at: number; readonly rows: readonly ProviderLimitSeen[] } | null
  setWallsForTheHold(
    value: { readonly at: number; readonly rows: readonly ProviderLimitSeen[] } | null,
  ): void
  watchingTheCut(): Map<string, RuntimeEventSink>
}

/**
 * The turns a restart or a provider limit cut: kept across a quit, judged at the next start, and
 * continued or let go.
 */
export class RestartCuts {
  constructor(
    private readonly readDeps: () => RestartCutsDeps,
    private readonly host: RestartCutsHost,
  ) {}

  private get deps(): RestartCutsDeps {
    return this.readDeps()
  }

  private get aProgramStartsAgainAfterMs(): number {
    return this.host.aProgramStartsAgainAfterMs()
  }

  private get archived(): ArchivedConversations {
    return this.host.archived()
  }

  private get cutHoldsTheFirstBatch(): Set<string> {
    return this.host.cutHoldsTheFirstBatch()
  }

  private get cutTurnContinuations(): CutTurnContinuations {
    return this.host.cutTurnContinuations()
  }

  private get cutsAreReadable(): boolean {
    return this.host.cutsAreReadable()
  }

  private set cutsAreReadable(value: boolean) {
    this.host.setCutsAreReadable(value)
  }

  private get cutsKept(): KeptCuts {
    return this.host.cutsKept()
  }

  private set cutsKept(value: KeptCuts) {
    this.host.setCutsKept(value)
  }

  private get cutsThisLaunchContinues(): Set<string> {
    return this.host.cutsThisLaunchContinues()
  }

  private get identityKnown(): WeakMap<HostedSession, string | null> {
    return this.host.identityKnown()
  }

  private get lastLimitWake(): Map<Provider, number> {
    return this.host.lastLimitWake()
  }

  private get lastPacedStart(): number {
    return this.host.lastPacedStart()
  }

  private set lastPacedStart(value: number) {
    this.host.setLastPacedStart(value)
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get limitAccountLives(): Map<string, Map<number, string | null>> {
    return this.host.limitAccountLives()
  }

  private get limitLines(): Map<Provider, Promise<void>> {
    return this.host.limitLines()
  }

  private get limitWakesApartMs(): number {
    return this.host.limitWakesApartMs()
  }

  private get limitWakesPlanned(): Set<string> {
    return this.host.limitWakesPlanned()
  }

  private get lookAtTheLimitAgainMs(): number {
    return this.host.lookAtTheLimitAgainMs()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get piecesTheCutsWereOn(): Map<string, string> {
    return this.host.piecesTheCutsWereOn()
  }

  private get providerLimitEpoch(): number {
    return this.host.providerLimitEpoch()
  }

  private get restartWakes(): Promise<void> {
    return this.host.restartWakes()
  }

  private set restartWakes(value: Promise<void>) {
    this.host.setRestartWakes(value)
  }

  private get signInChangedAt(): Map<Provider, number> {
    return this.host.signInChangedAt()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get sparedAtTheLaunch(): Map<string, string> {
    return this.host.sparedAtTheLaunch()
  }

  private get startComingAfterTheRestart(): Set<string> {
    return this.host.startComingAfterTheRestart()
  }

  private get startsInFlight(): Map<string, Promise<string>> {
    return this.host.startsInFlight()
  }

  private get wallsForTheHold(): {
    readonly at: number
    readonly rows: readonly ProviderLimitSeen[]
  } | null {
    return this.host.wallsForTheHold()
  }

  private set wallsForTheHold(
    value: { readonly at: number; readonly rows: readonly ProviderLimitSeen[] } | null,
  ) {
    this.host.setWallsForTheHold(value)
  }

  private get watchingTheCut(): Map<string, RuntimeEventSink> {
    return this.host.watchingTheCut()
  }

  takeTheKeptCuts(): void {
    const kept = this.deps.turnsTheAppCut
    if (kept === undefined) return
    try {
      this.cutsKept = withoutOldCuts(kept.read(), this.now())
      this.cutsAreReadable = true
    } catch (error) {
      this.cutsAreReadable = false
      console.warn(`runtime host could not read the turns it cut: ${errorMessage(error)}`)
    }
  }

  keepTheCuts(next: KeptCuts): boolean {
    const kept = this.deps.turnsTheAppCut
    if (kept === undefined) return false
    try {
      kept.write(next)
      this.cutsKept = next
      return true
    } catch (error) {
      console.warn(`runtime host could not keep the turns it cut: ${errorMessage(error)}`)
      return false
    }
  }

  moveTheCut(conversation: string, state: CutState): boolean {
    const record = this.cutsKept.cuts[conversation]
    if (record === undefined) return false
    return this.keepTheCuts({
      ...this.cutsKept,
      cuts: { ...this.cutsKept.cuts, [conversation]: { ...record, state, at: this.now() } },
    })
  }

  aCutToContinue(conversation: string): boolean {
    return (
      this.cutsThisLaunchContinues.has(conversation) &&
      this.cutsKept.cuts[conversation]?.state === 'pending'
    )
  }

  whatACrashLeftRunning(elsewhere: ReadonlySet<string>): readonly LeftRunning[] {
    if (this.deps.turnsTheAppCut === undefined) return []
    try {
      return this.deps.store.whatACrashLeftRunning(elsewhere)
    } catch (error) {
      console.warn(`runtime host could not read what a crash left running: ${errorMessage(error)}`)
      return []
    }
  }

  keepTheTurnsTheQuitCuts(closing: readonly HostedSession[]): void {
    if (this.deps.turnsTheAppCut === undefined) return
    try {
      const now = this.now()
      const cuts: Record<string, CutRecord> = { ...this.cutsKept.cuts }
      let found = false
      for (const session of closing) {
        if (session.handle.status() !== 'working' || session.stopStillAsked !== null) continue
        const turn = this.deps.store.theOpenTurn(session.id)
        if (turn === null || turn.blocked) continue
        const asItStands = this.deps.store.howATurnEnded(session.id, turn.id)
        cuts[session.id] = {
          turn: turn.id,
          generation: turn.generation,
          kind: 'quit',
          cutAt: now,
          inARow: continuationsInARow(cuts[session.id], asItStands?.aContinuation === true),
          provider: session.provider,
          profile: session.profileId,
          expected: this.identityKnown.get(session) ?? null,
          noticeId: newNoticeId(),
          aPersonStartedIt: session.aPersonsWordsOpenedIt,
          state: 'pending',
          at: now,
        }
        found = true
      }
      if (found) this.keepTheCuts({ ...this.cutsKept, cuts })
    } catch (error) {
      console.warn(`runtime host could not keep the turns its quit cuts: ${errorMessage(error)}`)
    }
  }

  theCutsToContinue(
    leftRunning: readonly LeftRunning[],
    launchedAt: number,
    owners?: ReadonlySet<string>,
  ): Set<string> {
    const continuing = new Set<string>()
    if (this.deps.turnsTheAppCut === undefined) return continuing
    try {
      const now = this.now()
      const cuts: Record<string, CutRecord> = { ...this.cutsKept.cuts }
      const piecesOn = new Map<string, string>()
      const end = (conversation: string, why: NotContinuedBecause): void => {
        const record = cuts[conversation]
        if (record !== undefined) cuts[conversation] = { ...record, state: { ended: why }, at: now }
      }
      for (const [conversation, record] of Object.entries(cuts)) {
        if (owners !== undefined && !owners.has(conversation)) continue
        if (record.state === 'starting') end(conversation, 'start-uncertain')
        else if (record.state === 'queued') {
          const became = this.deps.store.whatBecameOfAMessage(conversation, record.noticeId)
          if (became === 'sent') cuts[conversation] = { ...record, state: 'sent', at: now }
          else end(conversation, became === 'absent' ? 'never-queued' : 'handover-uncertain')
        }
      }
      for (const left of leftRunning) {
        if (owners !== undefined && !owners.has(left.sessionId)) continue
        if (left.turn === null) continue
        const blocked = left.turn.blocked || left.status === 'waiting_permission'
        // A quit that kept this turn and then died before closing it: it stands, unless the turn
        // has since come to wait on a person.
        if (cuts[left.sessionId]?.turn === left.turn.id) {
          if (blocked) end(left.sessionId, 'blocked')
          continue
        }
        const recorded = this.deps.store.find(left.sessionId)
        if (recorded === null) continue
        const life = this.cutsKept.lives[left.sessionId]
        const asItStands = this.deps.store.howATurnEnded(left.sessionId, left.turn.id)
        cuts[left.sessionId] = {
          turn: left.turn.id,
          generation: left.turn.generation,
          kind: 'crash',
          cutAt: left.lastAt ?? left.turn.openedAt,
          inARow: continuationsInARow(cuts[left.sessionId], asItStands?.aContinuation === true),
          provider: recorded.provider,
          profile: recorded.profileId ?? DEFAULT_PROFILE_ID,
          expected:
            life !== undefined &&
            this.deps.store.aLifeOpenedTheTurn(left.sessionId, left.turn.id, life)
              ? life.identity
              : null,
          noticeId: newNoticeId(),
          aPersonStartedIt: false,
          state: blocked ? { ended: 'blocked' } : 'pending',
          at: now,
        }
      }
      for (const [conversation, record] of Object.entries(cuts)) {
        if (owners !== undefined && !owners.has(conversation)) continue
        if (record.state !== 'pending') continue
        const since = record.kind === 'limit' ? (record.resetsAt ?? record.cutAt) : record.cutAt
        if (launchedAt - since > A_CUT_TURN_IS_CONTINUED_WITHIN_MS) {
          end(conversation, 'too-old')
          continue
        }
        const turn = this.deps.store.howATurnEnded(conversation, record.turn)
        if (turn === null || !theTurnWasCut(record.kind, turn, record.generation)) {
          end(conversation, 'not-cut')
          continue
        }
        // A turn has gone in since: a continuation of the cut one would come after newer work.
        if (this.deps.store.theNewestTurn(conversation) !== record.turn) {
          end(conversation, 'overtaken')
          continue
        }
        if ((record.inARow ?? 0) >= AUTOMATIC_CONTINUATIONS_IN_A_ROW) {
          end(conversation, 'continued-twice')
          continue
        }
        if (record.expected === null) {
          end(conversation, 'account-not-known')
          continue
        }
        const service = this.theServicesPieceToGoOnWith(conversation, turn.piecesItNamed)
        if (service === false) {
          end(conversation, 'a-service')
          continue
        }
        if (service !== null) piecesOn.set(conversation, service)
        cuts[conversation] = { ...record, aPersonStartedIt: turn.aPersonStartedIt }
        continuing.add(conversation)
      }
      if (!this.keepTheCuts({ ...this.cutsKept, cuts })) return new Set()
      for (const conversation of continuing) {
        this.cutsThisLaunchContinues.add(conversation)
        const spared = cuts[conversation]?.noticeId
        if (spared !== undefined) this.sparedAtTheLaunch.set(conversation, spared)
      }
      for (const [conversation, piece] of piecesOn)
        this.piecesTheCutsWereOn.set(conversation, piece)
    } catch (error) {
      console.warn(`runtime host could not read the turns it cut: ${errorMessage(error)}`)
      return new Set()
    }
    return continuing
  }

  continueTheCutTurns(continuing: ReadonlySet<string>, elsewhere: ReadonlySet<string>): void {
    const order = [...continuing]
      .flatMap((conversation) => {
        const record = this.cutsKept.cuts[conversation]
        return record === undefined ? [] : [{ conversation, record }]
      })
      .sort(
        (a, b) =>
          Number(b.record.aPersonStartedIt) - Number(a.record.aPersonStartedIt) ||
          b.record.cutAt - a.record.cutAt,
      )
    const limits = new Set<Provider>()
    for (const { conversation, record } of order) {
      try {
        if (elsewhere.has(conversation)) this.host.notContinued(conversation, 'elsewhere')
        else if (
          !this.host.runsOrStartsHere(conversation) &&
          this.host.startable(conversation) === null
        ) {
          this.host.notContinued(conversation, 'not-startable')
        } else if (this.archived.has(conversation) || this.host.keptStopped(conversation)) {
          this.host.notContinued(conversation, 'kept-stopped')
        } else if (record.kind === 'limit') {
          limits.add(record.provider)
        } else if (!this.startComingAfterTheRestart.has(conversation)) {
          this.startComingAfterTheRestart.add(conversation)
          const { noticeId } = record
          this.restartWakes = this.restartWakes.then(() =>
            this.host.wakeInRestartOrder(conversation, noticeId),
          )
        }
      } catch (error) {
        console.warn(
          `runtime host could not plan the continuation of ${conversation}'s cut turn: ${errorMessage(error)}`,
        )
      }
    }
    for (const provider of limits) this.wakeTheLimitsCuts(provider)
  }

  async startForTheCut(conversation: string, noticeId: string): Promise<void> {
    const watching = this.watchingTheCut.get(conversation)
    this.watchingTheCut.delete(conversation)
    if (!this.aCutToContinue(conversation)) return
    if (this.cutsKept.cuts[conversation]?.noticeId !== noticeId) return
    try {
      if (this.launches.closed) return
      if (this.host.keptStopped(conversation)) {
        this.host.notContinued(conversation, 'kept-stopped')
        return
      }
      const record = this.cutsKept.cuts[conversation]
      if (record !== undefined && !this.theCutStillStands(conversation, record)) {
        this.host.notContinued(conversation, 'not-cut')
        return
      }
      // A turn went in while it waited its turn: nothing to start it for.
      if (this.deps.store.theNewestTurn(conversation) !== this.cutsKept.cuts[conversation]?.turn) {
        this.host.notContinued(conversation, 'overtaken')
        return
      }
      let owned = false
      const slot = this.slots.get(conversation)
      if (!this.host.runsOrStartsHere(conversation)) {
        if (!this.theCutsStartBegins(conversation)) return
        owned = true
        console.info(`runtime host: starting ${conversation} — its turn was cut`)
        await this.host.ensureRunning(conversation, watching?.alive === true ? watching : null)
      } else {
        await this.startsInFlight.get(conversation)?.catch(() => undefined)
        if (slot !== undefined && slot.session === null && !onItsWayOut(slot)) await slot.arrived
      }
      await this.host.continueOnItsLife(conversation, owned, noticeId)
    } catch (error) {
      this.host.releaseTheFirstBatch(conversation)
      if (this.cutsKept.cuts[conversation]?.noticeId !== noticeId) return
      if (this.host.keptStopped(conversation)) this.host.notContinued(conversation, 'kept-stopped')
      else {
        console.warn(
          `runtime host could not start ${conversation} to continue its cut turn: ${errorMessage(error)}`,
        )
        this.host.notContinued(conversation, 'start-failed')
      }
    }
  }

  theCutsStartBegins(conversation: string): boolean {
    if (!this.moveTheCut(conversation, 'starting')) {
      this.host.notContinued(conversation, 'start-failed')
      return false
    }
    this.cutHoldsTheFirstBatch.add(conversation)
    return true
  }

  aPacedStartEnded(conversation: string, noticeId: string | undefined): void {
    this.lastPacedStart = performance.now()
    if (this.host.aProgramsWakeComes(conversation, noticeId)) return
    this.startComingAfterTheRestart.delete(conversation)
    this.host.askItsGiversAgain(conversation)
  }

  aLimitMayStillHold(
    provider: Provider,
    account: string | null = null,
    captured?: LedgerWalk<ProviderLimitSeen>,
  ): boolean {
    return this.cutTurnContinuations.aLimitMayStillHold(provider, account, captured)
  }

  aContinuationLetGo(conversation: string, noticeId: string, why: NotContinuedBecause): void {
    return this.cutTurnContinuations.aContinuationLetGo(conversation, noticeId, why)
  }

  theServicesPieceToGoOnWith(
    conversation: string,
    piecesItNamed: readonly string[],
  ): string | false | null {
    return this.cutTurnContinuations.theServicesPieceToGoOnWith(conversation, piecesItNamed)
  }

  keepWhatItsProgramCut(session: HostedSession): void {
    if (this.deps.turnsTheAppCut === undefined || this.launches.closed) return
    const conversation = session.id
    try {
      const slot = this.slots.get(conversation)
      if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return
      if (session.stopStillAsked !== null || session.diedOnAStaleSignIn === true) return
      if (this.host.keptStopped(conversation)) return
      const turn = this.host.theOpenTurnOf(session)
      if (turn === null) return
      const asItStands = this.deps.store.howATurnEnded(conversation, turn.id)
      if (asItStands === null || asItStands.stopAsked) return
      const service = this.theServicesPieceToGoOnWith(conversation, asItStands.piecesItNamed)
      const expected = this.identityKnown.get(session) ?? null
      const inARow = continuationsInARow(this.cutsKept.cuts[conversation], asItStands.aContinuation)
      const why: NotContinuedBecause | null = turn.blocked
        ? 'blocked'
        : inARow >= AUTOMATIC_CONTINUATIONS_IN_A_ROW
          ? 'continued-twice'
          : service === false
            ? 'a-service'
            : expected === null
              ? 'account-not-known'
              : null
      const now = this.now()
      const record: CutRecord = {
        turn: turn.id,
        generation: turn.generation,
        kind: 'program',
        cutAt: now,
        inARow,
        provider: session.provider,
        profile: session.profileId,
        expected,
        noticeId: newNoticeId(),
        aPersonStartedIt: asItStands.aPersonStartedIt,
        state: why === null ? 'pending' : { ended: why },
        at: now,
      }
      if (
        !this.keepTheCuts({
          ...this.cutsKept,
          cuts: { ...this.cutsKept.cuts, [conversation]: record },
        })
      ) {
        return
      }
      if (why !== null) {
        console.info(`runtime host: ${conversation}'s cut turn is not continued (${why})`)
        return
      }
      this.cutsThisLaunchContinues.add(conversation)
      if (typeof service === 'string') this.piecesTheCutsWereOn.set(conversation, service)
      this.startComingAfterTheRestart.add(conversation)
      const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
      if (watching === null) this.watchingTheCut.delete(conversation)
      else this.watchingTheCut.set(conversation, watching)
      const timer = setTimeout(() => {
        this.restartWakes = this.restartWakes.then(() =>
          this.host.wakeInRestartOrder(conversation, record.noticeId),
        )
      }, this.aProgramStartsAgainAfterMs)
      timer.unref?.()
    } catch (error) {
      console.warn(
        `runtime host could not keep ${conversation}'s turn its program cut: ${errorMessage(error)}`,
      )
    }
  }

  wakeTheLimitsCuts(provider: Provider): void {
    try {
      if (this.launches.closed) return
      const waiting = this.host.theLimitsCutsOf(provider)
      if (waiting.length === 0) return
      const now = this.now()
      let walk: LedgerWalk<ProviderLimitSeen> | undefined
      try {
        const epoch = this.providerLimitEpoch
        walk = this.deps.store.providerLimitsSeen(
          now,
          this.signInChangedAt,
          this.host.limitAccountSnapshot(),
        )
        this.wallsForTheHold = { at: now, rows: walk.rows }
        this.host.prepareProviderLimitFacts(walk, now, epoch)
      } catch (error) {
        this.wallsForTheHold = null
        this.host.invalidateProviderLimitFacts()
        console.warn(`runtime host could not read the providers' limits: ${errorMessage(error)}`)
      }
      let soonest: number | null = null
      const due: string[] = []
      for (const conversation of waiting) {
        const record = this.cutsKept.cuts[conversation]
        if (record === undefined) continue
        const mayStillHold =
          walk === undefined || this.aLimitMayStillHold(provider, record.expected, walk)
        const reset = this.theResetALimitsCutWaitsFor(provider, record, walk !== undefined)
        if (now - record.cutAt > A_LIMIT_IS_WAITED_FOR_AT_MOST_MS) {
          this.host.notContinued(conversation, 'reset-too-far')
        } else if (reset > now || mayStillHold) {
          const at = reset > now ? reset : now + this.lookAtTheLimitAgainMs
          soonest = soonest === null ? at : Math.min(soonest, at)
        } else due.push(conversation)
      }
      if (soonest !== null) this.host.goAtTheReset(provider, soonest)
      for (const conversation of due) {
        if (this.limitWakesPlanned.has(conversation)) continue
        const noticeId = this.cutsKept.cuts[conversation]?.noticeId
        if (noticeId === undefined) continue
        this.limitWakesPlanned.add(conversation)
        const line = this.limitLines.get(provider) ?? Promise.resolve()
        this.limitLines.set(
          provider,
          line.then(() => this.wakeForALimitsCut(provider, conversation, noticeId)),
        )
      }
    } catch (error) {
      console.warn(
        `runtime host could not continue the turns ${provider}'s usage limit cut: ${errorMessage(error)}`,
      )
    }
  }

  theResetALimitsCutWaitsFor(provider: Provider, record: CutRecord, readTheWalls = true): number {
    const standing = readTheWalls ? this.host.theResetItWaitsFor(provider, record.expected) : null
    return Math.max(record.resetsAt ?? 0, standing ?? 0)
  }

  async wakeForALimitsCut(
    provider: Provider,
    conversation: string,
    noticeId: string,
  ): Promise<void> {
    const last = this.lastLimitWake.get(provider)
    const wait = last === undefined ? 0 : last + this.limitWakesApartMs - performance.now()
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait)
        timer.unref?.()
      })
    }
    this.limitWakesPlanned.delete(conversation)
    const record = this.cutsKept.cuts[conversation]
    if (record?.kind !== 'limit' || record.noticeId !== noticeId) {
      // A newer cut of it is planned on its own.
      if (record?.kind === 'limit') this.wakeTheLimitsCuts(provider)
      return
    }
    if (!this.aCutToContinue(conversation) || this.launches.closed) return
    try {
      if (this.host.theCutHasAged(record)) {
        this.host.notContinued(conversation, 'reset-too-far')
        return
      }
      // A limit that stands again waits again, for its own reset.
      if (
        this.aLimitMayStillHold(provider, record.expected) ||
        (record.resetsAt ?? 0) > this.now()
      ) {
        this.wakeTheLimitsCuts(provider)
        return
      }
      await this.startForTheCut(conversation, noticeId)
      const after = this.cutsKept.cuts[conversation]
      if (after?.noticeId === noticeId && (after.state === 'queued' || after.state === 'sent')) {
        this.lastLimitWake.set(provider, performance.now())
      }
    } catch (error) {
      console.warn(
        `runtime host could not continue ${conversation}'s turn its usage limit cut: ${errorMessage(error)}`,
      )
    } finally {
      this.host.askItsGiversAgain(conversation)
    }
  }

  theCutStillStands(conversation: string, record: CutRecord): boolean {
    if (record.kind !== 'program' && record.kind !== 'limit') return true
    const turn = this.deps.store.howATurnEnded(conversation, record.turn)
    return turn !== null && theTurnWasCut(record.kind, turn, record.generation)
  }

  forgetTheirCuts(gone: ReadonlySet<string>): void {
    for (const id of gone) this.limitAccountLives.delete(id)
    const left = <T>(rows: Readonly<Record<string, T>>): Record<string, T> =>
      Object.fromEntries(Object.entries(rows).filter(([id]) => !gone.has(id)))
    const cuts = left(this.cutsKept.cuts)
    const lives = left(this.cutsKept.lives)
    if (
      Object.keys(cuts).length === Object.keys(this.cutsKept.cuts).length &&
      Object.keys(lives).length === Object.keys(this.cutsKept.lives).length
    ) {
      return
    }
    const next = { ...this.cutsKept, cuts, lives }
    if (!this.keepTheCuts(next)) this.cutsKept = next
  }
}
