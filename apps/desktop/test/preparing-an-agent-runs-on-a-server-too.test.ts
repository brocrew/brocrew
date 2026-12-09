import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { InstructionContext } from '../src/main/runtime/factory-text'
import {
  prepareBeforeStart,
  prepareForTheWire,
  readAfterStart,
  type AgentFolderOps,
} from '../src/main/prepare-agent'

/**
 * The one preparation of an agent's folders runs on a server as well as on this Mac. It must bundle
 * for a server, which has none of this app, and it works over the folder operations it is given,
 * so what it answers names only the machine it ran on.
 */

const here = dirname(fileURLToPath(import.meta.url))
const desktop = resolve(here, '..')

describe('the preparation as a server program carries it', () => {
  it('bundles for a server without Electron or anything of the app’s windows', async () => {
    const req = createRequire(resolve(desktop, 'package.json'))
    const { build } = req(req.resolve('esbuild', { paths: [req.resolve('vite')] }))
    const built = await build({
      entryPoints: [
        resolve(desktop, 'src/main/prepare-agent.ts'),
        resolve(desktop, 'src/main/agent-folders.ts'),
      ],
      outdir: resolve(desktop, 'out-unused'),
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      logLevel: 'silent',
      // What the app itself carries natively is not part of what a server could run.
      external: ['better-sqlite3'],
    })
    expect(built.errors).toEqual([])
    const text = built.outputFiles.map((file: { text: string }) => file.text).join('\n')
    expect(text).not.toMatch(/from ["']electron["']|require\(["']electron["']\)/)
  })
})

describe('what it answers', () => {
  const context = {} as InstructionContext
  const folders = (seen: string[]): AgentFolderOps => ({
    resolveCwd: () => {
      throw new Error('the folder was asked about before the preparation')
    },
    readInstructions: (_provider, cwd, providerHome) => {
      seen.push(`instructions ${cwd} ${providerHome}`)
      return {
        instructions: { injected: [] } as never,
        systemHint: 'Work carefully.',
      }
    },
    readProviderConfig: (_provider, home) => {
      seen.push(`config ${home}`)
      return { home, homeEnv: 'X', model: 'm', authNote: null, files: [] }
    },
  })

  it('reads the folders it is handed, and nothing else', async () => {
    const seen: string[] = []
    const request = {
      provider: 'codex' as const,
      profileId: 'brobot',
      cwd: '/srv/work',
      providerHome: '/srv/home/codex',
      context,
    }
    const before = await prepareBeforeStart(folders(seen), request, {
      pack: undefined,
      isCurrent: () => true,
      inUseUntil: Promise.resolve(),
    })
    expect(before.instructions).toMatchObject({ systemHint: 'Work carefully.', context })
    expect(before.builtInSkills).toBeUndefined()
    const after = readAfterStart(folders(seen), 'codex', '/srv/home/codex')
    expect(after.config.home).toBe('/srv/home/codex')
    expect(after.memoryNotes.names).toEqual([])
    expect(seen).toEqual(['instructions /srv/work /srv/home/codex', 'config /srv/home/codex'])
    // Plain facts: what a server answers survives being sent as text.
    expect(JSON.parse(JSON.stringify(after))).toEqual(after)
  })

  it('answers in the folder it resolved, in the instructions too, or refuses in its own words', async () => {
    const seen: string[] = []
    const there: AgentFolderOps = {
      ...folders(seen),
      resolveCwd: (_profile, asked) => {
        if (asked === '/nope') throw new Error('That folder isn’t on the server. Pick another.')
        return asked ?? '/home/me'
      },
    }
    const homeOf = (provider: string, profile: string) => `/srv/c/profiles/${profile}/${provider}`
    const answer = await prepareForTheWire(there, homeOf, {
      provider: 'codex',
      profileId: 'brobot',
      cwd: '',
      context: { profileSlug: 'brobot', cwd: '' } as InstructionContext,
    })
    expect(answer).toMatchObject({
      cwd: '/srv/c/profiles/brobot/codex',
      providerHome: '/srv/c/profiles/brobot/codex',
      instructions: { context: { cwd: '/srv/c/profiles/brobot/codex' } },
    })
    expect(seen[0]).toBe('instructions /srv/c/profiles/brobot/codex /srv/c/profiles/brobot/codex')
    expect(
      await prepareForTheWire(there, homeOf, {
        provider: 'codex',
        profileId: 'brobot',
        cwd: '/nope',
        context,
      }),
    ).toEqual({ refused: 'That folder isn’t on the server. Pick another.' })
  })
})
