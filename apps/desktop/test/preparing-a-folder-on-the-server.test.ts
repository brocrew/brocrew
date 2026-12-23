import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { agentHostFolders } from '../src/server/agent-folders'
import { skillsAsSent } from '../src/main/prepare-agent'
import { readBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it('prepares default and typed folders on the server, with server skills and start facts', async () => {
  const account = mkdtempSync(join(tmpdir(), 'remote-home-'))
  roots.push(account)
  const root = join(account, 'c', 'connection-one')
  const typed = join(account, 'project')
  mkdirSync(typed)
  const folders = agentHostFolders(root, account)
  const request = {
    provider: 'codex' as const,
    profileId: 'robin',
    cwd: '',
    context: { profileSlug: 'robin', cwd: '', startedBy: null, root: 'not-yet-numbered' },
    skills: skillsAsSent(
      readBuiltInSkills(join(import.meta.dirname, '../resources/built-in-skills')),
    ),
  }
  const answer = await folders.prepare(request)
  expect(answer).toMatchObject({
    cwd: join(root, 'profiles/robin/codex'),
    providerHome: join(root, 'profiles/robin/codex'),
  })
  if ('refused' in answer) throw new Error(answer.refused)
  expect(answer.builtInSkills?.context.skills.length).toBeGreaterThan(0)
  expect(answer.builtInSkills?.context.root.startsWith(root)).toBe(true)
  expect(answer.instructions?.context.cwd).toBe(answer.providerHome)
  expect(
    folders.afterStart('codex', { cwd: account, providerHome: answer.providerHome }).config.home,
  ).toBe(answer.providerHome)
  expect(await folders.prepare({ ...request, cwd: '~' })).toMatchObject({ cwd: account })
  expect(await folders.prepare({ ...request, cwd: '~/project' })).toMatchObject({ cwd: typed })
  expect(await folders.prepare({ ...request, cwd: typed })).toMatchObject({ cwd: typed })
  expect(await folders.prepare({ ...request, cwd: join(account, 'missing') })).toEqual({
    refused: 'That folder isn’t on the server. Pick another.',
    folderNotThere: true,
  })
})

it.each([
  ['codex', 'firstTurnLead'],
  ['claude', 'systemHint'],
] as const)(
  'tells a %s agent on the server of the person’s plugins, and that they run on the person’s computer',
  async (provider, toldIn) => {
    const account = mkdtempSync(join(tmpdir(), 'remote-home-'))
    roots.push(account)
    const folders = agentHostFolders(join(account, 'c', 'connection-one'), account)
    const answer = await folders.prepare({
      provider,
      profileId: 'robin',
      cwd: '',
      context: {
        profileSlug: 'robin',
        cwd: '',
        startedBy: null,
        root: 'not-yet-numbered',
        plugins: [
          {
            id: 'chrome',
            name: 'Chrome',
            state: 'Running',
            tools: 'all agents',
            service: 'chrome',
          },
        ],
        pluginsRunElsewhere: true,
      },
      skills: skillsAsSent(
        readBuiltInSkills(join(import.meta.dirname, '../resources/built-in-skills')),
      ),
    })
    if ('refused' in answer) throw new Error(answer.refused)
    // Each program is told in its own place; the words are the same.
    expect(answer.instructions?.[toldIn]).toContain(
      'Plugins run on the person’s computer, not on this one. When a plugin tool takes a file, ' +
        'give its path on this computer, whatever folder the tool names, and BroCrew copies it ' +
        'over for the call.',
    )
  },
)
