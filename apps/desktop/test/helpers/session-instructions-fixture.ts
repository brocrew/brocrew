import type { SessionInstructions } from '../../src/shared/instruction-contracts'

/** A launch told nothing: each call reads the same empty instructions, with no hint and no memory report. */
export function launchToldNothing() {
  const instructions: SessionInstructions = {
    injected: [],
    agentMemory: [],
    provider: [],
    refused: [],
    note: '',
    recallsReported: false,
    writesReported: true,
    composed: null,
  }
  return () => ({ instructions, systemHint: undefined, memoryLoaded: null })
}
