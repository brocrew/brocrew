import type { RuntimeEvent } from '@brobot2/runtime'
import { expect, it } from 'vitest'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { recordedOnAServer } from './lib/recorded-on-a-server'

/** What a person is advised about a server conversation is true of the server. */

const REFUSED: RuntimeEvent = {
  type: 'error',
  message: 'Fictional: no credit left.',
  fatal: false,
  billingRefused: true,
}
const CHECK_THE_PLAN =
  'Check its plan and billing, then send this conversation a message to carry on.'

it.each(['claude', 'codex'] as const)(
  '%s on a server: the bill, and no key to save',
  async (provider) => {
    const recorded = await recordedOnAServer(provider, REFUSED)
    const shown = transcriptMessageForDisplay(recorded, provider).event
    const said = shown.type === 'error' ? shown.presentation?.message : undefined
    expect(said).toContain(CHECK_THE_PLAN)
    expect(said).not.toContain('API key')
  },
)

it.each([
  [
    'claude',
    'Claude Code',
    'Choose another model or update Claude Code on the server, then send again.',
  ],
  ['codex', 'BroCrew', 'Choose another model or update BroCrew, then send again.'],
] as const)(
  '%s on a server: a model too new says where the update goes',
  async (provider, outdated, step) => {
    const ending: RuntimeEvent = { type: 'turn', state: 'failed', refusedOver: 'version', outdated }
    const recorded = await recordedOnAServer(provider, ending)
    expect(transcriptMessageForDisplay(recorded, provider).event).toMatchObject({ nextStep: step })
  },
)

it.each(['claude', 'codex'] as const)(
  '%s on this computer: a key is still a way out',
  (provider) => {
    const shown = transcriptMessageForDisplay({ event: REFUSED }, provider).event
    const said = shown.type === 'error' ? shown.presentation?.message : undefined
    expect(said).toContain(CHECK_THE_PLAN)
    expect(said).toContain('Or save an API key')
  },
)
