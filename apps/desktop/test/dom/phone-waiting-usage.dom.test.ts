import { afterEach, beforeAll, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { answerTheCatalogue } from './answered-catalogue'
import { unmountAll, windowCleanup } from './harness'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import {
  phoneWaitingWithApprovals,
  assertPhoneWaitingApprovals,
} from './phone-waiting-with-approvals'

beforeAll(answerTheCatalogue)
afterEach(() => {
  unmountAll()
  usePersonsQueue().forget()
})
afterEach(windowCleanup())

it.each([680, 844])('keeps usage above real approval cards at 390×%i', async (height) => {
  await page.viewport(390, height)
  const mounted = await phoneWaitingWithApprovals(390, height)
  assertPhoneWaitingApprovals(mounted, 390, height)
  expect(mounted.q('persons-queue-walls').querySelectorAll('.usage-limit')).toHaveLength(1)
})
