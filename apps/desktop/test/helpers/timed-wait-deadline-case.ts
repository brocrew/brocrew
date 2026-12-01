import { expect, it } from 'vitest'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { settle } from './persisted-wait-revision-cases'

interface TimedWaitDeadlineContext {
  host(): RuntimeHost
  create(): Promise<{ owner: string; work: { label: string } }>
  freezeClock(): void
  now(): number
  advanceTo(at: number): void
  notices(owner: string): readonly unknown[]
  cycle(): Promise<void>
}

export function registerTimedWaitDeadlineCase({
  host,
  create,
  freezeClock,
  now,
  advanceTo,
  notices,
  cycle,
}: TimedWaitDeadlineContext): void {
  it('wakes a holder at its backstop before the next periodic reconciliation', async () => {
    const { owner, work } = await create()
    await settle()
    freezeClock()
    const at = now() + 250
    const tool = agentToolsFor(host(), owner).tools.find((one) => one.name === 'update_work')!
    const result = await tool.call({
      piece: work.label,
      status: 'Wait until the fictional deadline',
      on: { time: new Date(at).toISOString() },
    })
    expect(result.structured).toMatchObject({ outcome: 'ok' })
    expect(notices(owner)).toHaveLength(0)

    advanceTo(at)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(notices(owner)).toHaveLength(1)

    await cycle()
    expect(notices(owner)).toHaveLength(1)
  })
}
