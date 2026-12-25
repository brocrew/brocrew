import { afterEach, describe, expect, it } from 'vitest'
import PermissionCard from '../../src/renderer/src/components/PermissionCard.vue'
import {
  applyEvent,
  createTranscript,
  type PermissionItem,
} from '../../src/renderer/src/lib/transcript'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mount, permission, unmountAll } from './harness'

afterEach(unmountAll)

const WHOLE = String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'git status'`

function approved(shellCommand?: string): PermissionItem & { at: number } {
  const state = createTranscript()
  applyEvent(state, {
    ...permission('req_1'),
    action: WHOLE,
    detail: WHOLE,
    ...(shellCommand === undefined ? {} : { shellCommand }),
  })
  applyEvent(state, {
    type: 'user_decision',
    requestId: 'req_1',
    outcome: 'allow',
    by: { who: 'a-person' },
  } as TranscriptEvent)
  const item = state.items.find((one) => one.kind === 'permission')
  if (item?.kind !== 'permission') throw new Error('the fold built no permission card')
  return { ...item, at: 1_000 }
}

describe('the row of an approved command', () => {
  it('🔴 shows the command, not the path of the shell that ran it', () => {
    const card = mount(PermissionCard, { item: approved('git status') }, { width: 560 })
    const what = card.q('permission-what')
    expect(what.textContent).toBe('git status')
    expect(what.scrollWidth).toBeLessThanOrEqual(what.clientWidth)
  })

  it('⚑ opened, it has the whole of what was approved', async () => {
    const card = mount(PermissionCard, { item: approved('git status') }, { width: 560 })
    card.q('permission-answered').click()
    await expect.poll(() => card.all('permission-detail')[0]?.textContent?.trim()).toBe(WHOLE)
  })

  it('🔴 says that more follows the first line, so a second command is never hidden', () => {
    const card = mount(
      PermissionCard,
      { item: approved('git status\nrm -rf build') },
      { width: 560 },
    )
    expect(card.q('permission-what').textContent).toBe('git status …')
  })

  it('says all of it when nothing shorter came with it, as rows from before do', () => {
    const card = mount(PermissionCard, { item: approved() }, { width: 560 })
    expect(card.q('permission-what').textContent).toBe(WHOLE)
  })
})
