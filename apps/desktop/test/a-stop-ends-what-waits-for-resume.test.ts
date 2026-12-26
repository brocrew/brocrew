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
        ['fictional-piece'],
        () => true,
        () => said.push('ended'),
        () => said.push('started'),
      ),
    ).toBe(true)
    expect(pause.hasCarryOnFor('fictional-piece')).toBe(true)
    expect(pause.hasCarryOnFor('other-piece')).toBe(false)
    for (const press of presses) await pause.act(press, THE_APP_ITSELF)
    expect(pause.hasCarryOnFor('fictional-piece')).toBe(false)
    return said
  }

  it('goes on at Resume when nobody stopped it', async () => {
    expect(await keptAfter('resume')).toEqual(['started'])
  })

  it.each(['stopTurns', 'endProcesses'] as const)(
    'is ended by %s, and Resume starts nothing',
    async (stop) => {
      expect(await keptAfter(stop, 'resume')).toEqual(['ended'])
    },
  )

  it.each(['stopTurns', 'endProcesses'] as const)(
    '%s also ends one whose turn was refused before it and is kept after Resume',
    async (stop) => {
      let at = 1_000
      const pause = aPauseOverAStandIn({ now: () => at })
      await pause.act('pause', THE_APP_ITSELF)
      at = 2_000
      await pause.act(stop, THE_APP_ITSELF)
      await pause.act('resume', THE_APP_ITSELF)
      expect(pause.stoppedAfter(1_500)).toBe(true)
      expect(pause.stoppedAfter(2_001)).toBe(false)
    },
  )

  it('is not ended by a stop that came before its turn was refused', () => {
    expect(aPauseOverAStandIn().stoppedAfter(0)).toBe(false)
  })
})
