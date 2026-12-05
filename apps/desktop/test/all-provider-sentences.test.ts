import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import { allConversationsHolds, buildCommands } from '../src/renderer/src/lib/command-palette'
import { storageParts } from '../src/renderer/src/lib/storage-words'

it('keeps the shared sentence and list format with supplied names, or generic pending words', () => {
  const nameOf = (provider: string) => `Supplied ${provider}`
  const list = new Intl.ListFormat('en', { type: 'conjunction' }).format(
    SUPPORTED_PROVIDERS.map(nameOf),
  )
  for (const [lookup, phrase] of [
    [undefined, 'the providers'],
    [() => undefined, 'the providers'],
    [
      (provider: string) => (provider === SUPPORTED_PROVIDERS[0] ? 'Only one' : undefined),
      'the providers',
    ],
    [nameOf, list],
  ] as const) {
    const sentence = `Includes chats from ${phrase} on this computer.`
    expect(allConversationsHolds(lookup)).toBe(sentence)
    expect(
      buildCommands({ conversations: [], activeId: null, agent: null, providerName: lookup }).find(
        (row) => row.id === 'go-sessions',
      )?.detail,
    ).toBe(sentence)
    expect(storageParts(lookup ?? (() => undefined))['provider-conversations'].meaning).toBe(
      `${phrase} conversation history for each agent`,
    )
  }
})

it('the renderer never imports the indirect static all-provider phrase', () => {
  const renderer = join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/src')
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? sources(join(dir, entry.name))
        : /\.(vue|ts)$/.test(entry.name)
          ? [join(dir, entry.name)]
          : [],
    )
  const importing = sources(renderer).filter((path) =>
    [...readFileSync(path, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'[^']*'/g)].some(
      (match) => /\bEVERY_PROVIDER_NAME\b/.test(match[1]!),
    ),
  )
  expect(importing.map((path) => relative(renderer, path))).toEqual([])
})
