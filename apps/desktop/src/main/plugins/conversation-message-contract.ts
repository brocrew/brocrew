import { z } from 'zod'
import type {
  ConversationContext,
  ConversationMessage,
} from '../../../../../plugins/shared/conversation-messages'

export const ConversationContextSchema = z.object({
  workspace: z.string(),
  conversation: z.string(),
  label: z.string(),
}) satisfies z.ZodType<ConversationContext>
export const ConversationMessageSchema = ConversationContextSchema.extend({
  id: z.string(),
  text: z.string(),
}) satisfies z.ZodType<ConversationMessage>
