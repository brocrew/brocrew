import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { StartOptions } from '@brobot2/runtime'
import { serverFiles } from '../src/main/remote-server/files'
import { AFakeServer } from './lib/a-fake-server'

/**
 * A BroCrew tool called by an agent on a server names files there. They reach the tool as ordinary
 * files of this Mac for the length of the call, and a path the tool gives back is one on the server.
 */

let fake: AFakeServer
let links: RemoteLink[]
beforeEach(() => {
  fake = new AFakeServer()
  links = []
})
afterEach(() => {
  for (const link of links) link.close()
  fake.close()
})

async function aServerAgent(tools: Record<string, (args: Record<string, unknown>) => unknown>) {
  const outbound = new PassThrough()
  const inbound = new PassThrough()
  const client = new RemoteLink(inbound, outbound)
  const server = new RemoteLink(outbound, inbound)
  links.push(client, server)
  const folder = join(fake.server, 'srv/work')
  mkdirSync(folder, { recursive: true })
  const inner = new FakeRuntime('codex')
  let received: StartOptions | undefined
  turnOperations({
    runtimeFor: () => ({
      provider: 'codex',
      start: async (options) => {
        received = options
        return inner.start(options)
      },
      resume: inner.resume.bind(inner),
      listModels: inner.listModels.bind(inner),
    }),
  }).bind(server)
  const files = serverFiles(
    { host: 'build-box', connection: 'c1', cwd: folder },
    { ssh: { sftpProgram: fake.sftp } },
  )
  const classified = vi.fn(() => 'nothing-its-rails-do-not-cover' as const)
  const session = await createRemoteRuntime('codex', client, {
    toolCalls: () => (name, args, run) =>
      files.aroundToolCall(name, args, run as Parameters<typeof files.aroundToolCall>[2]),
  }).start({
    cwd: folder,
    providerHome: '/srv/brocrew/home',
    agentTools: {
      server: 'brobot',
      tools: Object.entries(tools).map(([name, call]) => ({
        name,
        description: name,
        input: {
          resources: z.array(z.string()).optional(),
          resource: z.string().optional(),
          assets: z
            .array(
              z.object({
                name: z.string(),
                path: z.string().optional(),
                base64: z.string().optional(),
              }),
            )
            .optional(),
        },
        beyondItsRails: 'nothing-its-rails-do-not-cover' as const,
        beyondItsRailsWhen: classified,
        call: async (args) => call(args) as { text: string },
      })),
    },
  })
  return {
    folder,
    classified,
    session,
    tool: (name: string) => received!.agentTools!.tools.find((one) => one.name === name)!,
  }
}

const brought = (dirs: string[]) => dirs.filter((path) => existsSync(path))

it.skipIf(process.platform === 'win32')(
  'gives the tool the files it names as ordinary files of this Mac, for the call only',
  async () => {
    let seen: string[] = []
    let text = ''
    const agent = await aServerAgent({
      reply_to_parent: (args) => {
        seen = args['resources'] as string[]
        text = readFileSync(seen[0]!, 'utf8')
        return { text: 'done' }
      },
    })
    writeFileSync(join(agent.folder, 'report.md'), 'the result')
    const answer = await agent.tool('reply_to_parent').call({
      resources: [join(agent.folder, 'report.md')],
    })
    expect(answer).toEqual({ text: 'done' })
    expect(text).toBe('the result')
    expect(seen[0]).not.toContain('srv/work')
    expect(brought(seen)).toEqual([])
    await agent.session.close()
  },
)

it.skipIf(process.platform === 'win32')(
  'does not run the tool when a file cannot be copied',
  async () => {
    const ran = vi.fn()
    const agent = await aServerAgent({ update_work: ran })
    await expect(
      agent.tool('update_work').call({ resources: [join(agent.folder, 'missing.md')] }),
    ).rejects.toThrow(/Could not copy .*missing\.md from the server/)
    expect(ran).not.toHaveBeenCalled()
    await agent.session.close()
  },
)

it.skipIf(process.platform === 'win32')(
  'gives read_document back a path that exists on the server',
  async () => {
    const kept = fake.aMacFile('kept.md', '# kept')
    const agent = await aServerAgent({
      read_document: () => ({
        text: `Kept file: ${kept}`,
        structured: { content: { path: kept } },
      }),
    })
    const answer = (await agent.tool('read_document').call({ resource: 'res_1' })) as {
      text: string
      structured: { content: { path: string } }
    }
    const path = answer.structured.content.path
    expect(path.startsWith(`${fake.server}/.brocrew/c/c1/files/`)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('# kept')
    expect(answer.text).toBe(`Kept file: ${path}`)
    await agent.session.close()
  },
)

it.skipIf(process.platform === 'win32')(
  'classifies a call by the arguments the agent sent, untouched',
  async () => {
    const agent = await aServerAgent({ reply_to_parent: () => ({ text: 'ok' }) })
    writeFileSync(join(agent.folder, 'a.md'), 'x')
    const args = { resources: [join(agent.folder, 'a.md')] }
    await agent.tool('reply_to_parent').beyondItsRailsWhen!(args)
    expect(agent.classified).toHaveBeenCalledWith(args)
    await agent.session.close()
  },
)

it.skipIf(process.platform === 'win32')(
  'brings theme asset paths from the server and leaves inline assets alone',
  async () => {
    let seen = ''
    const inline = { name: 'inline.png', base64: 'fictional-image-data' }
    const agent = await aServerAgent({
      save_theme: (args) => {
        const assets = args['assets'] as { name: string; path?: string; base64?: string }[]
        seen = assets[0]!.path!
        expect(readFileSync(seen, 'utf8')).toBe('server image')
        expect(assets[1]).toEqual(inline)
        return { text: 'saved' }
      },
    })
    const path = join(agent.folder, 'background.png')
    writeFileSync(path, 'server image')
    expect(
      await agent.tool('save_theme').call({ assets: [{ name: 'background.png', path }, inline] }),
    ).toEqual({ text: 'saved' })
    expect(seen).not.toBe(path)
    expect(existsSync(seen)).toBe(false)
    await agent.session.close()
  },
)

it.skipIf(process.platform === 'win32')(
  'does not save a theme when its server asset cannot be copied',
  async () => {
    const ran = vi.fn()
    const agent = await aServerAgent({ save_theme: ran })
    await expect(
      agent
        .tool('save_theme')
        .call({ assets: [{ name: 'missing.png', path: join(agent.folder, 'missing.png') }] }),
    ).rejects.toThrow(/Could not copy .*missing\.png from the server/)
    expect(ran).not.toHaveBeenCalled()
    await agent.session.close()
  },
)
