import type { ChildWorkResult, WorkflowOutputResult } from '../../src/shared/runtime-ipc'

/**
 * The child's file, in the events the importer really produces — enough to render a panel. Typed as
 * the read that succeeded, so a suite can spread it into a richer one.
 */
export const CHILD: ChildWorkResult & { ok: true } = {
  ok: true,
  part: 'transcript',
  name: 'agent-a4d82f4376e9dd5c5.jsonl',
  runId: 'wf_7658bea5-b25',
  taskId: 'waw6gpzzj',
  text: '{"type":"assistant_message","text":"Done."}',
  truncated: false,
  bytes: 43,
  // ⚠️ No `as ChildWorkResult`. The annotation alone type-checks this literal, and the cast would
  // additionally suppress a MISSING required field — so a fixture that had drifted from the type
  // would keep compiling. Found in review.
  entries: [{ type: 'assistant_message', text: 'Done.' }],
}

export const OUTPUT: WorkflowOutputResult = {
  ok: true,
  name: 'journal.jsonl',
  text: '{"agent":1,"result":"ok"}',
  truncated: false,
  bytes: 25,
}
