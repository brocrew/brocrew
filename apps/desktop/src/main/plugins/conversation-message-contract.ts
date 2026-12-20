import { z } from 'zod'
import type {
  CallContext,
  ConversationContext,
  ConversationMessage,
} from '../../../../../plugins/shared/conversation-messages'

export const ConversationContextSchema = z.object({
  workspace: z.string(),
  conversation: z.string(),
  label: z.string(),
}) satisfies z.ZodType<ConversationContext>
/** The tool-call context only: an agent means nothing in a plugin's message to a conversation. */
export const CallContextSchema = ConversationContextSchema.extend({
  agent: z.object({ slug: z.string().min(1).max(256), name: z.string().max(256) }).optional(),
}) satisfies z.ZodType<CallContext>
export const ConversationMessageSchema = ConversationContextSchema.extend({
  id: z.string(),
  text: z.string(),
}) satisfies z.ZodType<ConversationMessage>
