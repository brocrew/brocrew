import type { Component } from 'vue'
import type { WorkReport } from '../../src/shared/task-contracts'
import WorkReportEntry from '../../src/renderer/src/components/WorkReportEntry.vue'
import { mount, openWorkReports, unmountAll } from './harness'

/** An answered report on piece W1.5, done, with `over` on top. */
export const answeredReport = (over: Partial<WorkReport> = {}): WorkReport => ({
  piece: 'work_1',
  label: 'W1.5',
  owner: 'sess_child',
  state: 'answered',
  outcome: 'done',
  ...over,
})

/**
 * `component` mounted alone with every work report in it opened, as markup without template
 * comments, which quote words the negatives name.
 */
export async function openedMarkup(
  component: Component,
  props: Record<string, unknown>,
): Promise<string> {
  unmountAll()
  const m = mount(component, props)
  await openWorkReports(m)
  return m.host.innerHTML.replace(/<!--[\s\S]*?-->/g, '')
}

/**
 * One report row saying `text`, opened. ⚑ **658 · the recipient is required** — `ownAgent` since
 * 667, which every `TranscriptView` mount passes. ⛔ A prop the caller leaves out of `props` is
 * OMITTED rather than passed as `undefined`, which is the difference these tests measure.
 */
export const openedReportRow = (
  text: string,
  report: WorkReport,
  props: Record<string, unknown> = {},
): Promise<string> =>
  openedMarkup(WorkReportEntry, {
    item: { kind: 'workReport', id: 'work-1', text, report, at: 1_700_000_000_000 },
    ownAgent: 'BroBot',
    ...props,
  })
