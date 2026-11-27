import type { LimitsWriterStamp } from './limits-checks'
import type { WindowWriterStamp } from '../db/window-writer-stamp'

/** True when the routing writer has not moved between two samples taken in order. */
export function sameWindowWriter(
  before: WindowWriterStamp | null,
  after: WindowWriterStamp | null,
): boolean {
  return (
    before !== null &&
    after !== null &&
    before.writer === after.writer &&
    before.watcher === after.watcher &&
    before.revision === after.revision &&
    before.dataVersion === after.dataVersion &&
    before.schemaVersion === after.schemaVersion &&
    Number.isFinite(before.at) &&
    Number.isFinite(after.at) &&
    before.at <= after.at
  )
}

/** The routing writer and the content writer sampled together. */
export type WindowContentStamp = { window: WindowWriterStamp; content: LimitsWriterStamp }

/** True when neither writer changed between two samples taken in order. */
export function sameWindowContent(
  before: WindowContentStamp | null,
  after: WindowContentStamp | null,
): boolean {
  return (
    before !== null &&
    after !== null &&
    sameWindowWriter(before.window, after.window) &&
    before.content.writer === after.content.writer &&
    before.content.totalChanges === after.content.totalChanges &&
    before.content.dataVersion === after.content.dataVersion &&
    Number.isFinite(before.content.at) &&
    Number.isFinite(after.content.at) &&
    before.content.at <= after.content.at
  )
}
