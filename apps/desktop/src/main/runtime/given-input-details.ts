import type { InjectedInstruction } from '../../shared/instruction-contracts'
import { providerKnowledge } from '../providers/index'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { z } from 'zod'
import type { AgentToolset, ContextReading, ProviderCommand } from '@brobot2/runtime'
import { providerDescriptor, type Provider } from '@brobot2/shared'
import type { AgentMemoryStore } from '../../shared/agent-memory'
import type { SnapshotAnswer } from '../../shared/provider-snapshots'
import {
  WROTE_IT_MEANS,
  type OwnInstructions,
  type OwnInstructionsVersion,
} from '../../shared/own-instructions'
import {
  sizeOf,
  type GivenLaunch,
  type GivenMemoryEntry,
  type GivenProviderParts,
  type GivenRecordMemory,
  type GivenSection,
  type GivenVersion,
  type WhatALaunchGave,
} from '../../shared/what-this-agent-was-given'
import type { InstructionSpan } from '../../shared/whose-text'
import { INSTRUCTION_FILE_CAP, readInstructionFile } from './instructions'
import { workspaceInstructionFiles } from './workspace'

/** The JSON Schema of a tool's arguments, as BroBot declares it (the Codex adapter's derivation). */
export function parametersOf(tool: AgentToolset['tools'][number]): unknown {
  return z.toJSONSchema(z.looseObject(tool.input))
}

/** A toolset's definitions, as one fingerprint: name, description and arguments of each. */
export function toolsetFingerprint(toolset: AgentToolset): string {
  const definitions = toolset.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: parametersOf(tool),
  }))
  return createHash('sha256').update(JSON.stringify(definitions), 'utf8').digest('hex')
}

/** The workspace's own files, as BroBot renders them: text BroBot wrote. */
export function isBroBotsWorkspaceText(text: string): boolean {
  return workspaceInstructionFiles().some((file) => file.content === text)
}

/**
 * **The repository files Codex's own discovery would read in `cwd`, now** — one per folder, an
 * override before `AGENTS.md`, from the repository's root down to the folder.
 * For a conversation whose launch reported none (one with no launch record); a live Codex
 * conversation's are the ones it reported.
 */

interface ReadNow {
  readonly text: string
  readonly bytes: number
  readonly truncated: boolean
}

/**
 * A file a launch named, read now with the launch's own reader and cap, so an unchanged file reads
 * as it did at launch. `null` when it cannot be read.
 */
export function readNow(path: string): ReadNow | null {
  const read = readInstructionFile(path, INSTRUCTION_FILE_CAP)
  if (!read.ok) return null
  return { text: read.text, bytes: read.bytes, truncated: read.truncated }
}

/** The own-instructions version, in the read's words. */
export function versionOf(one: OwnInstructionsVersion): GivenVersion {
  return {
    version: one.version,
    whoWroteIt: one.whoWroteIt,
    whoWroteItMeans: WROTE_IT_MEANS[one.whoWroteIt],
    by: one.by,
    writtenAt: one.writtenAt,
    conversation: one.conversation,
    broughtBack: one.broughtBack,
  }
}

/** The sections of one of BroBot's texts, each with how it was made. */
export function sectionsOf(
  text: string,
  spans: readonly InstructionSpan[],
  version: GivenVersion | null,
  ownNotesVersion: number | null = null,
): GivenSection[] {
  return spans.map((span) => {
    const made: GivenSection['made'] =
      span.whose === 'configured'
        ? 'own-instructions'
        : span.whose === 'own-notes'
          ? 'own-notes'
          : span.whose === 'dynamic'
            ? 'composed-at-launch'
            : 'shipped'
    return {
      heading: span.heading,
      whose: span.whose,
      made,
      version: made === 'own-instructions' ? version : null,
      ...(made === 'own-notes' ? { ownNotesVersion } : {}),
      start: span.start,
      end: span.end,
      size: sizeOf(text.slice(span.start, span.end)),
    }
  })
}

