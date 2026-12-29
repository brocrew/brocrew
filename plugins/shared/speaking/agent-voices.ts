import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { writeAtomicallySync } from '../atomic-file.js'
import type { CallerAgent } from '../conversation-messages.js'

interface Choice {
  voiceId: string
  name: string
  speed?: number
}
interface SavedState {
  choices: Record<string, Choice>
  intro: { enabled: boolean; template: string }
}

/** What stands in a file, or nothing when there is none. */
export function readIfThere(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

/** Which agent speaks with which voice, and what is said before a message. */
export function agentVoices(home: string) {
  const file = join(home, 'voices.json')
  const raw = readIfThere(file)
  const initial: SavedState = raw
    ? JSON.parse(raw)
    : { choices: {}, intro: { enabled: false, template: '{agent-name} is talking' } }
  let choices = new Map(Object.entries(initial.choices))
  let intro = initial.intro
  function save(next: Map<string, Choice>, introduction = intro) {
    writeAtomicallySync(
      file,
      JSON.stringify({ choices: Object.fromEntries(next), intro: introduction }),
    )
    choices = next
    intro = introduction
  }
  /** The agents using a voice, not counting `except`. */
  function users(voiceId: string, except?: string) {
    return Array.from(choices, ([slug, choice]) => ({
      slug,
      name: choice.name,
      voiceId: choice.voiceId,
    }))
      .filter((one) => one.voiceId === voiceId && one.slug !== except)
      .map(({ slug, name }) => ({ slug, name }))
  }
  return {
    intro: () => intro,
    setIntro: (next: SavedState['intro']) => save(choices, next),
    choice: (slug: string) => choices.get(slug),
    assignments: () => Array.from(choices, ([slug, choice]) => ({ slug, ...choice })),
    users,
    remember(agent: CallerAgent) {
      const saved = choices.get(agent.slug)
      if (saved && saved.name !== agent.name)
        save(new Map(choices).set(agent.slug, { ...saved, name: agent.name }))
    },
    /**
     * A voice no other agent uses comes first; when none is left, an agent may share one of the
     * voices the fewest others use. Returns why it was refused, or nothing when it was saved.
     */
    choose(agent: CallerAgent, voiceId: string, allVoices: string[], speed?: number) {
      const before = choices.get(agent.slug)
      const sharing = users(voiceId, agent.slug)
      // An agent already on this voice adds no sharer by changing its speed.
      if (sharing.length > 0 && before?.voiceId !== voiceId) {
        const free = allVoices.filter((id) => users(id, agent.slug).length === 0)
        if (free.length > 0) return { sharing, fewest: 0 }
        const fewest = Math.min(...allVoices.map((id) => users(id, agent.slug).length))
        if (sharing.length > fewest) return { sharing, fewest }
      }
      const kept = speed ?? (before?.voiceId === voiceId ? before.speed : undefined)
      save(
        new Map(choices).set(agent.slug, {
          voiceId,
          name: agent.name,
          ...(kept !== undefined && { speed: kept }),
        }),
      )
    },
    remove(slug: string) {
      const next = new Map(choices)
      if (next.delete(slug)) save(next)
    },
  }
}
