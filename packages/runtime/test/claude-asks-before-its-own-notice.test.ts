import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it, vi } from 'vitest'
import { normalizeMessage } from '../src/claude/normalize'
import { KEPT_BY_THE_APP, ownNoticeHooks } from '../src/claude/own-notices'

const NOTICE = `<task-notification>
<task-id>b1</task-id>
<status>completed</status>
<summary>Background command "Water the beds" completed (exit code 0)</summary>
</task-notification>`

/** What the hook answers Claude for a prompt. */
async function answered(
  keeps: (notice: string) => Promise<boolean>,
  prompt: string,
  within?: number,
) {
  const hook = ownNoticeHooks(keeps, within)[0]!.hooks[0]!
  return hook(
    {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'fictional',
      transcript_path: '/fictional',
      cwd: '/fictional',
      prompt,
    },
    undefined,
    { signal: new AbortController().signal },
  )
}

describe('Claude’s own notice that background work ended', () => {
  it('starts no turn once the app keeps it, and goes on when it does not', async () => {
    const keeps = vi.fn(async () => true)
    expect(await answered(keeps, NOTICE)).toMatchObject({ decision: 'block' })
    expect(keeps).toHaveBeenCalledWith(NOTICE)
    expect(await answered(async () => false, NOTICE)).toEqual({ continue: true })
  })

  it.each([
    ['a message', 'Water the beds'],
    ['a message that quotes a notice', `What is this?\n\n${NOTICE}`],
    ['a kept notice sent later', `A background task has ended.\n\n${NOTICE}`],
    ['a notice with words after it', `${NOTICE}\n\nWhat is this?`],
  ])('is not asked about for %s', async (_what, prompt) => {
    const keeps = vi.fn(async () => true)
    expect(await answered(keeps, prompt)).toEqual({ continue: true })
    expect(keeps).not.toHaveBeenCalled()
  })

  it('gives Claude no reason to drop a person’s message while the app stands still', () => {
    expect(ownNoticeHooks(async () => true)[0]!.timeout).toBeGreaterThanOrEqual(3_600)
  })

  it('goes on when the app fails or does not answer in time', async () => {
    const goesOn = { continue: true }
    expect(await answered(() => Promise.reject(new Error('gone')), NOTICE)).toEqual(goesOn)
    expect(
      await answered(() => {
        throw new Error('gone')
      }, NOTICE),
    ).toEqual(goesOn)
    expect(await answered(() => new Promise(() => {}), NOTICE, 5)).toEqual(goesOn)
  })

  it('leaves no line in the conversation once the app has kept it', () => {
    const blocked = {
      type: 'system',
      subtype: 'informational',
      content: `UserPromptSubmit operation blocked by hook:\n${KEPT_BY_THE_APP}`,
      level: 'warning',
      session_id: 's',
    }
    expect(normalizeMessage(blocked as unknown as SDKMessage)).toEqual([])
  })
})
