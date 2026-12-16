import { BUILT_IN_SKILLS_FAILURE } from '../../../shared/built-in-skills'
import type { PreparedBuiltInSkills } from '../../skills/prepare-built-in-skills'
import { SessionUnavailable } from '../session-unavailable'
import type { Launching } from './launching'
import type { SessionSlot } from './session-slot'

/** Success stays synchronous so the caller can register before a close takes the slot. */
export function registrationRefusal(
  host: Pick<Launching, 'whyNotOurs'>,
  slot: SessionSlot,
  builtInSkills: PreparedBuiltInSkills | undefined,
): Error | null {
  const refused = host.whyNotOurs(slot)
  if (refused !== null)
    return new SessionUnavailable('lost-its-place', `session ${slot.id} ${refused}`)
  if (builtInSkills && !builtInSkills.isCurrent()) return new Error(BUILT_IN_SKILLS_FAILURE)
  return null
}
