import { join } from 'node:path'
import { splitQualified } from '@brobot2/runtime'
import { OPENCODE_TOOL_NAMING } from '@brobot2/runtime/opencode'
import type { TranscriptPolicy } from '../transcript-policy'

/** BroCrew reads and resumes from its own record; OpenCode's database is not read. */
const NOT_READ = 'BroCrew does not read OpenCode’s own record.'

export const transcripts: TranscriptPolicy = {
  noOwnRecord: NOT_READ,
  splitToolName: (name) => splitQualified(OPENCODE_TOOL_NAMING, name),
  keepEarlierReportedEffort: () => false,
  whatDeletionLeaves: () => [
    'OpenCode’s own database in an agent’s folder isn’t changed; it still holds the conversation.',
  ],
  filesOf: () => [],
  memoryNotesOf: () => [],
  readChild: () => ({ ok: false, reason: 'unsupported' }),
  readTurn: () => ({ line: () => 'done', answer: () => ({ found: false, why: NOT_READ }) }),
  parse: (frames, at) => ({ entries: [], unreadable: frames.length, lastAt: at, edits: undefined }),
  nativePath: () => null,
  ownsRecord: () => false,
  exportPath: (home, ref) => join(home, `${ref.sessionId}.jsonl`),
  exportSupport: () => ({ format: 'opencode', resumable: false, note: NOT_READ }),
}
