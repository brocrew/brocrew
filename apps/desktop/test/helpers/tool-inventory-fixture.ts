import { type ToolRegistry } from '../../src/renderer/src/lib/transcript'

/**
 * The declared and published toolsets the tool-inventory tests read, split from
 * `tool-inventory.test.ts` (1,169 lines).
 */
/**
 * Native-name samples came from paired launches with and without the toolset.
 * Paired published/unpublished fixtures cover the declared toolset and the provider's reported set.
 * Naming conventions arrive as {@link ToolNaming} data; the renderer never selects by provider.
 * Each visible reading is paired with a contrasting state so presence alone cannot pass the test.
 */

export const CLAUDE_NAMING = { prefix: 'mcp__', separator: '__' }
export const LEGACY_CODEX = { prefix: '', separator: '__' }

/** The five, as `agentToolsFor` declares them — names and shapes verbatim, prose cut down. */
export const DECLARED = {
  server: 'brobot',
  instructions: 'These tools reach the app you are running inside.',
  tools: [
    {
      name: 'list_agents',
      description: 'List the agents you can see.',
      parameters: [
        { name: 'project', type: 'string', required: false, description: 'Only agents here.' },
      ],
    },
    {
      name: 'spawn_agent',
      description: 'Create another agent.',
      parameters: [
        { name: 'profile_slug', type: 'string', required: true, description: 'Which identity.' },
        { name: 'purpose', type: 'string', required: true, description: 'Why.' },
        { name: 'cwd', type: 'string', required: false },
      ],
    },
    { name: 'end_agent', description: 'End an agent you created.', parameters: [] },
  ],
} as const

/**
 * ⚑ **The verb `441` added** (`create_project`) in the shape this file's declarations take — the
 * one tool that made a live conversation read 15 and a new one read 16, which is the observation
 * `444` relay 1 exists for.
 */
export const EXTRA_TOOL = {
  name: 'create_project',
  description: 'Create a project from work already described.',
  parameters: [],
} as const

/** The 37-name reading, cut to one built-in per shape plus the qualified five. */
export const PUBLISHED = {
  tools: [
    'Bash',
    'Read',
    'Task',
    'mcp__brobot__list_agents',
    'mcp__brobot__spawn_agent',
    'mcp__brobot__end_agent',
  ],
  servers: [{ name: 'brobot', status: 'connected' }],
}

/**
 * ⚑ **`at` defaults to the moment these fixtures were stated** (444 relay 1) — a fixed instant, so
 * every reading below has a `when` and the one test that needs *no* moment asks for `null`.
 */
const STATED_AT = Date.UTC(2023, 4, 17, 9, 41, 7)

export const registry = (
  set: ToolRegistry['set'],
  dropped = 0,
  at: number | null = STATED_AT,
): ToolRegistry => ({ set, dropped, at })
