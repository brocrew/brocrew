import { expect } from 'vitest'
import { newConversationGive } from './give-fixture'
import { waitFor } from './f093-host'
import type { ToolWatchingWorld } from './tool-watching-world'

/** A group of conversations in `world`, and gifts of work to it. */
export function aGroupIn(world: ToolWatchingWorld) {
  /** A group: a PM and the helper it gave work to, parked mid-turn. */
  const aGroup = async () => {
    const { pm, workerProfile } = await world.aPmAndItsWorkerProfile()
    const given = await world
      .toolsOf(pm)
      .call('give_work', newConversationGive(workerProfile, 'the pages', 'Write the pages.'))
    expect(given['outcome'], JSON.stringify(given)).toBe('ok')
    const helper = given['agent'] as string
    await waitFor(() => world.rowsOf(helper, 'permission_request').length > 0, 'its turn')
    return {
      pm,
      helper,
      helperLabel: given['label'] as string,
      piece: given['piece'] as string,
      workerProfile,
    }
  }
  /** `giver` gives the conversation `label` names a piece; its id and label. */
  const gives = async (giver: string, profile: string, label: string, title: string) => {
    const given = await world.toolsOf(giver).call('give_work', {
      profile,
      to: label,
      title,
      brief: `Do ${title}.`,
      definition_of_done: `${title} is done.`,
    })
    expect(given['outcome'], JSON.stringify(given)).toBe('ok')
    return { piece: given['piece'] as string, label: given['label'] as string }
  }
  return { aGroup, gives }
}