/** What {@link whatItWasGiven} is handed. */
export interface WhatTheReadIsHanded {
  readonly sessionId: string
  readonly provider: Provider
  readonly profileId: string | null
  readonly launch: GivenLaunch
  /** The launch's record, or one composed now when the launch kept none. */
  readonly record: WhatALaunchGave
  readonly own: OwnInstructions | null
  /** The toolset now, as this build hands it over. */
  readonly toolset: AgentToolset
  /** The tool names the provider last published for this conversation, or `null`. */
  readonly published: readonly string[] | null
  /** When the provider published {@link published}: its row's time, or `null`. */
  readonly publishedAt: number | null
  /**
   * The provider's newest command list since the conversation's newest launch, with its row's time,
   * or `null` where it has listed none since.
   */
  readonly listedCommands: {
    readonly commands: readonly ProviderCommand[]
    readonly at: number
    /** Rows the provider named that the list does not carry. */
    readonly dropped: number
  } | null
  /** The newest MCP declaration, or a legacy dynamic thread's start, unless its text was cut. */
  readonly declaredWith: string | null
  /** The external servers this agent is handed now, by name. */
  readonly externalServers: readonly string[]
  readonly memory: { readonly stores: readonly AgentMemoryStore[]; readonly readAt: number }
  readonly providerVersion: string | null
  /** What the host looked up for this conversation's model, or `null`: this app carries none. */
  readonly snapshot: { readonly model: string | null; readonly answer: SnapshotAnswer } | null
  readonly context: ContextReading | null
  readonly now: number
  /**
   * The conversation's approval mode and whether it is planning, as this app's record of it holds
   * them now; `null` where the record does not say.
   */
  readonly standsNow: {
    readonly approval: 'ask' | 'auto' | null
    readonly planning: boolean | null
  }
  /** What Ask does for this agent, where it runs. */
  readonly askSays: string
}

/** One memory entry, read now, compared with the launch's by its name in the store. */
export function aMemoryEntry(
  provider: Provider,
  item: InjectedInstruction & { readonly amendable: boolean },
  atLaunch: readonly GivenRecordMemory[],
  recorded: boolean,
): GivenMemoryEntry {
  const name = basename(item.path)
  const kept = atLaunch.find((one) => one.kind === item.kind && basename(one.path) === name)
  const origin = providerKnowledge[provider].memory.entryOrigin(item.kind)
  return {
    path: item.path,
    kind: item.kind,
    origin,
    reach: item.reach === 'prompt' ? 'in-every-request' : 'when-the-agent-opens-it',
    text: item.text,
    truncated: item.truncated,
    changedSinceLaunch:
      recorded && kept !== undefined && kept.text !== null ? kept.text !== item.text : null,
    textIs: recorded && kept?.text === item.text ? 'as-launched' : 'read-now',
    amendable: item.amendable,
    size: sizeOf(item.text),
  }
}

/**
 * The provider's own parts — the snapshot this build carries for the conversation's model, or why
 * there is none. A snapshot is of the provider version this build bundles, so it says so when the
 * app runs another, or when another build of this app made the launch.
 */
export function providerPartsOf(
  provider: Provider,
  version: string | null,
  looked: WhatTheReadIsHanded['snapshot'],
  launch: GivenLaunch,
): GivenProviderParts {
  const name = providerDescriptor(provider).programName
  if (looked === null) {
    return {
      version,
      model: null,
      snapshot: null,
      why: `This app carries no snapshot of what ${name} puts in front of its model on its own.`,
    }
  }
  const { model, answer } = looked
  if (!answer.found) return { version, model, snapshot: null, why: answer.why }
  const snapshot = answer.snapshot
  return {
    version,
    model,
    snapshot,
    why:
      version !== null && version !== snapshot.version
        ? `This app runs ${name} ${version}, and the snapshot is ${snapshot.label}.`
        : launch.recorded && !launch.thisBuild
          ? `Another build of this app made this conversation’s last launch, and its ${name} may have put other parts in front of the model.`
          : null,
  }
}
