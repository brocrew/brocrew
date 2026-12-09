import type { ModelCatalogue } from '../../../shared/model-choice-contracts'
import type { CapabilityStatus, ModelChoice } from '../../../shared/runtime-ipc'

/** `asking` is not a ModelCatalogue arm: it means no answer is held yet (catalogue null). */
type ModelFieldState = 'listed' | 'empty' | 'asking' | 'no-profile' | 'closing' | 'refused'

type ModelFieldTone = 'note' | 'warn'

export interface ModelField {
  retry?: boolean
  detail?: string
  notSetUp?: boolean
  state: ModelFieldState
  /** `null` both for an empty list and for no list: an empty menu reads as a broken control. */
  choices: ModelChoice[] | null
  message: string | null
  tone: ModelFieldTone
  remedy: string | null
}

export interface ModelFieldWorld {
  ready?: boolean | null
  /** `null` when no answer is held yet. */
  catalogue: ModelCatalogue | null
  profileExists: boolean
  /** Interpolated into messages, never compared. */
  provider: string
  signIn: CapabilityStatus
  reprovision: CapabilityStatus
}

function comingWithTheProfile(): string {
  return 'Models show after the first start.'
}

export function modelField(world: ModelFieldWorld): ModelField {
  const silent = { choices: null, tone: 'note', remedy: null } as const
  // Checked before the catalogue: a held answer cannot be about a profile that does not exist,
  // so it is stale.
  if (!world.profileExists) {
    return {
      ...silent,
      state: 'no-profile',
      message: comingWithTheProfile(),
    }
  }
  const held = world.catalogue
  if (held === null) {
    return {
      ...silent,
      state: 'asking',
      message: `Loading ${world.provider}'s models…`,
    }
  }
  if (held.ok) {
    return held.models.length > 0
      ? { state: 'listed', choices: held.models, message: null, tone: 'note', remedy: null }
      : {
          ...silent,
          state: 'empty',
          message: `${world.provider} listed no models.`,
        }
  }
  // The host (main/models/catalogues.ts) can also answer `no-profile`; callers passing
  // `profileExists: true` learn it only here.
  if (held.reason === 'no-profile') {
    return { ...silent, state: 'no-profile', message: comingWithTheProfile() }
  }
  if (held.reason === 'closing') {
    return {
      ...silent,
      state: 'closing',
      message: 'BroCrew is closing.',
    }
  }
  const said = held.detail
  const notSetUp = world.ready === false || held.setupRequired === true
  return {
    state: 'refused',
    choices: null,
    message: notSetUp
      ? `${world.provider} isn't set up. Set it up in Settings → Providers.`
      : held.tooSlow === true
        ? "Models didn't load in time. Try again."
        : `Couldn't load ${world.provider}'s models. Try again.`,
    tone: 'warn',
    remedy: null,
    detail: said,
    notSetUp,
    retry: !notSetUp,
  }
}
