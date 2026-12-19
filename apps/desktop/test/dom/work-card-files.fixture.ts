import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { KeptFile } from '../../src/shared/runtime-ipc'
import type { WorkEdge } from '../../src/shared/who-called-whom'
import { META } from './harness'

/** The work-card suites' one clock time: when the brief was given and its input kept. */
export const AT = new Date(2026, 8, 30, 19, 34).getTime()

/** ⚑ This conversation is GIVEN `label` by BroBot, at `givenAt`. */
export const edge = (label: string, givenAt: number): WorkEdge => ({
  piece: `work_${label}`,
  label,
  title: label,
  from: 'sess_brobot',
  fromIdentity: 'brobot',
  to: META.sessionId,
  toIdentity: 'dev',
  state: 'working',
  givenAt,
  endedAt: null,
})

/** A file BroBot kept on `label`'s piece at {@link AT}: an input unless `over` says otherwise. */
export const kept = (
  over: Partial<KeptFile> & Pick<KeptFile, 'resourceId' | 'label'>,
): KeptFile => ({
  title: 'Input for test 2 and 5',
  name: 'w1.3.1-input.md',
  form: 'markdown',
  bytes: 70,
  role: 'input',
  keptAt: AT,
  sha256: over.resourceId.padEnd(64, '0'),
  addedBy: { conversation: META.sessionId, name: 'BroBot', identity: 'brobot' },
  piece: `work_${over.label}`,
  pieceTitle: null,
  ...over,
})

/** The two events of BroBot giving this conversation W1.3, made fresh for each suite. */
export const givenW13 = (): TranscriptEvent[] => [
  {
    type: 'user_turn',
    text: 'Test 2 and 5, with the input attached.',
    relayedFrom: 'sess_brobot',
    relayedFromProfile: 'brobot',
    piece: 'work_3',
    label: 'W1.3',
  } as TranscriptEvent,
  {
    type: 'work_given',
    piece: 'work_3',
    label: 'W1.3',
    parent: 'work_1',
    givenBy: 'sess_brobot',
    title: 'Test 2 and 5',
    brief: 'Test 2 and 5, with the input attached.',
  } as TranscriptEvent,
]
