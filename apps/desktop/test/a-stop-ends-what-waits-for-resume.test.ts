import { describe, expect, it } from 'vitest'
import { aPauseOverAStandIn } from './lib/a-pause-over-a-stand-in'
import { THE_APP_ITSELF } from './helpers/test-host'

/** What would go on by itself after a sign-in change is kept while everything is paused. */
describe('a carry-on kept for Resume', () => {
  const keptAfter = async (
    ...presses: Parameters<ReturnType<typeof aPauseOverAStandIn>['act']>[0][]
  ) => {
    const pause = aPauseOverAStandIn()
    const said: string[] = []
    await pause.act('pause', THE_APP_ITSELF)
    expect(
      pause.keepsForResume(
        'one',
        () => said.push('ended'),
        () => said.push('started'),
      ),
    ).toBe(true)
    for (const press of presses) await pause.act(press, THE_APP_ITSELF)
    return said
  }

  it('goes on at Resume when nobody stopped it', async () => {
    expect(await keptAfter('resume')).toEqual(['started'])
  })

  it('is let go of by a stop, and the others go on at Resume', async () => {
    const pause = aPauseOverAStandIn()
    const said: string[] = []
    await pause.act('pause', THE_APP_ITSELF)
    for (const one of ['one', 'another']) {
      pause.keepsForResume(
        one,
        () => said.push(`${one} ended`),
        () => said.push(`${one} started`),
      )
    }
    pause.letsGoOfItsTurn('one')
    pause.letsGoOfItsTurn('one')
    expect([...pause.keepATurn()]).toEqual(['another'])
    await pause.act('resume', THE_APP_ITSELF)
    expect(said).toEqual(['one ended', 'another started'])
  })
})
