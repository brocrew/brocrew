import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomicallySync } from '../../shared/atomic-file.js'
import type { CallerAgent } from '../../shared/conversation-messages.js'

interface Choice {
  voiceId: string
  name: string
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
  function owner(voiceId: string) {
    for (const [slug, choice] of choices) {
      if (choice.voiceId === voiceId) return { slug, name: choice.name }
    }
  }
  return {
    key: () => read(secret),
    setKey: (key: string) => writeAtomicallySync(secret, key),
    removeKey: () => rmSync(secret, { force: true }),
    intro: () => intro,
    setIntro: (next: SavedState['intro']) => save(choices, next),
    choice: (slug: string) => choices.get(slug),
    assignments: () => Array.from(choices, ([slug, choice]) => ({ slug, ...choice })),
    owner,
    remember(agent: CallerAgent) {
      const saved = choices.get(agent.slug)
      if (saved && saved.name !== agent.name)
        save(new Map(choices).set(agent.slug, { ...saved, name: agent.name }))
    },
    choose(agent: CallerAgent, voiceId: string) {
      const taken = owner(voiceId)
      if (taken && taken.slug !== agent.slug) return taken
      save(new Map(choices).set(agent.slug, { voiceId, name: agent.name }))
    },
    remove(slug: string) {
      const next = new Map(choices)
      if (next.delete(slug)) save(next)
    },
  }
}
