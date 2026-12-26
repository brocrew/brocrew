import { reactive } from 'vue'
import type { AuthState, Provider, ProviderSignInResult } from '../../../shared/runtime-ipc'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { checkRanOutOfTime } from './credential-words'
import { readableError } from './session-record'

export type SignInPhase = 'idle' | 'checking' | 'copying' | 'signing-in'

/** The provider and profile a sign-in is about: the host keys every gesture by this pair. */
export interface SignInPair {
  readonly provider: Provider
  readonly profileId: string
  readonly connectionId?: string
}

/**
 * What one pair's sign-in is known to be, shared by every surface that asks about it.
 *
 * Several surfaces observe one pair without waiting for each other, and the host answers a check
 * whenever it is asked, sign-in or not. So each observation takes a ticket from the pair: a check
 * when it is asked, and a sign-in when it completes, because that is when the credential it reports
 * became true. The fact keeps the newest-ticketed answer, and an answer to an older question never
 * replaces it: a check asked before a sign-in finished cannot undo what the sign-in learned.
 */
export interface SignInFact {
  auth: AuthState | null
  /** The last working sign-in read, kept while later checks could not be had. */
  lastUsable?: AuthState | null
  /** The last ticket handed out for this pair. */
  issued: number
  /** The ticket of the observation `auth` holds. */
  observed: number
}

/** A ticket for an observation of this pair, taken at the moment it is asked or becomes true. */
export function ticketFor(fact: SignInFact): number {
  fact.issued += 1
  return fact.issued
}

/**
 * Keep `said` as the pair's sign-in unless a newer observation is already held. A check that ran
 * out of time learned nothing, so a working sign-in stays as it was.
 */
export function observe(fact: SignInFact, ticket: number, said: AuthState | null): boolean {
  if (ticket <= fact.observed) return false
  if (checkRanOutOfTime(said) && fact.auth?.state === 'usable') return false
  fact.observed = ticket
  fact.auth = said
  if (said?.state === 'usable') fact.lastUsable = said
  else if (said?.state !== 'unknown') fact.lastUsable = null
  return true
}

/** Where the window keeps each pair's {@link SignInFact}. */
export type SignInFacts = (pair: SignInPair) => SignInFact

/**
 * A set of facts of its own: one per pair, made the first time it is asked for. A pair naming the
 * provider's `subscription` connection is the same fact as one naming none.
 */
export function ownSignInFacts(
  subscription: (provider: Provider) => string | undefined = () => undefined,
): SignInFacts {
  const facts = new Map<string, SignInFact>()
  return ({ provider, profileId, connectionId }) => {
    const key =
      connectionId === undefined || connectionId === subscription(provider)
        ? `${provider}:${profileId}`
        : JSON.stringify([provider, profileId, connectionId])
    let fact = facts.get(key)
    if (fact === undefined)
      facts.set(key, (fact = reactive({ auth: null, lastUsable: null, issued: 0, observed: 0 })))
    return fact
  }
}

/** The host's answer to a sign-in the person cancelled: nothing failed and nothing was learned. */
export const wasCancelled = (result: ProviderSignInResult): boolean =>
  !result.success && result.detail === 'canceled'

/** The sentences a surface says for its own gestures. */
interface SignInWords {
  signedIn(pair: SignInPair): string
  /** A copy of the machine sign-in that changed nothing. */
  unchanged: string
}

const SIGN_IN_WORDS = {
  finishInTheBrowser: 'Finish signing in in your browser, then come back.',
  didNotComplete: 'The sign-in did not complete.',
  copied: 'Copied your machine sign-in into this profile.',
} as const

type SignInBridge = Pick<
  ClientProviderApi,
  'checkProviderAuth' | 'signInProvider' | 'reprovisionProviderAuth' | 'cancelProviderSignIn'
>

export interface SignInGestureOptions {
  /** The pair a gesture started now is about. */
  readonly pair: () => SignInPair
  readonly bridge: () => SignInBridge
  /** Where an answer about a pair is kept for every surface, whichever surface asked. */
  readonly fact: (pair: SignInPair) => SignInFact
  /**
   * Whether a check that could not be asked at all is kept as the pair's fact too. Only the fact's
   * own holder says so: another surface's failed call learned nothing about the credential, so the
   * fact keeps the last answer the host gave.
   */
  readonly keepsFailedChecks?: boolean
  readonly words: SignInWords
  /**
   * Whether an answer about `asked` still describes this surface. One that does not is not drawn
   * here, and when its gesture ends what this surface showed is cleared; the shared fact still
   * takes it, because it is still true of its own pair.
   */
  readonly stillAsking?: (asked: SignInPair) => boolean
  /** A check asked while another gesture runs: run it once that ends, or drop it. */
  readonly checkWhileBusy: 'after' | 'drop'
  /** Called as each gesture ends, whatever came of it. */
  readonly settled?: (phase: Exclude<SignInPhase, 'idle'>, asked: SignInPair) => void
}

/**
 * One surface's sign-in gestures: check, sign in inside the profile, copy the machine sign-in, and
 * cancel. Its busy phase, notice and drawn answer are this instance's own, so two surfaces never
 * show each other's progress. What a gesture learns about a pair goes into that pair's shared fact
 * too, so every surface reading it agrees. Two sign-ins for one pair are refused by the host,
 * which keys them by pair, and the refusal is said on the surface that asked.
 */
