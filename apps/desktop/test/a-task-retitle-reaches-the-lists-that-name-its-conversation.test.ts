import { describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'

/**
 * A conversation nobody named is called by its work's title, so a retitle can rename it. An open
 * All conversations page reads its list again on a `conversations` notice, and a retitle sends
 * one. Fictional agents and fake providers.
 */
describe.each(['claude', 'codex'] as const)('a %s agent retitles work', (provider: Provider) => {
  const notices: string[] = []
  const world = aToolWatchingWorld({
    prefix: 'retitle-reaches-lists',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    extraDeps: () => ({ announce: (message) => void notices.push(message.what) }),
  })
  const listedAs = async (conversation: string) =>
    (await world.host.listLibrary()).entries.find((entry) => entry.recordId === conversation)?.title

  /** An open conversation nobody named, holding one task another gave it. */
  async function anUnnamedHolder() {
    await world.bringIdentityIntoBeing('worker', provider)
    const giver = await world.personOpens('pm', world.host, provider)
    const holder = await world.personOpens('worker', world.host, provider)
    const given = await world.toolsOf(giver).call('give_work', {
      profile: 'worker',
      to: holder,
      title: 'the fictional index',
      brief: 'index the fictional pages',
      definition_of_done: 'The index is written.',
    })
    expect(given.outcome).toBe('ok')
    expect(await listedAs(holder)).toBe('the fictional index')
    notices.length = 0
    return { giver, holder, piece: given.piece as string }
  }

  const retitle = async (by: string, piece: string, title: string) => {
    const answer = await world.toolsOf(by).call('update_work', { piece, title })
    expect(answer.outcome).toBe('ok')
  }

  it('says the conversation list moved when the giver renames the task that names it', async () => {
    const run = await anUnnamedHolder()

    await retitle(run.giver, run.piece, 'the fictional glossary')

    expect(await listedAs(run.holder)).toBe('the fictional glossary')
    expect(notices).toContain('conversations')
  })

  it('says it when the conversation titles its own work', async () => {
    const run = await anUnnamedHolder()
    const own = world.store.rootOf(run.holder)
    expect(own).not.toBeNull()

    await retitle(run.holder, own!.piece, 'fictional upkeep')

    expect(await listedAs(run.holder)).toBe('fictional upkeep')
    expect(notices).toContain('conversations')
  })

  it('says it once the title of a conversation that is not running is written', async () => {
    const run = await anUnnamedHolder()
    await world.host.close(run.holder, world.window)
    notices.length = 0

    await retitle(run.giver, run.piece, 'the fictional atlas')

    await expect.poll(() => listedAs(run.holder)).toBe('the fictional atlas')
    await expect.poll(() => notices).toContain('conversations')
  })
})
