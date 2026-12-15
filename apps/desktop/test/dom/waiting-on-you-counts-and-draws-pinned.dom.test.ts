import { afterEach, describe, expect, it } from 'vitest'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { aWaitingPageWithEveryCard } from './a-waiting-page-with-every-card'
import { unmountAll } from './harness'

/**
 * What Waiting on you counts and draws for a page with a card of every kind, held as it is: each
 * pill's number, the line beside the title, and the cards each list draws, in order.
 */

afterEach(() => {
  usePersonsQueue().forget()
  unmountAll()
})

const LISTS = ['questions', 'todo', 'approvals', 'work'] as const

describe('Waiting on you with a card of every kind', () => {
  it('counts each list, says how much needs the person, and draws each list’s cards', async () => {
    const m = await aWaitingPageWithEveryCard(1200, 1400, true)
    const count = (list: string): string =>
      m.q(`waiting-pill-count-${list}`).textContent?.trim() ?? ''
    const cards = (list: string): string[] =>
      [...m.q(`waiting-list-${list}`).querySelectorAll<HTMLElement>('.one-card')].map(
        (card) =>
          card.querySelector<HTMLElement>('[data-cy]')?.dataset.cy ?? card.textContent!.trim(),
      )

    expect({
      counts: Object.fromEntries(LISTS.map((list) => [list, count(list)])),
      intro: m.q('waiting-intro').textContent?.trim(),
      cards: Object.fromEntries(LISTS.map((list) => [list, cards(list)])),
    }).toEqual({
      counts: { questions: '2', todo: '1', approvals: '5', work: '5' },
      intro: '13 things need you.',
      cards: {
        questions: ['persons-queue', 'persons-queue'],
        todo: ['waiting-todos'],
        approvals: [
          'waiting-asks',
          'waiting-server-requests',
          'persons-queue',
          'persons-queue',
          'persons-queue',
        ],
        work: [
          'waiting-incidents',
          'waiting-recoveries',
          'persons-queue',
          'persons-queue',
          'persons-queue',
        ],
      },
    })
  })
})
