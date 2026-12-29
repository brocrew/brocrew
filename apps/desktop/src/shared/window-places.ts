interface WindowPlaceEntry {
  /** What the left menu, search and Back call it. */
  readonly name: string
  /** The page of RuntimeScreen that draws it. */
  readonly page: string
  /** Its icon in the left menu's list, for a place that has a row there. */
  readonly menuIcon?: string
}

/**
 * The places the window can show besides a conversation, by the word each goes by. The left menu
 * lists those with an icon, in this order.
 */
export const WINDOW_PLACES = {
  waiting: { name: 'Waiting on you', page: 'waiting' },
  new: { name: 'New conversation', page: 'launcher' },
  scheduled: { name: 'Scheduled', page: 'scheduled', menuIcon: 'clock' },
  // `away` is limited to a recent-activity time window and `waiting` is not, so they stay separate.
  away: { name: 'Recent activity', page: 'away', menuIcon: 'activity' },
  // Not only the app's own: it also holds the conversations from the person's provider homes.
  sessions: { name: 'All conversations', page: 'sessions', menuIcon: 'archive' },
  files: { name: 'Files', page: 'files', menuIcon: 'file' },
  // Team is all agents, also those never run; one of them is an agent.
  team: { name: 'Team', page: 'team', menuIcon: 'bot' },
  // The parts of Settings are reached by their own words too.
  plugins: { name: 'Plugins', page: 'settings', menuIcon: 'tool' },
  settings: { name: 'Settings', page: 'settings', menuIcon: 'gear' },
  tools: { name: 'Tools', page: 'settings' },
  providers: { name: 'Providers', page: 'settings' },
  skills: { name: 'Skills', page: 'settings' },
  themes: { name: 'Themes', page: 'settings' },
  general: { name: 'General', page: 'settings' },
  storage: { name: 'Storage', page: 'settings' },
} as const satisfies Readonly<Record<string, WindowPlaceEntry>>

export type PlaceWord = keyof typeof WINDOW_PLACES
/** Where a press in the left menu or in search can lead; New conversation has a press of its own. */
export type MenuPlace = Exclude<PlaceWord, 'new'>

export const isWindowPlace = (word: string): word is PlaceWord => Object.hasOwn(WINDOW_PLACES, word)