export interface SignInGesture {
  busy: SignInPhase
  /** What the last gesture said, in the words of whoever produced it. Never a credential. */
  notice: string | null
  noticeSummary: string | null
  /** The answer this surface draws, or `null` when it has none. */
  auth: AuthState | null
  /** The pair the gesture in flight was started for. */
  readonly running: SignInPair | null
  /**
   * `draw` decides what this surface shows of the answer, when it arrives. `probe` asks the
   * provider's program, and reads the sign-in as without it where the program could not say.
   */
  check(draw?: (said: AuthState) => AuthState | null, probe?: boolean): Promise<void>
  signIn(): Promise<void>
  copyMachineSignIn(): Promise<void>
  /** Cancels the sign-in that is running, under the pair it was started for. */
  cancel(): Promise<void>
}

const SIGNED_IN = 'Signed in.'

export function createSignInGesture(options: SignInGestureOptions): SignInGesture {
  const current = (asked: SignInPair): boolean => options.stillAsking?.(asked) ?? true
  // A plain literal each time: a reactive proxy cannot cross the bridge.
  const literal = (pair: SignInPair): SignInPair => ({
    provider: pair.provider,
    profileId: pair.profileId,
    ...(pair.connectionId === undefined ? {} : { connectionId: pair.connectionId }),
  })
  let running: SignInPair | null = null
  let checkAgain = false

  const learned = (
    asked: SignInPair,
    ticket: number,
    said: AuthState,
    drawn: AuthState | null,
    answered: boolean,
  ): void => {
    if (answered || options.keepsFailedChecks === true) observe(options.fact(asked), ticket, said)
    if (!current(asked)) return
    gesture.auth = drawn
    // What an earlier sign-in said is not true beside one that no longer works.
    if (drawn?.state === 'stale' && gesture.noticeSummary === SIGNED_IN) {
      gesture.notice = null
      gesture.noticeSummary = null
    }
  }

  async function withGesture(
    phase: Exclude<SignInPhase, 'idle'>,
    run: (asked: SignInPair) => Promise<void>,
  ): Promise<void> {
    if (gesture.busy !== 'idle') {
      if (phase === 'checking' && options.checkWhileBusy === 'after') checkAgain = true
      return
    }
    const asked = literal(options.pair())
    running = asked
    gesture.busy = phase
    try {
      await run(asked)
    } finally {
      gesture.busy = 'idle'
      running = null
      if (!current(asked)) {
        gesture.auth = null
        gesture.notice = null
        gesture.noticeSummary = null
      }
      const again = checkAgain
      checkAgain = false
      options.settled?.(phase, asked)
      if (again && gesture.busy === 'idle') void gesture.check()
    }
  }

  const gesture: SignInGesture = reactive({
    busy: 'idle' as SignInPhase,
    notice: null as string | null,
    noticeSummary: null as string | null,
    auth: null as AuthState | null,
    get running() {
      return running
    },
    async check(draw: (said: AuthState) => AuthState | null = (said) => said, probe = false) {
      await withGesture('checking', async (asked) => {
        const ticket = ticketFor(options.fact(asked))
        const ask = (ofTheProgram: boolean) =>
          options.bridge().checkProviderAuth({
            ...literal(asked),
            ...(ofTheProgram ? { probe: true as const } : {}),
          })
        let said: AuthState
        let answered = true
        try {
          said = await ask(probe)
          // The program could not say, which hides neither a refused sign-in nor a missing one.
          if (probe && said.state === 'unknown') said = await ask(false)
        } catch (error) {
          said = { state: 'unknown', reason: readableError(error) }
          answered = false
        }
        learned(asked, ticket, said, draw(said), answered)
      })
    },
    async signIn() {
      await withGesture('signing-in', async (asked) => {
        gesture.notice = SIGN_IN_WORDS.finishInTheBrowser
        gesture.noticeSummary = 'Finish signing in in your browser.'
        try {
          const result = await options.bridge().signInProvider(literal(asked))
          if (wasCancelled(result)) {
            if (current(asked)) {
              gesture.notice = null
              gesture.noticeSummary = null
            }
            return
          }
          learned(asked, ticketFor(options.fact(asked)), result.state, result.state, true)
          if (current(asked)) {
            gesture.notice = result.success
              ? options.words.signedIn(asked)
              : (result.detail ?? SIGN_IN_WORDS.didNotComplete)
            gesture.noticeSummary = result.success ? SIGNED_IN : "Couldn't sign in. Try again."
          }
        } catch (error) {
          if (current(asked)) {
            gesture.notice = readableError(error)
            gesture.noticeSummary = null
          }
        }
      })
    },
    async copyMachineSignIn() {
      await withGesture('copying', async (asked) => {
        gesture.notice = null
        gesture.noticeSummary = null
        try {
          const outcome = await options.bridge().reprovisionProviderAuth(literal(asked))
          if (current(asked)) {
            gesture.notice = outcome === 'replaced' ? SIGN_IN_WORDS.copied : options.words.unchanged
            gesture.noticeSummary =
              outcome === 'replaced' ? 'Sign-in copied.' : 'Sign-in unchanged.'
          }
        } catch (error) {
          if (current(asked)) {
            gesture.notice = readableError(error)
            gesture.noticeSummary = null
          }
        }
      })
    },
    async cancel() {
      try {
        await options.bridge().cancelProviderSignIn(literal(running ?? options.pair()))
      } catch (error) {
        gesture.notice = readableError(error)
        gesture.noticeSummary = "Couldn't cancel sign-in. Try again."
      }
    },
  })
  return gesture
}
