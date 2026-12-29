import { isAbsolute } from 'node:path'
import { z } from 'zod'
import {
  PATH_SEGMENT_RULE,
  PATH_SEGMENT_MAX_LENGTH,
  AGENT_DISPLAY_NAME_CHARS,
  isPathSegment,
} from '../../shared/runtime-ipc'
import { NOTHING_TO_SEND, hasSomethingToSend } from '../../shared/something-to-send'
import { OWN_INSTRUCTIONS_CHARS } from '../../shared/own-instructions'
import { ownNotesTextFits, OWN_NOTES_TEXT_PROBLEM } from '../../shared/own-notes'
import { INSTRUCTION_FILE_CAP } from './instructions'
import { MAX_HANDED_PATHS, MAX_PATH_CHARS, ON_SCREEN_CHARS } from '../../shared/text-budgets'

/** Ids are bounded so the renderer cannot make main work on an unbounded string. */
const sessionId = z.string().min(1).max(200)
const requestId = z.string().min(1).max(200)
const messageId = z.string().min(1).max(200)
/**
 * A part of a delete, by the id its check gave it: `records`, `files:<conversation>` or
 * `note:<path>`, so a note's path plus its prefix is the longest.
 */
const deletePartId = z
  .string()
  .min(1)
  .max(MAX_PATH_CHARS + 16)
/** Optional means the default profile. */
const profileId = z.string().refine(isPathSegment, `must be ${PATH_SEGMENT_RULE}`).optional()
const aModelsName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  // eslint-disable-next-line no-control-regex -- the control characters are what this refuses
  .refine((said) => !/[\u0000-\u001f\u007f]/.test(said), 'must have no control characters')
/** Required, unlike `profileId`: an omitted name would mean the default profile. */
const agentSlug = z.string().refine(isPathSegment, `must be ${PATH_SEGMENT_RULE}`)
const agentDisplayName = z.string().max(AGENT_DISPLAY_NAME_CHARS)
const ownInstructions = z.string().max(OWN_INSTRUCTIONS_CHARS)
const ownNotesText = z.string().refine(ownNotesTextFits, OWN_NOTES_TEXT_PROBLEM)
const ownNotesVersion = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
/**
 * Counted in bytes: INSTRUCTION_FILE_CAP is the byte cap the instruction reader
 * truncates files at.
 */
const memoryText = z
  .string()
  .refine(
    (text) => Buffer.byteLength(text, 'utf8') <= INSTRUCTION_FILE_CAP,
    `must be at most ${String(INSTRUCTION_FILE_CAP)} bytes`,
  )
/** Length only: `externalMcpNameRefusal` judges the name, with a sentence a person can act on. */
const externalMcpServerName = z.string().max(PATH_SEGMENT_MAX_LENGTH)
const externalMcpUrl = z.string().max(MAX_PATH_CHARS)
/**
 * `ems:<folded name>`; the `:` is outside the path-segment alphabet, so only the
 * length is bounded.
 */
const externalMcpServerId = z.string().max(PATH_SEGMENT_MAX_LENGTH + 8)
const launchKey = z.string().min(1).max(200)
/**
 * `recheckHandedPaths` re-classifies each path before sending, refuses one whose
 * kind changed, and re-derives `outsideCwd`.
 */
const attachments = z
  .array(
    z.object({
      // Absolute, so a relative path is not resolved against the main process's cwd.
      path: z
        .string()
        .min(1)
        .max(MAX_PATH_CHARS)
        .refine((each) => isAbsolute(each), 'a handed path must be absolute'),
      kind: z.enum(['file', 'directory']),
      outsideCwd: z.boolean(),
    }),
  )
  .max(MAX_HANDED_PATHS)
  .optional()

/**
 * One factory for the send verbs, checked with `hasSomethingToSend`, the composer's
 * own check, so an attachment-only send passes. The refusal sits on `text` for
 * `describeIssues`.
 */
function sendShaped<K extends 'send' | 'sendInterrupting' | 'queueMessage' | 'startAndSend'>(
  kind: K,
) {
  return z
    .object({
      kind: z.literal(kind),
      sessionId,
      text: z.string(),
      attachments,
      onScreen: z.string().max(ON_SCREEN_CHARS).optional(),
      viaAssistant: z.literal(true).optional(),
    })
    .refine((command) => hasSomethingToSend(command.text, command.attachments?.length ?? 0), {
      message: NOTHING_TO_SEND,
      path: ['text'],
    })
}

/**
 * Same rule as the send verbs; optional because an absent text ends plan mode
 * without sending.
 */
const goAheadText = z
  .string()
  .refine((text) => hasSomethingToSend(text, 0), NOTHING_TO_SEND)
  .optional()

const childMessage = z.string().refine((text) => hasSomethingToSend(text, 0), NOTHING_TO_SEND)

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('; ')
}

export {
  sessionId,
  requestId,
  messageId,
  deletePartId,
  profileId,
  aModelsName,
  agentSlug,
  agentDisplayName,
  ownInstructions,
  ownNotesText,
  ownNotesVersion,
  memoryText,
  externalMcpServerName,
  externalMcpUrl,
  externalMcpServerId,
  launchKey,
  sendShaped,
  goAheadText,
  childMessage,
  describeIssues,
}
