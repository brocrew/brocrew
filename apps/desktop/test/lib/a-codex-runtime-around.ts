import type { AgentRuntime, SessionHandle, StartOptions } from '@brobot2/runtime'
import type { FakeRuntime } from '@brobot2/runtime/testing'

/** A Codex runtime that is the fake, except that its starts go through `start`. */
export function codexAround(
  fake: FakeRuntime,
  start: (options: StartOptions) => Promise<SessionHandle> = (options) => fake.start(options),
): AgentRuntime {
  return {
    provider: 'codex',
    start,
    resume: fake.resume.bind(fake),
    listModels: fake.listModels.bind(fake),
  }
}
