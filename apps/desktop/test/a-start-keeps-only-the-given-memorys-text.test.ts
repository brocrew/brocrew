import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readClaudeAgentMemory } from '../src/main/providers/claude/memory'
import { readCodexAgentMemory } from '../src/main/providers/codex/memory'
import { aMemoryEntry } from '../src/main/runtime/given-input-details'
import { whatThisLaunchGave } from '../src/main/runtime/what-this-agent-was-given'
import { requestTabs } from '../src/renderer/src/lib/request-order'
import { claudeAutoMemoryDir } from '@brobot2/runtime/claude'
import { givenAnswer } from './dom/what-this-agent-was-given.fixture'

let home: string
beforeEach(() => (home = mkdtempSync(join(tmpdir(), 'brobot2-kept-memory-'))))
afterEach(() => rmSync(home, { recursive: true, force: true }))

function write(folder: string, files: Readonly<Record<string, string>>): void {
  mkdirSync(folder, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
}

it.each([
  ['claude', 'MEMORY.md', 'style.md'],
  ['codex', 'memory_summary.md', 'MEMORY.md'],
] as const)(
  'a %s start keeps the text of %s, which the model is given, and only path and size of %s',
  (provider, givenName, openedName) => {
    write(provider === 'claude' ? claudeAutoMemoryDir(home) : join(home, 'memories'), {
      [givenName]: 'What the model is given at its start.\n',
      [openedName]: 'A file the agent opens if it wants to.\n',
    })
    const read = provider === 'claude' ? readClaudeAgentMemory(home) : readCodexAgentMemory(home)

    const kept = whatThisLaunchGave({
      provider,
      build: null,
      instructions: {
        injected: [],
        agentMemory: read.memory,
        provider: [],
        refused: [],
        note: '',
        recallsReported: false,
        writesReported: false,
        composed: null,
      },
      profileFile: null,
      ownInstructionsVersion: null,
      reportedByTheProvider: [],
      toolset: { server: 'bakery', tools: [] },
    }).memory
    const named = (name: string) => kept.find((one) => basename(one.path) === name)
    expect(named(givenName)?.text).toBe('What the model is given at its start.\n')
    expect(named(openedName)).toMatchObject({ text: null, bytes: 39 })

    // The file is shown as it is now; whether it changed since the start is not known.
    const opened = read.memory.find((item) => basename(item.path) === openedName)!
    expect(aMemoryEntry(provider, { ...opened, amendable: false }, kept, true)).toMatchObject({
      text: 'A file the agent opens if it wants to.\n',
      textIs: 'read-now',
      changedSinceLaunch: null,
    })
  },
)

it('a handbook the agent only opens is never shown as the memory in the request', () => {
  const template = givenAnswer()
  const [note] = template.memory.stores[0]!.entries
  const handbook = {
    ...note!,
    path: '/fictional/memories/MEMORY.md',
    kind: 'agent-memory' as const,
    text: 'The handbook, searched when the agent chooses to.',
  }
  const mark = '⟨the agent’s memory summary: its memory_summary.md⟩'
  const part = {
    id: 'memory',
    title: 'Memory',
    where: 'context-message' as const,
    when: 'every-request' as const,
    text: mark,
    chars: mark.length,
    words: 0,
    approxTokens: 0,
  }
  const given = givenAnswer({
    provider: 'codex',
    providerParts: {
      ...template.providerParts,
      snapshot: { ...template.providerParts.snapshot!, shape: 'messages', parts: [part] },
    },
    memory: {
      readAt: 1,
      stores: [{ ...template.memory.stores[0]!, provider: 'codex', entries: [handbook] }],
      atLaunch: [{ path: handbook.path, kind: 'agent-memory', bytes: 50, text: null }],
    },
  })

  const shown = JSON.stringify(requestTabs(given, [], true, () => 'today'))
  expect(shown).toContain('The agent’s memory summary sits here')
  expect(shown).not.toContain(handbook.text)
})
