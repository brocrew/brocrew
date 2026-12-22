import type { LimitsWriterStamp } from './limits-checks'
import type { WindowWriterStamp } from './window-writer-stamp'

/** True when the routing writer has not moved between two samples taken in order. */
export function sameWindowWriter(
  before: WindowWriterStamp | null,
  after: WindowWriterStamp | null,
): boolean {
  return (
    before !== null &&
    after !== null &&
    before.writer === after.writer &&
    before.revision === after.revision &&
    before.dataVersion === after.dataVersion &&
    before.schemaVersion === after.schemaVersion &&
    Number.isFinite(before.at) &&
    Number.isFinite(after.at) &&
    before.at <= after.at
  )
}

/** Whether nothing the person's queue reads was written between two samples taken in order. */
export function sameForTheQueue(
  before: WindowWriterStamp,
  after: WindowWriterStamp | null,
): boolean {
  return (
    before.queueRevision !== undefined &&
    after?.queueRevision === before.queueRevision &&
    sameWindowWriter({ ...before, revision: after.revision }, after)
  )
}

/** The routing writer and the content writer sampled together. */
export type WindowContentStamp = { window: WindowWriterStamp; content: LimitsWriterStamp }

/** Both writers sampled in that order; null when either could not be sampled. */
export function sampleWindowContent(
  window: () => WindowWriterStamp | null,
  content: () => LimitsWriterStamp | null,
): WindowContentStamp | null {
  try {
    const routing = window()
    const written = content()
    return routing === null || written === null ? null : { window: routing, content: written }
  } catch {
    return null
  }
}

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
