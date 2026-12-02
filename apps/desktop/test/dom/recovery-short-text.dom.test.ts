import { expect, it, vi } from 'vitest'
import RecoveryApp from '../../src/renderer/src/components/RecoveryApp.vue'
import { mount } from './harness'
import { fakeRecoveryBridge, NEWER_WITH_A_COPY } from './recovery-fake'

it('keeps startup diagnostics behind Details and copies the unchanged reason', async () => {
  const detail = 'Could not open /fictional/workspace/data.sqlite: test read failure'
  const bridge = fakeRecoveryBridge({
    verdict: { kind: 'failed', reason: 'database-unreadable', canRetry: false, detail },
  })
  const m = mount(RecoveryApp, { bridge })
  await expect.poll(() => m.all('recovery-dialog').length).toBe(1)
  expect(m.q('recovery-heading').textContent?.trim()).toBe("Can't read this workspace's data.")
  expect(m.host.innerText).not.toContain('/fictional/')
  expect(m.host.innerText).not.toContain('quote the line')
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  m.q('error-details-toggle').click()
  await expect.poll(() => m.host.innerText).toContain(detail)
  m.q('error-details-copy').click()
  await expect.poll(() => copy.mock.calls).toEqual([[detail]])
  copy.mockRestore()
  expect(bridge.calls).toEqual([{ call: 'verdict' }])
})

it('offers the existing restore action with its explanation hidden until asked', async () => {
  const bridge = fakeRecoveryBridge({ verdict: NEWER_WITH_A_COPY })
  const m = mount(RecoveryApp, { bridge })
  await expect.poll(() => m.all('recovery-restore').length).toBe(1)
  expect(m.q('recovery-heading').textContent?.trim()).toBe('This workspace needs a newer BroCrew.')
  expect(m.q('recovery-restore').textContent).toContain('Read the copy from')
  expect(m.host.innerText).not.toContain('Project files and provider sign-ins')
  m.q('error-details-toggle').click()
  await expect
    .poll(() => m.host.innerText)
    .toContain('Project files and provider sign-ins are not changed.')
  expect(bridge.calls).toEqual([{ call: 'verdict' }])
})

it('shows the typed disk-space instruction while keeping raw diagnostics closed', async () => {
  const summary = 'Not enough disk space (2.0 GB needed). Free some space, then try again.'
  const detail = 'Could not copy /fictional/workspace/data.sqlite: 2 GB needed, 1 GB free'
  const bridge = fakeRecoveryBridge({
    verdict: { kind: 'failed', reason: 'checkpoint-failed', canRetry: true, summary, detail },
  })
  const m = mount(RecoveryApp, { bridge })
  await expect.poll(() => m.q('recovery-heading').textContent?.trim()).toBe(summary)
  expect(m.host.innerText).not.toContain('/fictional/')
  expect(m.q('recovery-retry').textContent).toBe('Try again')
  m.q('error-details-toggle').click()
  await expect.poll(() => m.host.innerText).toContain(detail)
  expect(bridge.calls).toEqual([{ call: 'verdict' }])
})
