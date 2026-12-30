import type { CreateSessionInput } from '../../../shared/runtime-ipc'
import { NO_LAUNCH_CHOICES } from './launch-choices'
import { theFormSends, type ModelLists } from './model-lists'

/** What the form for this agent starts with when nothing in it is changed, or why it can't start. */
export async function theUntouchedForm(
  lists: Pick<ModelLists, 'resolve' | 'read' | 'choices' | 'readiness'>,
  profileId: string,
  approvalMode: 'ask' | 'auto' | null,
): Promise<
  | { readonly starts: CreateSessionInput & { readonly profileId: string } }
  | { readonly why: string }
> {
  const { provider } = await lists.resolve({ profileId, askedProvider: null, providers: [] })
  await lists.read(provider, profileId, { once: true })
  const connectionId = lists.choices(provider, profileId)?.defaultConnectionId
  if (connectionId === undefined) return { why: 'There is no provider set up for it.' }
  await lists.read(provider, profileId, { once: true, connectionId })
  const check = lists.readiness(provider, profileId, connectionId)
  if (check.state === 'settled' && check.reason !== null) return { why: check.reason }
  const pick = theFormSends(NO_LAUNCH_CHOICES, lists.choices(provider, profileId, connectionId))
  if (pick === null) return { why: 'No model is chosen for it. The person picks one first.' }
  return {
    starts: {
      provider,
      profileId,
      approvalMode: approvalMode ?? 'ask',
      model: pick.model,
      connectionId,
      ...(pick.effort === null ? {} : { reasoningEffort: pick.effort }),
    },
  }
}
