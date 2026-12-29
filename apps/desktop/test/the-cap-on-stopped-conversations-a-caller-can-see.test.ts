import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CONVERSATIONS_LISTED, agentCallerId, agentToolsFor } from '../src/main/runtime/agent-tools'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { answerOn, callOn } from './helpers/call-tool'
import type { TranscriptEvent } from '../src/shared/conversation-events'

describe('the conversations a caller can list', () => {
  let world: AServiceWorld

  beforeEach(() => {
    world = aServiceWorld()
    world.clock = Date.UTC(2030, 0, 1)
  })

  afterEach(async () => world.cleanUp())

  /** Opens and closes CONVERSATIONS_LISTED distinct identities, one after the other. */
  async function openAndStopWorkers(host: ReturnType<AServiceWorld['aHost']>) {
    const stopped: string[] = []
    for (let i = 0; i < CONVERSATIONS_LISTED; i++) {
      const profile = `worker${String(i)}`
      world.anAgent(profile, 'normal')
      const worker = await world.aPersonOpens(host, profile)
      await host.close(worker, world.window)
      stopped.push(worker)
    }
    return stopped
  }

  it('list_agents (and agentsVisibleTo) lists at most CONVERSATIONS_LISTED conversations, running and stopped alike, newest activity first, with a continuation for the oldest', async () => {
    // ⚑ The caller, running — and, opened first, the OLDEST activity of all.
    const host = world.aHost()
    const brobot = await world.aPersonOpens(host, DEFAULT_PROFILE_ID)
    // A read from a synthetic caller cannot move a listed row during pagination.
    const tools = agentToolsFor(host, 'unrecorded-test-caller')

    // ⚑ Open-and-immediately-close CONVERSATIONS_LISTED distinct identities, in strict sequence, so
    // each Close lands on a strictly increasing `updated_at` via the shared tick clock — the SAME
    // clock the host and the store share (`now: tick`), so the order these conversations were
    // closed IN is the order the list reads them back OUT in.
    const stopped = await openAndStopWorkers(host)
    expect(stopped).toHaveLength(CONVERSATIONS_LISTED)
    // ⚑ And one more, left RUNNING — the NEWEST activity. 52 reachable: two running, fifty stopped.
    world.anAgent('the-newest', 'normal')
    const newest = await world.aPersonOpens(host, 'the-newest')
    expect(host.sessionIds).toEqual(expect.arrayContaining([brobot, newest]))
    expect(host.sessionIds).not.toContain(stopped[0])

    const { agents, notListed, next } = (await callOn(tools, 'list_agents')) as {
      agents: { agent: string }[]
      notListed: number
      next: string
    }
    const ids = agents.map(({ agent }) => agent)
    // ⚑ Exactly the cap — never one more — and the answer counts the two it left out.
    expect(ids).toHaveLength(CONVERSATIONS_LISTED)
    expect(notListed).toBe(2)
    expect(ids).toEqual([newest, ...stopped.slice(1).reverse()])
    const second = await callOn(tools, 'list_agents', { cursor: next })
    expect(second).toMatchObject({
      agents: [{ agent: stopped[0] }, { agent: brobot }],
      count: 2,
      notListed: 0,
    })
    expect(second.next).toBeUndefined()
    const filtered = await callOn(tools, 'list_agents', {
      profile: 'worker0',
      from: '2030-01-01',
      to: '2030-01-01',
    })
    expect(filtered).toMatchObject({ agents: [{ agent: stopped[0] }], count: 1 })
    const different = await callOn(tools, 'list_agents', { profile: 'worker0', cursor: next })
    expect(different.outcome).toBe('refused')
    const archived = await callOn(tools, 'list_agents', { archived: true, cursor: next })
    expect(archived.outcome).toBe('refused')
    const malformed = await callOn(tools, 'list_agents', { from: '2030-02-30' })
    expect(malformed.outcome).toBe('refused')
    const afterDate = await callOn(tools, 'list_agents', { from: '2030-01-02' })
    expect(afterDate).toMatchObject({ agents: [], count: 0 })

    // ⚑ The reader `list_agents` IS, asked directly, agrees with the tool's own answer — order and
    // count alike.
    const visible = await host.agentsVisibleTo({ ownerId: agentCallerId(brobot) }, brobot)
    expect(visible.agents.map((card) => card.agent)).toEqual(ids)
    expect(visible.notListed).toBe(2)
  })

  it('lists as few as asked for, page after page, each once', async () => {
    const host = world.aHost()
    const tools = agentToolsFor(host, 'unrecorded-test-caller')
    const stopped = await openAndStopWorkers(host)
    const listed: string[] = []
    let cursor: string | undefined
    do {
      const page = (await callOn(tools, 'list_agents', {
        limit: 15,
        ...(cursor === undefined ? {} : { cursor }),
      })) as { agents: { agent: string }[]; notListed: number; next?: string }
      expect(page.agents.length).toBeLessThanOrEqual(15)
      listed.push(...page.agents.map(({ agent }) => agent))
      expect(page.notListed).toBe(stopped.length - listed.length)
      cursor = page.next
    } while (cursor !== undefined)
    expect(listed).toEqual([...stopped].reverse())
    const tooMany = await callOn(tools, 'list_agents', { limit: CONVERSATIONS_LISTED + 1 })
    expect(tooMany.outcome).toBe('refused')
  })

  it('takes the name an agent goes by for its profile, and asks which when two share it', async () => {
    const host = world.aHost()
    const named = (slug: string, displayName: string) => {
      world.anAgent(slug, 'normal')
      world.store.setAgentDisplayName(slug, displayName)
    }
    named('hall-surveyor', 'Zoé')
    named('chair-counter', 'Ada')
    const surveying = await world.aPersonOpens(host, 'hall-surveyor')
    await world.aPersonOpens(host, 'chair-counter')
    const tools = agentToolsFor(host, 'unrecorded-test-caller')
    for (const profile of ['Zoé', 'zoe', 'hall-surveyor']) {
      expect(await callOn(tools, 'list_agents', { profile })).toMatchObject({
        agents: [{ agent: surveying }],
        count: 1,
      })
    }
    expect(await callOn(tools, 'list_agents', { profile: 'Zo' })).toMatchObject({ count: 0 })
    named('light-reader', 'Ada')
    const shared = await answerOn(tools, 'list_agents', { profile: 'Ada' })
    expect(shared.structured).toMatchObject({ outcome: 'refused' })
    expect(shared.text).toContain('chair-counter, light-reader')
  })

  it('a conversation that becomes active between pages is still listed on one of them', async () => {
    const host = world.aHost()
    const brobot = await world.aPersonOpens(host, DEFAULT_PROFILE_ID)
    const tools = agentToolsFor(host, 'unrecorded-test-caller')
    const stopped = await openAndStopWorkers(host)
    world.anAgent('the-newest', 'normal')
    await world.aPersonOpens(host, 'the-newest')

    const first = (await callOn(tools, 'list_agents')) as {
      agents: { agent: string }[]
      notListed: number
      next: string
    }
    expect(first.notListed).toBe(2)
    expect(first.agents.map(({ agent }) => agent)).not.toContain(stopped[0])

    // The oldest one, not yet listed, does something before the caller reads page two.
    world.store.append(
      stopped[0]!,
      world.store.nextOrdinal(stopped[0]!),
      { type: 'assistant_message', text: 'back at work' } as TranscriptEvent,
      Date.UTC(2030, 0, 2),
    )

    const second = (await callOn(tools, 'list_agents', { cursor: first.next })) as {
      agents: { agent: string }[]
      next?: string
    }
    const listed = [...first.agents, ...second.agents].map(({ agent }) => agent)
    expect(listed).toContain(brobot)
    // The two pages together promised every matching conversation; this one was never shown.
    expect(listed).toContain(stopped[0])
  })

  it('lists again, marked newly active, a conversation shown on an earlier page that became active since', async () => {
    const host = world.aHost()
    await world.aPersonOpens(host, DEFAULT_PROFILE_ID)
    const tools = agentToolsFor(host, 'unrecorded-test-caller')
    for (let i = 0; i < CONVERSATIONS_LISTED; i++) {
      world.anAgent(`worker${String(i)}`, 'normal')
      await host.close(await world.aPersonOpens(host, `worker${String(i)}`), world.window)
    }
    type Page = {
      agents: { agent: string; newlyActive?: true }[]
      next?: string
      notListed: number | null
    }
    const first = (await callOn(tools, 'list_agents')) as Page
    expect(first.agents.some((one) => one.newlyActive)).toBe(false)
    const shown = first.agents[0]!.agent
    world.store.append(
      shown,
      world.store.nextOrdinal(shown),
      { type: 'assistant_message', text: 'again' } as TranscriptEvent,
      Date.UTC(2030, 0, 2),
    )
    const second = (await callOn(tools, 'list_agents', { cursor: first.next })) as Page
    expect(second.agents.filter((one) => one.newlyActive)).toEqual([
      expect.objectContaining({ agent: shown, newlyActive: true }),
    ])
    expect(second.agents).toHaveLength(2)
  })

  describe('a listing paged while many conversations become active', () => {
    type Page = {
      agents: { agent: string; newlyActive?: true }[]
      next?: string
      notListed: number | null
    }
    async function aLongListing() {
      const host = world.aHost()
      const ids = [await world.aPersonOpens(host, DEFAULT_PROFILE_ID)]
      for (let i = 0; i < 2 * CONVERSATIONS_LISTED + 9; i++) {
        world.anAgent(`worker${String(i)}`, 'normal')
        const worker = await world.aPersonOpens(host, `worker${String(i)}`)
        await host.close(worker, world.window)
        ids.push(worker)
      }
      const tools = agentToolsFor(host, 'unrecorded-test-caller')
      return { tools, ids, first: (await callOn(tools, 'list_agents')) as Page }
    }

    async function everyPageAfterActivity(clockPassesIt: boolean) {
      const { tools, ids, first } = await aLongListing()
      const notShown = ids.filter((id) => !first.agents.some(({ agent }) => agent === id))
      expect(notShown.length).toBeGreaterThan(CONVERSATIONS_LISTED)
      notShown.forEach((id, at) =>
        world.store.append(
          id,
          world.store.nextOrdinal(id),
          { type: 'assistant_message', text: 'again' } as TranscriptEvent,
          Date.UTC(2030, 0, 2) + at * 1000,
        ),
      )
      if (clockPassesIt) world.clock = Date.UTC(2030, 0, 3)
      const pages = [first]
      while (pages.at(-1)!.next !== undefined && pages.length < 10) {
        pages.push((await callOn(tools, 'list_agents', { cursor: pages.at(-1)!.next })) as Page)
      }
      return { ids, pages }
    }

    it.each([
      ['the clock has passed the activity', true],
      ['the clock is still behind the activity', false],
    ])(
      'lists every one of them, a page at a time, when %s',
      async (_said, clockPassesIt) => {
        const { ids, pages } = await everyPageAfterActivity(clockPassesIt)
        expect(pages.at(-1)!.next).toBeUndefined()
        for (const page of pages) {
          expect(page.agents.length).toBeLessThanOrEqual(CONVERSATIONS_LISTED)
        }
        // A page with more to come never says that nothing more is left.
        for (const page of pages) if (page.next !== undefined) expect(page.notListed).not.toBe(0)
        const listed = new Set(pages.flatMap((page) => page.agents.map(({ agent }) => agent)))
        expect([...listed].sort()).toEqual([...ids].sort())
      },
      60_000,
    )

    it('continues from a cursor made before listings were marked, once, then marks again', async () => {
      const { tools, ids, first } = await aLongListing()
      const old = JSON.parse(Buffer.from(first.next!, 'base64url').toString()) as {
        after: Record<string, unknown>
      }
      delete old.after.since
      const second = (await callOn(tools, 'list_agents', {
        cursor: Buffer.from(JSON.stringify(old)).toString('base64url'),
      })) as Page
      expect(second.agents).toHaveLength(CONVERSATIONS_LISTED)
      expect(second.agents.some((one) => one.newlyActive)).toBe(false)
      const third = (await callOn(tools, 'list_agents', { cursor: second.next })) as Page
      expect(third.agents.length).toBeGreaterThan(0)
      expect(ids).toEqual(expect.arrayContaining(third.agents.map(({ agent }) => agent)))
    }, 60_000)
  })
})
