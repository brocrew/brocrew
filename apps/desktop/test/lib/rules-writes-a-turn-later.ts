import type { AgentRulesBook } from '../../src/main/database/agents'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'

const later = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * Card 327: the host's rules commands, made to start each write a turn later, as they will once
 * the writer runs on its own worker. A caller that does not await a command then answers before
 * its write, so a test that reads the store when a door answers catches it.
 */
export function rulesWritesATurnLater(host: RuntimeHost): RuntimeHost {
  const at = host as unknown as { rulesBook: AgentRulesBook }
  const rules = at.rulesBook
  at.rulesBook = {
    writeRulesEndingAsks: async (...said) => (await later(), rules.writeRulesEndingAsks(...said)),
    undoRulesEndingAsks: async (...said) => (await later(), rules.undoRulesEndingAsks(...said)),
    endAsks: async (...said) => (await later(), rules.endAsks(...said)),
    markInstructionsSeen: async (...said) => (await later(), rules.markInstructionsSeen(...said)),
  }
  return host
}
