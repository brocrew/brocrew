import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import type { aWakeUpWorld } from './wake-up-world'

/** What a test of agents' schedules does over a wake-up world: read the rows, run a check, call a tool. */
export function schedulingOver(world: ReturnType<typeof aWakeUpWorld>) {
  return {
    read: () => world.host.readScheduledWork(),
    check: () =>
      (
        world.host as unknown as { workReconciler: { checkScheduledWork(): void } }
      ).workReconciler.checkScheduledWork(),
    call: (conversation: string, name: string, args: Record<string, unknown>) =>
      agentToolsFor(world.host, conversation)
        .tools.find((one) => one.name === name)!
        .call(args),
  }
}
