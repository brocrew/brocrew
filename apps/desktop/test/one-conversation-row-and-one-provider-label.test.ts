import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * One conversation is drawn by one component, and one provider name by one component, wherever
 * the window shows them. These read the renderer's sources, so a list that grows its own drawing
 * again, or a template that prints a provider's id, fails here before anyone sees it.
 */
const renderer = join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/src')
const components = join(renderer, 'components')

function vueFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? vueFiles(join(dir, entry.name))
      : entry.name.endsWith('.vue')
        ? [join(dir, entry.name)]
        : [],
  )
}

/** The template part of a single-file component. */
function templateOf(path: string): string {
  const text = readFileSync(path, 'utf8')
  const start = text.indexOf('<template>')
  const end = text.lastIndexOf('</template>')
  return start === -1 ? '' : text.slice(start, end)
}

/** Every list or bar that shows a conversation, and so mounts the shared row. */
const CONVERSATION_SURFACES = [
  // A rail section's rows, each drawn by the section's own item (1643).
  'ConversationGroupItem.vue',
  'SessionLibraryRow.vue',
  'CommandPalette.vue',
  'ForestCard.vue',
  'TeamShelf.vue',
  'WorkingTogether.vue',
  'SessionHeader.vue',
  'AttentionQueue.vue',
]

describe('one conversation row', () => {
  it('the rail draws its conversations through the shared group', () => {
    expect(templateOf(join(components, 'SideRail.vue'))).toContain('<ConversationGroup')
    expect(templateOf(join(components, 'ConversationGroup.vue'))).toContain(
      '<ConversationGroupItem',
    )
  })

  it.each(CONVERSATION_SURFACES)('%s draws its conversations with ConversationRow', (file) => {
    expect(templateOf(join(components, file))).toContain('<ConversationRow')
  })

  it('no surface draws a conversation plate of its own beside the shared row', () => {
    // The Team card holds its agent's rows through TeamShelf, so it is looked at too.
    const own = [...CONVERSATION_SURFACES, 'TeamDirectory.vue'].flatMap((file) =>
      [...templateOf(join(components, file)).matchAll(/<AgentState\b[^>]*>/g)].map(
        (match) => `${file}: ${match[0]}`,
      ),
    )
    // The team card's plate stands for an agent profile, not for one of its conversations.
    expect(own).toEqual([
      'TeamDirectory.vue: <AgentState size="card" v-bind="member.facets" :label="member.heading" name-beside />',
    ])
  })
})

describe('one provider label', () => {
  it('no template prints a provider field as it is; ProviderLabel names it', () => {
    const printed: string[] = []
    for (const path of vueFiles(renderer)) {
      if (path.endsWith('ProviderLabel.vue')) continue
      for (const match of templateOf(path).matchAll(/\{\{([^}]*?)([\w\])?!]+)\.provider\s*\}\}/g)) {
        const receiver = /([A-Za-z_][\w]*)[\])?!]*$/.exec(match[2]!)?.[1] ?? ''
        // A constant such as AUTHOR.provider is a word for the provider as an author, not its id.
        if (receiver === receiver.toUpperCase()) continue
        printed.push(`${relative(renderer, path)}: ${match[0]}`)
      }
    }
    expect(printed).toEqual([])
  })

  it('no renderer source takes a provider name from the static table', () => {
    const sources = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? sources(join(dir, entry.name))
          : /\.(ts|vue)$/.test(entry.name)
            ? [join(dir, entry.name)]
            : [],
      )
    const importing = sources(renderer).filter((path) =>
      [...readFileSync(path, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'[^']*'/g)].some(
        (match) => /\b(PROVIDER_NAME|providerName|providerPossessives)\b/.test(match[1]!),
      ),
    )
    // This one enumerates the table's keys without displaying its names.
    // Written with forward slashes whatever the platform's separator is.
    expect(importing.map((path) => relative(renderer, path).split(sep).join('/'))).toEqual([
      'composables/useFrontDoorResolve.ts',
    ])
  })

  it('the label reads the name from the Client API catalogue', () => {
    const source = readFileSync(join(renderer, 'composables/useProviderLabel.ts'), 'utf8')
    expect(source).toContain('useProviderNames(useClientApi())')
  })
})
