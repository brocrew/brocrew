import type { ProviderCommandAnswer } from '@brobot2/runtime'
import {
  isOnTheList,
  LOOKS_LIKE_A_COMMAND,
  THE_SLASH,
  theCommandItNames,
} from '../../shared/slash-command'
import type { TurnOrigin } from './turn-origin'

/**
 * A person's message whose first word is a slash command the provider publishes goes to
 * the provider unframed: a frame in front of a command stops the CLI running it. Agents'
 * messages keep their frame. A path like `/Users/me/notes` is not a command.
 */

/**
 * `listed` says whether the provider's list named the command; a list cut short
 * (`dropped`) falls back to the shape test.
 */
export function aPersonsCommand(
  text: string,
  from: TurnOrigin | null,
  /** The list this conversation's provider published or answered with; `null` when none could be had. */
  heard: ProviderCommandAnswer | null,
  /** The provider's own prefix — `PROVIDER_COMMAND_PREFIX[provider]`, known without any list. */
  prefix: string,
): { readonly word: string; readonly listed: boolean } | null {
  if (from === null || from.who !== 'a-person') return null
  const named = theCommandItNames(text)
  if (named === null) return null
  const word = `${THE_SLASH}${named.name}`
  const shaped = LOOKS_LIKE_A_COMMAND.test(named.base)
  if (heard === null) {
    return prefix === THE_SLASH && shaped ? { word, listed: false } : null
  }
  if (heard.prefix !== THE_SLASH) return null
  if (isOnTheList(named, heard.commands)) return { word, listed: true }
  return (heard.dropped ?? 0) > 0 && shaped ? { word, listed: false } : null
}

/** Cheap pre-check, so the provider's command list is fetched only when it can matter. */
export function mightBeAPersonsCommand(
  text: string,
  from: TurnOrigin | null,
  prefix: string,
): boolean {
  return (
    from !== null &&
    from.who === 'a-person' &&
    prefix === THE_SLASH &&
    theCommandItNames(text) !== null
  )
}

export function aCommandTakesNoAttachments(): string {
  return 'Commands take no attachments. Remove them.'
}

/** A class so runFlush can end a held command that carries files, not requeue it. */
export class ACommandTakesNoAttachments extends Error {
  constructor(
    readonly word: string,
    readonly listed: boolean,
  ) {
    super(aCommandTakesNoAttachments())
    this.name = 'ACommandTakesNoAttachments'
  }
}

const THE_COMPACTION = 'compact'

/**
 * A person's typed `/compact`, with any words after it as `instructions`; the host sends
 * it to the handle's own compaction, not to the model as words.
 */
export function aPersonsCompaction(
  text: string,
  from: TurnOrigin | null,
): { readonly word: string; readonly instructions: string | null } | null {
  if (from?.who !== 'a-person') return null
  const named = theCommandItNames(text)
  if (named === null || named.base !== THE_COMPACTION) return null
  const rest = text
    .trim()
    .slice(THE_SLASH.length + THE_COMPACTION.length)
    .trim()
  return { word: `${THE_SLASH}${THE_COMPACTION}`, instructions: rest === '' ? null : rest }
}
