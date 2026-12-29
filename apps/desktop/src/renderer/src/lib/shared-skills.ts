import type { ClientApi } from '../../../shared/client-api'
import type { SharedSkill } from '../../../shared/skills-window'

type Client = Pick<ClientApi, 'sessions'>

export async function readSharedSkills({ sessions }: Client): Promise<readonly SharedSkill[]> {
  const reply = await sessions.skills({ operation: 'shared-list' })
  if (reply.operation !== 'shared-list') throw new Error('Skills could not be read.')
  return reply.skills
}

/** Turns a shared skill on or off for every agent. */
export async function turnSharedSkill(
  { sessions }: Client,
  folder: string,
  enabled: boolean,
): Promise<void> {
  const reply = await sessions.skills({ operation: 'shared-toggle', folder, enabled })
  if (reply.operation !== 'shared-toggle') throw new Error('The skill was not saved.')
}
