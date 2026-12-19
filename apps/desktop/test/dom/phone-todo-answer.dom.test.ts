import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { aPhoneWhoseMacAlsoAnswers, linked, queue } from './phone-fake-mac'
import { mount, unmountAll } from './harness'

const request = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_sample', askedBy: 'sess_sample' }),
  () => 'Ada',
  undefined,
  { raisedBy: 'this-app', action: { text: 'Check the sample report.', files: [] } },
)

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

it.each([
  { name: 'the asker receives it', ack: { outcome: 'taken' }, says: 'Done. Ada is told.' },
  {
    name: 'the answer is kept for the next start',
    ack: { outcome: 'taken', reason: 'Ada gets it on its next start.' },
    says: 'Ada gets it on its next start.',
  },
  {
    name: 'the Mac refuses it',
    ack: { outcome: 'refused', reason: 'Ada stopped asking.', stillOpen: true },
    says: 'Ada stopped asking.',
  },
])(
  'the phone tells the person what happened to a to-do answer when $name',
  async ({ ack, says }) => {
    localStorage.clear()
    const sent: unknown[] = []
    let listed = true
    let reads = 0
    const mac = aPhoneWhoseMacAlsoAnswers((body) => {
      if (body.kind === 'personsQueue') {
        reads += 1
        const rows = listed ? [request] : []
        return Promise.resolve(
          Response.json({ value: { ...queue, questions: { ...queue.questions, rows } } }),
        )
      }
      if (body.kind === 'answerAction') {
        sent.push(body)
        if (ack.outcome === 'taken') listed = false
        return Promise.resolve(Response.json({ value: ack }))
      }
      return undefined
    })
    const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
    await linked(mac)
    const done = () => host.querySelector<HTMLElement>('[data-cy="waiting-todo-done-req_sample"]')
    await expect.poll(() => done()).not.toBeNull()
    const readsBefore = reads
    done()!.click()

    await expect
      .poll(() => host.querySelector('[data-cy="waiting-todo-said-req_sample"]')?.textContent)
      .toContain(says)
    expect(sent).toEqual([
      {
        kind: 'answerAction',
        sessionId: 'sess_sample',
        request: 'req_sample',
        done: true,
        note: '',
      },
    ])
    // The answer reads the queue again.
    await expect.poll(() => reads).toBeGreaterThan(readsBefore)
  },
)
