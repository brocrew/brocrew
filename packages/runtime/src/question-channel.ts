import type { RuntimeEvent } from './events'
import type { UserInputQuestion } from './permission'

/**
 * Classifies, does not filter: only a plain question may travel; anything else (an approval,
 * access grant, consent, secret, MCP server request or untaught shape) stays with a person.
 * The caller records the verdict.
 */

export const CHANNEL_REFUSALS = [
  /** Any permission_request not marked `mcpServerAsks`. */
  'a-permission-decision',
  /**
   * Codex item/permissions/requestApproval: it arrives as a user_input_request, told apart
   * by its `permission` field.
   */
  'a-grant-of-access',
  /** A plan-mode consent card (`consent`), or a request with no questions or an empty array. */
  'a-consent-with-nothing-to-answer',
  /** A key outside QUESTION_REQUEST_KEYS, or a prompt that is not a string. */
  'a-shape-this-app-has-not-been-taught',
  /** A question marked `secret`, which Codex sets from its isSecret. */
  'a-secret-only-a-person-can-type',
  /** A request marked `mcpServerAsks`: an MCP server, not the agent, is asking the person. */
  'a-server-asks-the-person',
] as const

export type ChannelRefusal = (typeof CHANNEL_REFUSALS)[number]

/**
 * `permission`, `consent` and `mcpServerAsks` are event fields but not question fields, so
 * they stay out.
 */
// Codex questions carry `isBlocking`; it does not change who may answer.
export const QUESTION_REQUEST_KEYS = ['type', 'id', 'prompt', 'questions', 'isBlocking'] as const

const ADMITTED_KEYS: ReadonlySet<string> = new Set<string>(QUESTION_REQUEST_KEYS)

/** Carries no destination; the caller decides where a request goes. */
export type ChannelVerdict =
  | {
      readonly travels: true
      readonly id: string
      readonly prompt: string
      readonly questions: readonly UserInputQuestion[]
    }
  | { readonly travels: false; readonly id: string; readonly because: ChannelRefusal }

/**
 * Pass the adapter's event, not the wire event: the wire parse (z.object) strips
 * undeclared keys that the key walk has to see.
 */
export function askedOfTheChannel(event: RuntimeEvent): ChannelVerdict | null {
  if (event.type !== 'permission_request' && event.type !== 'user_input_request') return null
  const asked: Record<string, unknown> = event
  // With no id, nothing can answer the request or record a route against it.
  const id: unknown = asked['id']
  if (typeof id !== 'string' || id.length === 0) return null
  // Checked before the permission_request branch: a server's form or url visit can arrive
  // as a permission_request.
  if (Object.hasOwn(asked, 'mcpServerAsks') && asked['mcpServerAsks'] !== undefined) {
    return { travels: false, id, because: 'a-server-asks-the-person' }
  }
  if (event.type === 'permission_request') {
    return { travels: false, id, because: 'a-permission-decision' }
  }
  // `permission` and `consent` are refused by name here; otherwise the key walk below
  // would report them as an untaught shape.
  if (Object.hasOwn(asked, 'permission') && asked['permission'] !== undefined) {
    return { travels: false, id, because: 'a-grant-of-access' }
  }
  if (Object.hasOwn(asked, 'consent') && asked['consent'] !== undefined) {
    return { travels: false, id, because: 'a-consent-with-nothing-to-answer' }
  }
  for (const key of Object.keys(asked)) {
    if (!ADMITTED_KEYS.has(key)) {
      return { travels: false, id, because: 'a-shape-this-app-has-not-been-taught' }
    }
  }
  if (typeof asked['prompt'] !== 'string') {
    return { travels: false, id, because: 'a-shape-this-app-has-not-been-taught' }
  }
  const questions: unknown = asked['questions']
  if (!Array.isArray(questions) || questions.length === 0) {
    return { travels: false, id, because: 'a-consent-with-nothing-to-answer' }
  }
  // Any secret question keeps the whole request with a person: it is answered as one.
  for (const question of questions as readonly UserInputQuestion[]) {
    if (question.secret === true) {
      return { travels: false, id, because: 'a-secret-only-a-person-can-type' }
    }
  }
  return {
    travels: true,
    id,
    prompt: asked['prompt'],
    questions: questions as readonly UserInputQuestion[],
  }
}

export const CHANNEL_REFUSAL_SENTENCES: Readonly<Record<ChannelRefusal, string>> = {
  'a-permission-decision': 'a command or file approval, which is a person’s to give',
  'a-grant-of-access': 'a request for wider access, which is a person’s to grant',
  'a-consent-with-nothing-to-answer': 'a consent card with nothing to answer, which is an approval',
  'a-shape-this-app-has-not-been-taught': 'an unsupported request, which is declined',
  'a-secret-only-a-person-can-type':
    'a question whose answer is a secret, which is a person’s to type',
  'a-server-asks-the-person':
    'a request an MCP server made of the person, which is theirs to answer',
}
