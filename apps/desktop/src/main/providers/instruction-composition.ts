import type {
  InjectedInstruction,
  InjectedInstructionKind,
  RefusedInstruction,
  SessionInstructions,
} from '../../shared/instruction-contracts'
import { THIS_CONVERSATION_HEADER } from '../runtime/instruction-headings'
import { agentPreamble } from '../runtime/agent-preamble'

import type { InstructionSpan } from '../../shared/whose-text'
import type {
  InstructionInputs,
  PromptIdentity,
  SessionLaunchRead,
  WorkspaceOwnFile,
} from '../../shared/instruction-types'
import { INSTRUCTION_TOTAL_CAP } from '../../shared/instruction-limits'
import { realPath } from './instruction-io'

/**
 * The read of a provider that takes the composed text as its system prompt and writes memory with
 * ordinary file edits: the transcript shows those writes, and no call shows a recall.
 */
export function readAsSystemHint(
  inputs: InstructionInputs,
  read: {
    readonly memoryLoaded: SessionLaunchRead['memoryLoaded']
    readonly instructions: Pick<
      SessionInstructions,
      'injected' | 'agentMemory' | 'provider' | 'refused' | 'note'
    >
    readonly composed: string | null
    /** The refusals the profile file's own row is read from. */
    readonly profileRefused: readonly RefusedInstruction[]
  },
): SessionLaunchRead {
  const { composed } = read
  return {
    memoryLoaded: read.memoryLoaded,
    instructions: {
      ...read.instructions,
      recallsReported: false,
      writesReported: true,
      ...(inputs.thisConversation === undefined
        ? {}
        : { thisConversation: inputs.thisConversation }),
      composed,
    },
    systemHint: composed,
    firstTurnLead: null,
    profileFile: theProfileFileOf(inputs, read.profileRefused),
  }
}

export function theProfileFileOf(
  inputs: InstructionInputs,
  refused: readonly RefusedInstruction[],
): SessionLaunchRead['profileFile'] {
  const { bundle, bundleComposed } = inputs
  if (bundle === undefined || bundleComposed === undefined) return null
  const declined = refused.find((row) => row.path === bundle.path)
  return {
    path: bundle.path,
    text: bundleComposed.text,
    spans: bundleComposed.spans,
    refused: declined === undefined ? null : declined.reason,
  }
}

