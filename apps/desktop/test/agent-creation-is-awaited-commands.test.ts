import { describe, expect, it } from 'vitest'
import type { AgentCreationBook } from '../src/main/database/agents'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * Card 327 W5c: a new agent's name, and the first rules its creator gave it, are written by the time
 * the creation door answers, and before the roster is told. Every expectation reads the store the
 * moment the caller answers. The second run makes each command start a turn later, as it will once
 * the writer runs on its own worker, so a caller that does not await one answers before its write.
 */
const scratch = hostsOverAScratchDatabase('fictional-agent-creation-')
const later = () => new Promise<void>((resolve) => setImmediate(resolve))

function aTurnLater(book: AgentCreationBook): AgentCreationBook {
  return {
    createAgentIdentity: async (...said) => (await later(), book.createAgentIdentity(...said)),
    writeItsFirstRules: async (...said) => (await later(), book.writeItsFirstRules(...said)),
    keepItsFirstProvider: async (...said) => (await later(), book.keepItsFirstProvider(...said)),
  }
}

const slugs = () => scratch.store.agentIdentities().map((one) => one.slug)
const rulesOf = (profile: string) =>
  scratch.store.ownInstructionsOf(profile).versions.map((one) => one.text)

function theCases(made: (host: RuntimeHost) => RuntimeHost): void {
  /** A host whose roster announcements note which identities the store held at that moment. */
  function aHost(): { host: RuntimeHost; heldWhenTold: string[][] } {
    const heldWhenTold: string[][] = []
    const host = made(
      scratch.host({
        announce: ({ what }) => {
          if (what === 'agents') heldWhenTold.push(slugs())
        },
      }),
    )
    return { host, heldWhenTold }
  }

  it('a person’s new agent, before the roster is told', async () => {
    const { host, heldWhenTold } = aHost()
    const window = new RecordingSink('webContents:1')
    const created = await host.createAgent(
      { slug: 'fictional-cartographer', displayName: null, provider: null },
      window,
    )
    expect(created.slug).toBe('fictional-cartographer')
    expect(slugs()).toContain('fictional-cartographer')
    expect(heldWhenTold.at(-1)).toContain('fictional-cartographer')
  })

  it('an agent’s new agent with the rules its creator gave it', async () => {
    const { host, heldWhenTold } = aHost()
    const window = new RecordingSink('webContents:1')
    const { sessionId: me } = await host.createSession({ provider: 'claude' }, window)
    const outcome = await host.createAgentFor(
      me,
      { slug: 'fictional-surveyor', displayName: null, provider: null },
      { ownerId: `agent:${me}` },
      'Measure twice.',
      null,
    )
    expect(outcome.ok).toBe(true)
    expect(slugs()).toContain('fictional-surveyor')
    expect(rulesOf('fictional-surveyor')).toEqual(['Measure twice.'])
    expect(heldWhenTold.at(-1)).toContain('fictional-surveyor')
  })

  it('a name already taken is refused and writes nothing', async () => {
    const { host } = aHost()
    const window = new RecordingSink('webContents:1')
    await host.createAgent({ slug: 'fictional-twin', displayName: null, provider: null }, window)
    const before = slugs().length
    await expect(
      host.createAgent({ slug: 'fictional-twin', displayName: null, provider: null }, window),
    ).rejects.toThrow(/already an agent called fictional-twin/)
    expect(slugs()).toHaveLength(before)
  })
}

describe('a new agent is written when its creation door answers', () => {
  theCases((host) => host)
})

describe('…when each creation write starts a turn later', () => {
  theCases((host) => {
    const at = host as unknown as { creationBook: AgentCreationBook }
    at.creationBook = aTurnLater(at.creationBook)
    return host
  })
})
