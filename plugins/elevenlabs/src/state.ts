import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomicallySync } from '../../shared/atomic-file.js'
import type { CallerAgent } from '../../shared/conversation-messages.js'

interface Choice {
  voiceId: string
  name: string
  speed?: number
}
interface SavedState {
  choices: Record<string, Choice>
  intro: { enabled: boolean; template: string }
}

function read(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export function voiceStore(home: string) {
  const file = join(home, 'voices.json')
  const secret = join(home, 'api-key')
  const raw = read(file)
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
    key: () => read(secret),
    setKey: (key: string) => writeAtomicallySync(secret, key),
    removeKey: () => rmSync(secret, { force: true }),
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
    choose(agent: CallerAgent, voiceId: string, accountVoices: string[], speed?: number) {
      const before = choices.get(agent.slug)
      const sharing = users(voiceId, agent.slug)
      // An agent already on this voice adds no sharer by changing its speed.
      if (sharing.length > 0 && before?.voiceId !== voiceId) {
        const free = accountVoices.filter((id) => users(id, agent.slug).length === 0)
        if (free.length > 0) return { sharing, fewest: 0 }
        const fewest = Math.min(...accountVoices.map((id) => users(id, agent.slug).length))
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
