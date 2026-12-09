import type { WorkReport } from '../../../shared/task-contracts'

import type { TranscriptItem } from './transcript'

/** Reads file ids from WorkReport.resources, never from the reply's text. */

/**
 * Each id is type-checked: isAWorkReport checks only piece, label and state. Empty strings are
 * dropped.
 */
export function theResourcesAReportNames(
  report: Pick<WorkReport, 'resources'>,
  /** Whether this surface can open a file; false returns no ids. */
  canOpen: boolean,
): readonly string[] {
  const resources: unknown = report.resources
  if (!canOpen || !Array.isArray(resources)) return []
  return resources.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

/** Uses theResourcesAReportNames so this roster and each row's own button agree. */
export function everyResourceAReportNames(
  items: readonly TranscriptItem[],
  canOpen: boolean,
): readonly string[] {
  const found: string[] = []
  for (const item of items) {
    if (item.kind !== 'workReport') continue
    found.push(...theResourcesAReportNames(item.report, canOpen))
  }
  return [...new Set(found)]
}

export const OPEN_THE_DOCUMENT = 'Open the file kept with this reply'

/** Numbered when there are several: an unread file's name is not known yet. */
export function openTheDocumentSaid(index: number, count: number): string {
  return count === 1
    ? OPEN_THE_DOCUMENT
    : `Open file ${String(index + 1)} of ${String(count)} kept with this reply`
}
