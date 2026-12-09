/**
 * Input to a working child is refused: Codex accepts turn/start on an active child but
 * folds the message into the running turn, ends it early and leaves its command running.
 * Reading state and sending input are separate calls.
 */

export interface ChildThreadState {
  /**
   * `working` is Codex `active`; `unloaded` is `notLoaded` or no usable answer;
   * `error` is `systemError` or an unrecognised tag.
   */
  readonly status: 'working' | 'idle' | 'unloaded' | 'error'
  /** Codex's canAcceptDirectInput; null means it did not say, which is not a refusal. */
  readonly acceptsInput: boolean | null
  /** Read back from the provider: Codex picks its own nickname. */
  readonly nickname: string | null
  readonly turns: number | null
}

/** A refusal is returned, not thrown; transport failures reject. */
export type ChildInputOutcome =
  | {
      readonly ok: true
      /**
       * As reported by the provider, not proof: Codex has returned a turn id it then never used.
       */
      readonly turnId: string | null
    }
  | {
      readonly ok: false
      /**
       * `not-accepting`: idle, but the provider said canAcceptDirectInput false.
       * Others mirror status.
       */
      readonly reason: 'working' | 'not-accepting' | 'unloaded' | 'error'
      readonly state: ChildThreadState
    }

/** Used when there is no usable provider answer: `unloaded`, not an invented `idle`. */
export const CHILD_STATE_UNKNOWN: ChildThreadState = Object.freeze({
  status: 'unloaded',
  acceptsInput: null,
  nickname: null,
  turns: null,
})

/** An unrecognised tag is `error`, not `idle`, so the composer stays shut. */
export function childStatusOf(tag: unknown): ChildThreadState['status'] {
  if (tag === 'idle') return 'idle'
  if (tag === 'active') return 'working'
  if (tag === 'notLoaded') return 'unloaded'
  return 'error'
}

/**
 * Host and adapter call this; ChildWorkViewer.vue mirrors it. The adapter re-asks just
 * before writing, as the child may have started working.
 */
export function childInputRefusal(
  state: ChildThreadState,
): Exclude<ChildInputOutcome, { ok: true }>['reason'] | null {
  if (state.status === 'working') return 'working'
  if (state.status === 'unloaded') return 'unloaded'
  if (state.status === 'error') return 'error'
  // Idle but the provider said no; null is not a no.
  if (state.acceptsInput === false) return 'not-accepting'
  return null
}
