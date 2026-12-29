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
    // Retain the saved tab id when Changes moves into Files here.
    id: 'changes',
    label: 'Files here',
    icon: '#i-file',
    hint: 'Files, generated images and changes in this conversation',
  },
  {
    id: 'info',
    label: 'Info',
    icon: '#i-info',
    hint: 'Folder, profile and memory',
  },
] as const

export type DrawerTab = (typeof DRAWER_TABS)[number]['id']

export const DEFAULT_TAB: DrawerTab = 'open'

/** Which tab's body holds the agent card, with the conversation's model, plan and approval mode. */
export const TAB_OF_THE_SETTINGS: DrawerTab = 'open'

/**
 * The tab is persisted, so a stored id may come from an older build; a retired
 * one such as `controls` falls back to DEFAULT_TAB.
 */
export function isDrawerTab(value: unknown): value is DrawerTab {
  return DRAWER_TABS.some((tab) => tab.id === value)
}

/** One set of bounds for the grid, floating drawer and resize control. */
export const TRANSCRIPT_MIN = 560
export const DRAWER_W_MIN = 360
/** The widest floating panel, and the widest one nobody has dragged. */
export const DRAWER_W_MAX = 560
/** What a person who drags the panel wide keeps of the conversation beside it. */
const BESIDE_MIN = 360
const HEADER_MIN = 300

export type DrawerFit = 'docked' | 'overlay'

/**
 * Docked only while the transcript's floor and the drawer's floor both fit;
 * otherwise the drawer floats over the transcript.
 */
export function drawerFit(available: number): DrawerFit {
  return available >= TRANSCRIPT_MIN + DRAWER_W_MIN ? 'docked' : 'overlay'
}

export function limitDrawerWidth(
  width: number,
  { min, max }: { min: number; max: number },
): number {
  return Math.min(max, Math.max(min, Math.round(width)))
}

/** Keep a chosen width through a temporary squeeze. Until the first drag, let the pane decide. */
export function drawerSize(available: number, preferred?: number, away = false, whole = false) {
  const fit = drawerFit(available)
  const header = away ? 436 : HEADER_MIN
  // A floating panel can move below the header. Only a docked panel needs a column beside it.
  const max = Math.floor(
    fit === 'docked' ? available - Math.max(BESIDE_MIN, header) : Math.min(DRAWER_W_MAX, available),
  )
  const min = Math.min(DRAWER_W_MIN, max)
  // Its bounds stay those beside the conversation: a drag or an arrow key goes back to them.
  if (whole) return { fit: 'overlay' as DrawerFit, belowHeader: true, min, max, width: available }
  // The docked panel starts at 440 in a 1068 px pane and takes about a third of extra space.
  // Leave the header alongside a floating panel whenever the initial width can give way.
  const initial =
    fit === 'docked'
      ? Math.min(
          DRAWER_W_MAX,
          Math.floor(available - TRANSCRIPT_MIN),
          440 + (available - 1068) * 0.34,
        )
      : Math.min(394, Math.floor(available - header))
  const width = limitDrawerWidth(preferred ?? initial, { min, max })
  const belowHeader = available - width < header
  return { fit, belowHeader, min, max, width }
}

/** The marks inside the open panel for a card that waits. The header's button carries the count. */
interface AttentionTraces {
  /** The Agent tab wears a dot: attention located to the tab that holds the card. */
  tabDot: boolean
  /** The cross-tab bar: on any other tab, a card is never *merely* a dot. */
  crossTab: boolean
}

export function attentionTraces(input: {
  readonly waiting: number
  readonly tab: DrawerTab
}): AttentionTraces {
  const waiting = input.waiting > 0
  return { tabDot: waiting, crossTab: waiting && input.tab !== 'open' }
}
