import type { TextRole } from '../../src/renderer/src/lib/text-roles'

/**
 * ⛔ **Loudest first.** The tests assert this order STRICTLY, resolved from the cascade — so a
 * later edit that makes a timestamp bigger than the name of the thing it is timing reddens.
 *
 * ⚠️ **It is not the same claim as the five tokens above** and both are needed: the tokens could
 * all be correct names and still be assigned to the wrong things, and the order could hold while
 * every size drifted.
 */
export const ROLE_ORDER: readonly TextRole[] = ['prose', 'label', 'value', 'meta', 'field']
