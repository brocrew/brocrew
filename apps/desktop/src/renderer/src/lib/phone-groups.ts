import type { ConversationRowView } from './conversation-row'
import { RAIL_GROUP_NAMES, railSectionOf } from './rail-sections'

/** One group of the phone's conversation list, as the rail draws its own. */
export interface PhoneGroup {
  readonly key: 'starred' | 'brobot' | 'needs-you' | 'recent'
  readonly heading: string
  readonly rows: readonly ConversationRowView[]
}

/** A listed conversation with the two facts that place it: who it runs as, and whether it waits on the person. */
export interface PhoneListed {
  readonly view: ConversationRowView
  readonly identity: string
  readonly waiting: boolean
}

/**
 * The rail's four groups for the phone: Starred, BroBot's conversations, Needs you (the other
 * agents' conversations waiting on the person) and Recent (the rest). A group with no rows is left
 * out, as the rail leaves it out; BroBot's stays when something is starred, as in the rail.
 */
export function phoneGroups(
  listed: readonly PhoneListed[],
  starred: readonly ConversationRowView[],
  brobotHeading: string,
): PhoneGroup[] {
  const brobot = listed.filter((row) => railSectionOf(row.identity) === 'brobot')
  const others = listed.filter((row) => railSectionOf(row.identity) !== 'brobot')
  const groups: PhoneGroup[] = [
    { key: 'starred', heading: RAIL_GROUP_NAMES.starred, rows: starred },
    { key: 'brobot', heading: brobotHeading, rows: brobot.map((row) => row.view) },
    {
      key: 'needs-you',
      heading: RAIL_GROUP_NAMES['needs-you'],
      rows: others.filter((row) => row.waiting).map((row) => row.view),
    },
    {
      key: 'recent',
      heading: RAIL_GROUP_NAMES.recent,
      rows: others.filter((row) => !row.waiting).map((row) => row.view),
    },
  ]
  return groups.filter(
    (group) => group.rows.length > 0 || (group.key === 'brobot' && starred.length > 0),
  )
}
