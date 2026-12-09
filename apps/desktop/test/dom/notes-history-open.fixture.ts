import { expect, vi } from 'vitest'
import { nextTick } from 'vue'
import type { Mounted } from './harness'

/** Open the notes history and press the change a version made open. */
export async function openChange(view: Mounted, version: number): Promise<void> {
  view.q('own-notes-history').click()
  await vi.waitFor(() =>
    expect(view.host.querySelector(`[data-cy="own-notes-version-${version}"]`)).not.toBeNull(),
  )
  view
    .q(`own-notes-version-${version}`)
    .querySelector<HTMLElement>('[data-cy="entry-open"]')!
    .click()
  await nextTick()
}
