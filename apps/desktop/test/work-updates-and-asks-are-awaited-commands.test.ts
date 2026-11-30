import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { AgentCreationBook } from '../src/main/database/agents'
import type { KeptResources } from '../src/main/database/kept-resources'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'

/**
 * The files a piece is handed, or keeps, are written by the time `update_work`
 * answers, and a person's question from a conversation with no root of its own writes that root
 * before `ask_question` or `request_action` answers. Every expectation reads the store the moment
 * the caller answers. The second run makes each kept-resources command start a turn later, as it
 * will once the writer runs on its own worker, so a caller that does not await one answers before
 * its write.
 */
const later = () => new Promise<void>((resolve) => setImmediate(resolve))

function theCases(made: (host: RuntimeHost) => RuntimeHost): void {
  let world: AServiceWorld
  let host: RuntimeHost
  beforeEach(() => {
    world = aServiceWorld()
    world.anAgent('caller', 'normal')
    world.anAgent('worker', 'normal')
    host = made(world.aHost())
  })
  afterEach(() => world.cleanUp())

  const call = (id: string, name: string, args: Record<string, unknown>) =>
    agentToolsFor(host, id)
      .tools.find((tool) => tool.name === name)!
      .call(args)
  const aFile = (name: string, content: string): string => {
    const path = join(world.folder, name)
    writeFileSync(path, content)
    return path
  }
  const keptOn = (piece: string) =>
    world.store.resourcesOf(piece).map((one) => [one.name, one.role])

  const aGive = async () => {
    const caller = await world.aPersonOpens(host, 'caller')
    const given = await world.gives(host, caller, 'worker')
    if (!given.ok) throw new Error('the fictional give failed')
    return { caller, given }
  }

  it('a file its giver hands over is kept as an input when update_work answers', async () => {
    const { caller, given } = await aGive()
    const handed = await call(caller, 'update_work', {
      piece: given.label,
      resources: [aFile('fictional-plan.md', 'Plan the fictional room.')],
    })
    expect(handed.structured).toMatchObject({ outcome: 'ok' })
    expect(keptOn(given.piece)).toContainEqual(['fictional-plan.md', 'input'])
  })

  it('a file its holder keeps is kept as made when update_work answers', async () => {
    const { given } = await aGive()
    const kept = await call(given.owner, 'update_work', {
      piece: given.label,
      resources: [aFile('fictional-notes.md', 'The room is held.')],
    })
    expect(kept.structured).toMatchObject({ outcome: 'ok' })
    expect(keptOn(given.piece)).toContainEqual(['fictional-notes.md', 'made'])
  })

  it('a long brief given anew keeps its whole text as a file when update_work answers', async () => {
    const { caller, given } = await aGive()
    const long = 'Book the larger fictional room. '.repeat(400)
    const rebriefed = await call(caller, 'update_work', { piece: given.label, brief: long })
    expect(rebriefed.structured).toMatchObject({ outcome: 'ok' })
    expect(world.store.resourcesOf(given.piece).some((one) => one.role === 'input')).toBe(true)
  })

  it('a give’s new conversation keeps its agent’s first provider when none was saved', async () => {
    world.store.createAgentIdentity(
      { slug: 'fictional-newcomer', displayName: null, provider: null },
      null,
    )
    expect(world.store.providerOf('fictional-newcomer')).toBeNull()
    const caller = await world.aPersonOpens(host, 'caller')
    const given = await world.gives(host, caller, 'fictional-newcomer')
    if (!given.ok) throw new Error('the fictional give failed')
    expect(world.store.providerOf('fictional-newcomer')).toBe('claude')
  })

  it('a person’s question from a conversation with no root writes its root first', async () => {
    const { given } = await aGive()
    expect(world.store.rootOf(given.owner)).toBeNull()
    const asked = await call(given.owner, 'ask_question', {
      who_answers: 'a-person',
      question: 'Which fictional room should I book?',
    })
    expect(asked.structured).toMatchObject({ outcome: 'ok' })
    expect(world.store.rootOf(given.owner)).not.toBeNull()
  })

  it('a person’s action from a conversation with no root writes its root first', async () => {
    const { given } = await aGive()
    expect(world.store.rootOf(given.owner)).toBeNull()
    const requested = await call(given.owner, 'request_action', {
      action: 'Sign the fictional booking form.',
    })
    expect(requested.structured).toMatchObject({ outcome: 'ok' })
    expect(world.store.rootOf(given.owner)).not.toBeNull()
  })
}

describe('work updates and asks are written by the time their doors answer', () => {
  theCases((host) => host)
})

describe('…when each kept-resources and first-provider write starts a turn later', () => {
  theCases((host) => {
    const at = host as unknown as { keptResources: KeptResources; creationBook: AgentCreationBook }
    const real = at.keptResources
    at.keptResources = {
      keepResources: async (...said) => (await later(), real.keepResources(...said)),
    }
    const book = at.creationBook
    at.creationBook = {
      ...book,
      keepItsFirstProvider: async (...said) => (await later(), book.keepItsFirstProvider(...said)),
    }
    return host
  })
})
