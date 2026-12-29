import { z } from 'zod'
import { SHARED_DATA_FEATURE } from '../shared-data-contract'
import {
  CALLER_IDENTITY_FEATURE,
  CONVERSATION_MESSAGES_FEATURE,
} from '../../../../../../plugins/shared/conversation-messages'

export const PLUGIN_FRAMEWORK_FEATURES = [
  'contributions-v1',
  'hooks-v1',
  SHARED_DATA_FEATURE,
  CONVERSATION_MESSAGES_FEATURE,
  CALLER_IDENTITY_FEATURE,
] as const
const identifier = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const HookDeclaration = z
  .strictObject({
    id: identifier,
    kind: z
      .string()
      .max(100)
      .regex(/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){1,3}$/),
    api: z.number().int().min(1).max(100),
    optional: z.literal(true),
    inputs: z.array(z.enum(['resource-titles', 'audio', 'transcript', 'vocabulary'])).max(4),
  })
  .superRefine((hook, context) => {
    const expected: Record<string, readonly string[]> = {
      'turn.context.titles': ['resource-titles'],
      'speech.transcribe': ['audio', 'vocabulary'],
      'speech.speak': [],
      'transcript.cleanup': ['transcript', 'vocabulary'],
    }
    if (
      new Set(hook.inputs).size !== hook.inputs.length ||
      hook.inputs.some((input) => expected[hook.kind] && !expected[hook.kind]!.includes(input))
    )
      context.addIssue({ code: 'custom', message: 'Unsupported hook inputs' })
  })
export type HookDeclaration = z.infer<typeof HookDeclaration>
export function hookSupport(hook: HookDeclaration) {
  // Recognition of a declaration never enables its transport or grants a capability.
  return Object.freeze({
    ...hook,
    inputs: Object.freeze([...hook.inputs]),
    supported: false as const,
  })
}