export function allocate(
  candidates: readonly InjectedInstruction[],
  injected: InjectedInstruction[],
  refused: RefusedInstruction[],
  /**
   * The bytes this conversation's own block will cost ({@link conversationBlockCost}), spent first:
   * it is emitted whole and never dropped, so the files share what is left.
   */
  reserved: number,
  preamble: string,
): void {
  // The preamble is emitted whenever anything is, so it is spent before anything is granted.
  let budget = INSTRUCTION_TOTAL_CAP - byteLength(preamble) - reserved
  const granted = new Set<InjectedInstruction>()
  // BroBot's own rules first, then identity, then the chain from the agent outwards. `reverse()` on
  // a copy — `candidates` is the prompt order and the emission below still reads it. A `Set`, so
  // the chain's walk, which meets BroBot's rules again, does not take them twice.
  const order = new Set([
    ...candidates.filter((item) => item.kind === 'profile-instructions'),
    ...candidates.filter((item) => item.kind === 'profile-memory'),
    ...candidates.filter((item) => item.kind !== 'profile-memory').reverse(),
  ])
  for (const item of order) {
    const cost = item.bytes + byteLength(blockHeader(item)) + byteLength(BLOCK_SEPARATOR)
    if (cost > budget) continue
    budget -= cost
    granted.add(item)
  }
  // Both lists in PROMPT order, so the drawer reads top-to-bottom the way the model does — the
  // reverse walk above decides *what* survives and says nothing about how it is presented.
  for (const item of candidates) if (granted.has(item)) injected.push(item)
  for (const item of candidates) {
    if (!granted.has(item)) refused.push({ path: item.path, reason: 'over-budget' })
  }
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

export function sendOurWorkspaceBodyOnce(
  candidates: InjectedInstruction[],
  ours: readonly WorkspaceOwnFile[] | undefined,
): { readonly dropped: string; readonly kept: InjectedInstruction } | null {
  if (ours === undefined || ours.length === 0) return null
  // Compares both the real path (as {@link kindFor} does, so an alias of the workspace still
  // matches) and the text, because a name we own is not a claim that we wrote what is at it.
  const published = new Map(ours.map((one) => [realPath(one.path), one.content]))
  const generated = candidates.filter((item) => {
    const wrote = published.get(realPath(item.path))
    // A truncated file needs no separate check: `wrote` is the whole published body and
    // {@link readInstructionFile} truncates at {@link INSTRUCTION_FILE_CAP}, so a cut file cannot
    // equal it.
    return wrote !== undefined && item.text === wrote
  })
  // {@link kindFor} calls the workspace `CLAUDE.md` ours by name, so a file the agent wrote at that
  // path would be labelled as generated by BroBot. A path we publish at is not a claim we wrote
  // what is there: what is not ours goes back to belonging to the place it sits in.
  for (const item of candidates) {
    if (item.kind !== 'workspace-instructions' || generated.includes(item)) continue
    item.kind = 'project-memory'
  }

  // Everything that is ours is labelled ours, whether or not anything is dropped: our `CLAUDE.md`
  // may be absent or refused (the `AGENTS.md` twin carries the body alone), or the pair may no
  // longer be one text. `repository-conventions` would be wrong, as the workspace is not a repository.
  for (const item of generated) item.kind = 'workspace-instructions'

  // One copy is not a duplication, and the label above is all it needed.
  if (generated.length < 2) return null
  // The last in prompt order survives; everything else that is the same body of ours goes.
  const keep = generated[generated.length - 1]
  if (keep === undefined) return null
  let dropped: string | null = null
  for (const item of generated) {
    // The two are compared to each other, not only to their published bodies: they are one text only
    // while `renderFor`'s header ternary has two identical arms, and if they diverge both must be sent.
    if (item === keep || item.text !== keep.text) continue
    dropped = item.path
    candidates.splice(candidates.indexOf(item), 1)
  }
  return dropped === null ? null : { dropped, kept: keep }
}

export function sectionsOf(
  kind: InjectedInstructionKind,
  text: string,
  composed: { readonly text: string; readonly spans: readonly InstructionSpan[] } | undefined,
): { sections?: readonly InstructionSpan[] } {
  if (kind !== 'profile-instructions' || composed === undefined) return {}
  return composed.text === text ? { sections: composed.spans } : {}
}

export function composeSystemHint(
  injected: readonly InjectedInstruction[],
  /**
   * This conversation's own text, appended last under {@link THIS_CONVERSATION_HEADER}: the CLI
   * orders general to specific and one conversation is the most specific scope. The header keeps it
   * from reading as the end of the file before it. On Codex it is the whole composition and rides
   * the first message of each life ({@link SessionLaunchRead.firstTurnLead}).
   */
  thisConversation?: { readonly text: string },
  identity?: PromptIdentity,
): string | undefined {
  const parts: string[] = []
  if (injected.length > 0) {
    const blocks = injected.map((item) => `${blockHeader(item)}${item.text}`)
    parts.push(`${agentPreamble(identity)}${BLOCK_SEPARATOR}${blocks.join(BLOCK_SEPARATOR)}`)
  } else if (identity !== undefined && thisConversation !== undefined) {
    parts.push(agentPreamble(identity))
  }
  if (thisConversation !== undefined) parts.push(conversationBlock(thisConversation.text))
  return parts.length === 0 ? undefined : parts.join(BLOCK_SEPARATOR)
}

export function conversationBlock(text: string): string {
  return `${THIS_CONVERSATION_HEADER}${BLOCK_SEPARATOR}${text}`
}

export function headingAsSent(
  item: Pick<InjectedInstruction, 'path' | 'kind'>,
  first: boolean,
  preamble: string = agentPreamble(),
): string {
  const line = blockHeader(item).slice(0, -BLOCK_SEPARATOR.length)
  return first ? `${preamble}${BLOCK_SEPARATOR}${line}` : line
}

export function conversationBlockCost(
  thisConversation: { readonly text: string } | undefined,
): number {
  return thisConversation === undefined
    ? 0
    : byteLength(conversationBlock(thisConversation.text)) + byteLength(BLOCK_SEPARATOR)
}

function blockHeader(item: Pick<InjectedInstruction, 'path' | 'kind'>): string {
  return `Contents of ${item.path} (${scopeWording(item.kind)}):${BLOCK_SEPARATOR}`
}

export const BLOCK_SEPARATOR = '\n\n'

function scopeWording(kind: InjectedInstructionKind): string {
  // Each kind gets its own wording so none arrives under the CLI's phrase for a file it is not:
  // neither generated kind is "checked into the codebase". This conversation's own text is a
  // separate block, last.
  if (kind === 'profile-instructions') return 'generated by BroCrew for this profile at this launch'
  if (kind === 'repository-conventions') {
    return "this repository's shared agent conventions, read by BroCrew so both engines get them"
  }
  if (kind === 'workspace-instructions') return 'generated by BroCrew for this workspace'
  return kind === 'profile-memory'
    ? "this profile's private instructions for all projects"
    : 'project instructions, checked into the codebase'
}
