import { paintedBackground, type Rgba } from './harness'

export interface Painted {
  el: HTMLElement
  bg: Rgba
}

/*
 * The exemption, as scope-membership.dom.test.ts first wrote it, and then what
 * surface-boundaries.dom.test.ts measured about it. Both files walk the tree this way.
 */
/**
 * ⚠️ **The one exemption, and it declares itself.** `[data-on-white]` began as 082's agent plate: a
 * subtree that re-declares its own state colours because it is a white island on *every* surface,
 * dark chrome and paper alike. Its amber NEEDING badge is `#92400e` in both themes on purpose, and
 * it is dark enough to look exactly like a strand.
 *
 * This is a rule rather than a list of component names: a subtree that names its own scope has
 * opted out of the conversation's, and the day another one does the same it is exempt without
 * anybody remembering to edit this file. It is still a hole — something genuinely stranded INSIDE
 * the plate would not be reported — and `agent-state.test.ts` is what covers that subtree instead.
 *
 * ⚠️ **That day came twice, so "is 082's agent plate" is now a description of the FIRST carrier
 * rather than of the attribute.** 126 gave it to `ChildWorkViewer`'s paper and 129 to
 * `DocumentBody`'s, and each of those is genuinely a white island whose ink must not follow the
 * app. Measured, so the cost is a number rather than a shrug: on the fixtures this file mounts the
 * exemption removes **0** elements from the walk (5 are already inside the plate, and no paper is
 * rendered); on a pane that draws a plan document it would remove **7 of 72**, all of them on
 * white. `paper-ink.dom.test.ts` is what covers that subtree instead.
 */

/**
 * ⚠️ **The one exemption, carried over from `scope-membership.dom.test.ts` as a RULE rather than a
 * list.** `[data-on-white]` began as 082's agent plate: a subtree that re-declares its own colours
 * because it is a white island on *every* surface, dark chrome and paper alike, so it is outside
 * this question by design. `agent-state.test.ts` is what covers it instead.
 *
 * ⚠️ **It has three carriers now, not one** — 126 gave it to `ChildWorkViewer`'s paper and 129 to
 * `DocumentBody`'s, which is the rule working as written rather than a surprise. Measured on the
 * fixtures this file mounts, the two new ones remove **0** elements from the walk; the paper covers
 * itself in `paper-ink.dom.test.ts`, which measures its whole subtree property by property.
 *
 * ⚠️ **It is LIVE in the launcher, and the first version of this comment said the opposite.** It
 * claimed no descendant of the three carried the attribute, "checked" — measured, that is false:
 * `NewConversation` renders `SessionHeader`, which renders `AgentState size="compact"`, and compact
 * is 24px against a `PLATE_FLOOR` of 24, so `isDotOnly` is false and the plate is drawn. One plate,
 * counted in a browser rather than argued from the source. The exemption is right; the claim about
 * it was wrong, which is the same defect class as the token comments this task went on to correct.
 *
 * The floor inside `strandedUnder` is what stops the exemption emptying a walk — but only in the
 * total case. A large exempted island holding stranded elements, with enough left outside it to
 * clear the floor, would still pass here and is covered only by that subtree's own test.
 */
const OWN_SCOPE = '[data-on-white]'

/** Every element under the pane, in document order, with what it actually paints. */
export function paintOf(root: HTMLElement): Painted[] {
  return [root, ...root.querySelectorAll<HTMLElement>('*')]
    .filter((el) => !el.closest(OWN_SCOPE))
    .map((el) => ({ el, bg: paintedBackground(el) }))
}

/** A short, human name for an element, so a failure says WHERE rather than "an element". */
export const name = (el: HTMLElement): string => {
  const cy = el.getAttribute('data-cy')
  if (cy) return `[data-cy=${cy}]`
  const cls =
    el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''
  const owner = el.closest('[data-cy]')?.getAttribute('data-cy')
  return `${el.tagName.toLowerCase()}${cls}${owner ? ` (inside [data-cy=${owner}])` : ''}`
}
