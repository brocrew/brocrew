import type { DigestRead } from './digest'

export const RECENT_ACTIVITY_LINES = 200

/** The kinds an Activity line is drawn from; the read selects only these. */
export const ACTIVITY_EVENT_TYPES = [
  'work_given',
  'work_replied',
  'work_taken_back',
  'work_closed',
] as const

export interface SkillImportNotice {
  readonly id: string
  readonly at: number
  readonly name: string
  readonly existing: string
  readonly imported: string
}

export function skillImportWords(line: SkillImportNotice): string {
  return `Two different skills were named ${line.name}. Both are kept: ${line.existing} and ${line.imported}.`
}

export interface ActivityLine {
  readonly id: string
  readonly at: number
  readonly what: 'finished' | 'failed' | 'started' | 'stopped'
  readonly register: 'observed' | 'claimed'
  readonly piece: { readonly id: string; readonly label: string; readonly title: string | null }
  readonly agent: string
  readonly conversation: string | null
}

export interface RecentActivityReading {
  readonly skillImports?: readonly SkillImportNotice[]
  readonly window: { readonly from: number; readonly to: number }
  readonly read: DigestRead
  readonly lines: readonly ActivityLine[]
  /** More matching lines exist in the bounded reading than are displayed. */
  readonly capped: boolean
}
