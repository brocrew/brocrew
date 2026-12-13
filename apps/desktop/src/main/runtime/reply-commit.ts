import type { TranscriptEvent } from '../../shared/conversation-events'
import type { ResourceToKeep } from '../database/work-replies'
import { textWithOverflowResource } from './send-overflow'

type WorkRepliedEvent = Extract<TranscriptEvent, { type: 'work_replied' }>

/** The reply's row, naming the ids its resources are kept under, before anything is written. */
export function theWorkReplyEvent(
  reply: Omit<WorkRepliedEvent, 'resources' | 'resultDocument'>,
  resources: readonly Pick<ResourceToKeep, 'resource'>[],
  resultIndex: number,
  overflowIndex: number,
): WorkRepliedEvent {
  const resultDocument = resources[resultIndex]?.resource
  return {
    ...reply,
    summary: textWithOverflowResource(reply.summary, resources[overflowIndex]?.resource),
    resources: resources.map((one) => one.resource),
    ...(resultDocument === undefined ? {} : { resultDocument }),
  }
}
