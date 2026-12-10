import type { InjectedInstruction, RefusedInstruction } from '../../../shared/instruction-contracts'
import { INSTRUCTION_FILE_CAP, INSTRUCTION_TOTAL_CAP } from '../../../shared/instruction-limits'
import type { InstructionInputs, SessionLaunchRead } from '../../../shared/instruction-types'
import { agentPreamble } from '../../runtime/agent-preamble'
import {
  BLOCK_SEPARATOR,
  allocate,
  composeSystemHint,
  conversationBlockCost,
  sectionsOf,
  theProfileFileOf,
} from '../instruction-composition'
import { readInstructionFile } from '../instruction-io'
import type { InstructionPolicy } from '../knowledge-policy'
import { given } from './given'
import { MEMORY_INDEX, memoryDir, readOpencodeMemory } from './memory'

const NOTE =
  'BroCrew sends the profile’s instructions, its memory index and this conversation’s text in ' +
  'OpenCode’s system prompt. OpenCode reads the folder’s AGENTS.md itself.'

function profileInstructions(
  inputs: InstructionInputs,
  refused: RefusedInstruction[],
): InjectedInstruction[] {
  if (inputs.bundle?.ok === false)
    refused.push({ path: inputs.bundle.path, reason: inputs.bundle.reason })
  if (inputs.bundle?.ok !== true) return []
  const { path } = inputs.bundle
  const readAt = Date.now()
  const read = readInstructionFile(
    path,
    Math.max(
      INSTRUCTION_FILE_CAP,
      Math.min(INSTRUCTION_TOTAL_CAP, Buffer.byteLength(inputs.bundleComposed?.text ?? '', 'utf8')),
    ),
  )
  if (!read.ok) {
    refused.push({ path, reason: read.reason })
    return []
  }
  const { text, bytes, truncated } = read
  const sections = sectionsOf('profile-instructions', text, inputs.bundleComposed)
  return [{ kind: 'profile-instructions', path, text, bytes, truncated, readAt, ...sections }]
}

/** Where the agent's memory is, and its index when there is one. */
function memorySection(home: string): string {
  const dir = memoryDir(home)
  const index = readInstructionFile(`${dir}/${MEMORY_INDEX}`, INSTRUCTION_FILE_CAP)
  const text = index.ok ? index.text.trim() : ''
  return [
    '## Your memory',
    `Your memory folder is ${dir}. ${MEMORY_INDEX} there is its index, one line per note; open a ` +
      'note only when you need it. To save memory, when you may, write a note file there and add ' +
      'its line to the index.',
    ...(text === '' ? [] : [`Contents of ${dir}/${MEMORY_INDEX}:`, text]),
  ].join(BLOCK_SEPARATOR)
}

function read(inputs: InstructionInputs): SessionLaunchRead {
  const injected: InjectedInstruction[] = []
  const refused: RefusedInstruction[] = []
  allocate(
    profileInstructions(inputs, refused),
    injected,
    refused,
    conversationBlockCost(inputs.thisConversation),
    agentPreamble(inputs.identity),
  )
  const memory = readOpencodeMemory(inputs.providerHome)
  const composed = [
    composeSystemHint(injected, inputs.thisConversation, inputs.identity),
    memorySection(inputs.providerHome),
  ]
    .filter((part) => part !== undefined)
    .join(BLOCK_SEPARATOR)
  const indexed = memory.memory.find((item) => item.reach === 'prompt')
  return {
    memoryLoaded:
      indexed === undefined
        ? null
        : {
            type: 'memory_loaded',
            index: indexed.path,
            beside: memory.notes,
            lookedAt: Date.now(),
          },
    instructions: {
      injected,
      agentMemory: memory.memory,
      provider: [],
      refused: [...refused, ...memory.refused],
      note: NOTE,
      recallsReported: false,
      writesReported: true,
      ...(inputs.thisConversation === undefined
        ? {}
        : { thisConversation: inputs.thisConversation }),
      composed,
    },
    systemHint: composed,
    firstTurnLead: null,
    profileFile: theProfileFileOf(inputs, refused),
  }
}

export const instructions: InstructionPolicy = {
  read,
  given,
  bundleLeaf: 'brobot-instructions.md',
}
