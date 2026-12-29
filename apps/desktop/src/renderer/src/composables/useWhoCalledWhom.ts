import { ref, shallowRef, type Ref } from 'vue'
import type { MainTab } from './useMainTab'
import type { TheWholeForest } from '../../../shared/the-whole-forest'
import type { WhatIsBeingDone } from '../../../shared/what-is-being-done'
import type { HeldMessages } from '../lib/held-messages'
import type { PickedModel } from '../lib/model-lists'
import type { RailSays } from '../lib/agent-state'
import type { FilesRead } from '../lib/files-kept'
import type { CastReading } from '../lib/working-together'
import type { ResumableSessionInfo } from '../../../shared/runtime-ipc'
import type { ListedConversation } from '../lib/conversation-list'
import type { ReadConversationIdentities } from './useConversationIdentities'

export type RunningConversation = Readonly<
  Pick<ResumableSessionInfo, 'sessionId' | 'provider' | 'connectionId' | 'state'> &
    Partial<Pick<ResumableSessionInfo, 'model' | 'reasoningEffort'>>
>

/**
 * Window-wide readings and actions, written by the screen's composables and the rail.
 * Components read it through useWhoCalledWhom without a prop chain. Holds no bridge.
 */
interface CastState {
  /** The rail's conversation list; null where the rail has not read one. */
  readonly listedConversations: readonly ListedConversation[] | null
  /**
   * Conversations the rail sees running, with host states; null where the rail has not read them.
   */
  readonly runningConversations: readonly RunningConversation[] | null
  /** null: no reading is held, which is not an empty band. */
  readonly reading: CastReading | null
  /** Set while a read is in flight for a conversation with no answered reading. */
  readonly loadingFor: string | null
  /**
   * Opens a conversation, on `tab` where one is named and else on the tab already chosen; null where
   * no screen supplies it.
   */
  /** Settles once the conversation is on screen, or could not be opened. */
  readonly goTo: ((conversation: string, tab?: MainTab) => unknown) | null
  /** Resolves to the host's refusal, or null; null where no screen supplies it. */
  readonly compact: ((conversation: string) => Promise<string | null>) | null
  /** Change one of these conversations' model and effort; the host's refusal, or null. */
  readonly pickModel: ((conversation: string, pick: PickedModel) => Promise<string | null>) | null
  /** The newest who-spawned-whom tree read; null until one lands. */
  readonly forest: TheWholeForest | null
  /**
   * What the rail's row says of each conversation, so cards and the rail agree.
   * null where no rail is on screen.
   */
  readonly railSays: ReadonlyMap<string, RailSays> | null
  /** Bytes each running conversation's process holds, by conversation, as the last read said. */
  readonly processMemory: ReadonlyMap<string, number>
  /**
   * Main's sentence where the last read could measure no process at all, else null. With it set, a
   * conversation with no figure is not said to be stopped.
   */
  readonly memoryUnmeasured: string | null
  /** Ask when a desktop drawer comes into view. */
  readonly readProcessMemory: (() => void) | null
  /**
   * Files kept in the tree of the conversation on screen; null holds nothing, not an empty list.
   */
  readonly treeFiles: FilesRead | null
  /** Files the conversation on screen added; null holds nothing. */
  readonly cardFiles: FilesRead | null
  /** The conversation on screen, or null where the screen shows none. */
  readonly shownConversation: string | null
  /** The newest answer of any read of what each conversation is doing; null until one answers. */
  readonly atWork: WhatIsBeingDone | null
  /** Null where no screen supplies it. */
  readonly readAtWork: (() => void) | null
  /** Reads conversations' own titles; null where no screen supplies it. */
  readonly readIdentities: ReadConversationIdentities | null
  /** Moves when a title may have changed. */
  readonly identityRevision: number
  /** What became of messages held for other conversations; null where no screen supplies it. */
  readonly heldMessages: HeldMessages | null
  /** Null where no screen supplies it. */
  readonly openConnections: (() => void) | null
}

export type TheCast = { readonly [K in keyof CastState]: Readonly<Ref<CastState[K]>> }

export type { RailSays } from '../lib/agent-state'

type RailOwned = 'listedConversations' | 'runningConversations'

export interface RailFacts {
  update(changes: Partial<Pick<CastState, RailOwned>>): void
  clear(): void
}

export interface ScreenFacts {
  update(changes: Partial<Omit<CastState, RailOwned>>): void
  release(): void
}

type CastRefs = { readonly [K in keyof CastState]: Ref<CastState[K]> }

let shared: CastRefs | null = null

function refs(): CastRefs {
  shared ??= {
    // The rail's facts are replaced whole, never changed in place, and readers search them on
    // every move: held shallow, a search walks plain rows rather than a reactive copy of each.
    listedConversations: shallowRef<readonly ListedConversation[] | null>(null),
    runningConversations: shallowRef<readonly RunningConversation[] | null>(null),
    reading: ref<CastReading | null>(null),
    loadingFor: ref<string | null>(null),
    goTo: ref<CastState['goTo']>(null),
    compact: ref<((conversation: string) => Promise<string | null>) | null>(null),
    pickModel: ref<((conversation: string, pick: PickedModel) => Promise<string | null>) | null>(
      null,
    ),
    forest: ref<TheWholeForest | null>(null),
    railSays: shallowRef<ReadonlyMap<string, RailSays> | null>(null),
    processMemory: ref<ReadonlyMap<string, number>>(new Map()),
    memoryUnmeasured: ref<string | null>(null),
    readProcessMemory: ref<(() => void) | null>(null),
    treeFiles: ref<FilesRead | null>(null),
    cardFiles: ref<FilesRead | null>(null),
    shownConversation: ref<string | null>(null),
    atWork: shallowRef<WhatIsBeingDone | null>(null),
    readAtWork: ref<(() => void) | null>(null),
    readIdentities: shallowRef<ReadConversationIdentities | null>(null),
    identityRevision: ref(0),
    heldMessages: shallowRef<HeldMessages | null>(null),
    openConnections: ref<(() => void) | null>(null),
  }
  return shared
}

function write(changes: Partial<CastState>): void {
  const all = refs()
  for (const key of Object.keys(changes) as (keyof CastState)[])
    (all[key] as Ref<unknown>).value = changes[key]
}

export function useWhoCalledWhom(): TheCast {
  return refs()
}

/** The writer of the two lists: the Mac's `SideRail`, or the phone's shell, which has no rail. */
export function railFacts(): RailFacts {
  return {
    update: write,
    clear: () => write({ listedConversations: null, runningConversations: null }),
  }
}

/** The writer of everything but the two lists: the Mac's screen, or the phone's shell. */
export function screenFacts(): ScreenFacts {
  return {
    update: write,
    // Keeps reading, forest and atWork for the next screen.
    release: () =>
      write({
        goTo: null,
        compact: null,
        pickModel: null,
        loadingFor: null,
        railSays: null,
        processMemory: new Map(),
        memoryUnmeasured: null,
        readProcessMemory: null,
        treeFiles: null,
        cardFiles: null,
        shownConversation: null,
        readAtWork: null,
        readIdentities: null,
        heldMessages: null,
        openConnections: null,
      }),
  }
}

import.meta.hot?.dispose(() => {
  shared = null
})
