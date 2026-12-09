import type { SessionStatus } from '../../../shared/runtime-ipc'

/**
 * Drawer rules (tabs, widths, waiting signals) kept out of components so tests
 * can check them as plain functions.
 */

/** The tabs, in strip order. */
export const DRAWER_TABS = [
  {
    id: 'open',
    label: 'Agent',
    icon: '#i-bot',
    hint: 'Agent settings, current work and anything waiting for you.',
  },
  {
    id: 'info',
    label: 'Info',
    icon: '#i-info',
    hint: 'Folder, profile and memory',
  },
  {
    id: 'changes',
    label: 'Changes',
    icon: '#i-diff',
    // The strip may show a muted count of touched files here, and no attention signal.
    hint: 'What this conversation did to your working tree',
  },
  {
    id: 'work',
    label: 'Work',
    icon: '#i-list',
    // Like Changes, a muted count of open work and no attention signal.
    hint: 'Work given to other agents, and its progress',
  },
] as const

export type DrawerTab = (typeof DRAWER_TABS)[number]['id']

/** Planned tabs, drawn dimmed and disabled on the strip. */
export const RESERVED_TABS: readonly {
  readonly id: string
  readonly label: string
  readonly icon: string
  readonly hint: string
}[] = [
  // Typed, not `[] as const`, so the empty list keeps an element type.
]

export const DEFAULT_TAB: DrawerTab = 'open'

/**
 * The tab whose body (SessionPanel) holds WorkingTogether; ConversationPane opens it by this name.
 */
export const TAB_OF_THE_BAND: DrawerTab = 'open'

/** Which tab's body holds the agent card, with the conversation's model, plan and approval mode. */
export const TAB_OF_THE_SETTINGS: DrawerTab = 'open'

/**
 * The tab is persisted, so a stored id may come from an older build; a retired
 * one such as `controls` falls back to DEFAULT_TAB.
 */
export function isDrawerTab(value: unknown): value is DrawerTab {
  return DRAWER_TABS.some((tab) => tab.id === value)
}

/**
 * Mirror tokens.css (--transcript-min, --transcript-comfort, --drawer-w-min,
 * --drawer-w-max); change both together.
 */
export const TRANSCRIPT_MIN = 560
/**
 * The transcript's comfortable width: the 760px message measure and the reading column's 24px
 * padding on both sides. The drawer grows past its floor only once the transcript has this.
 */
export const TRANSCRIPT_COMFORT = 808
export const DRAWER_W_MIN = 360
export const DRAWER_W_MAX = 560

export type DrawerFit = 'docked' | 'overlay'

/**
 * Docked only while the transcript's floor and the drawer's floor both fit;
 * otherwise the drawer floats over the transcript.
 */
export function drawerFit(available: number): DrawerFit {
  return available >= TRANSCRIPT_MIN + DRAWER_W_MIN ? 'docked' : 'overlay'
}

export interface AttentionInput {
  waiting: number
  status: SessionStatus | null
  drawerOpen: boolean
  tab: DrawerTab
}

/** Every signal that a card is waiting, so it shows on any tab and with the drawer shut. */
export interface AttentionTraces {
  /** The count on the drawer toggle. **Outside the drawer**, and on screen open or shut. */
  badge: boolean
  /** The toggle also goes amber and pulses: something waits AND the drawer is shut. */
  urgent: boolean
  /** The top bar states it in words. **Outside the drawer**, and independent of it. */
  statusPill: boolean
  /** The Open tab wears a dot — drawer open, attention located to the tab that holds it. */
  tabDot: boolean
  /** The cross-tab bar: on any other tab, a card is never *merely* a dot. */
  crossTab: boolean
}

export function attentionTraces(input: AttentionInput): AttentionTraces {
  const waiting = input.waiting > 0
  return {
    badge: waiting,
    urgent: waiting && !input.drawerOpen,
    // Read from the host's session status, not the local count: where they briefly
    // disagree, the host is right.
    statusPill: input.status === 'waiting_permission',
    tabDot: waiting && input.drawerOpen,
    crossTab: waiting && input.drawerOpen && input.tab !== 'open',
  }
}
