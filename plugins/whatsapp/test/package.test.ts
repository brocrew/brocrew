import { packageTestHelpers } from '../../shared/test/package-helpers.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { loadConfig } from '../src/config.js'
import { BridgeUnavailable, type Bridge, type BridgeReply } from '../src/bridge.js'
import { startWhatsApp, VERSION } from '../src/app.js'
import { silentLogger } from '../src/logger.js'
import { REFUSALS, fileRefusal } from '../src/refusals.js'
import { createSettingsStore } from '../src/settings.js'
import * as localFileGuard from '../src/localFileGuard.js'
import { FILE_FIELDS_META } from '../../shared/tool-dispatch.js'
import { ALLOTMENT, ALTOS, FakeBridge, INES, ROWING } from './fakes.js'

const { cleanup, temporary, requestFor, connectClient } = packageTestHelpers('fictional-whatsapp-')
afterEach(async () => {
  vi.restoreAllMocks()
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const mcpToken = 'fictional-mcp-'.repeat(8)
const adminToken = 'fictional-person-'.repeat(8)
function configured() {
  const home = temporary()
  const authPath = path.join(home, 'fixture-auth.json')
  fs.writeFileSync(authPath, JSON.stringify({ mcpToken, adminToken }), { mode: 0o600 })
  return loadConfig({ BROCREW_WHATSAPP_DATA: home, BROCREW_WHATSAPP_AUTH: authPath })
}
async function boot(options: { read?: boolean; writable?: string[]; prefix?: boolean } = {}) {
  const config = configured()
  const settings = createSettingsStore(config.home)
  if (options.read) settings.setRead(true)
  if (options.prefix === false) settings.setPrefix(false)
  for (const group of options.writable ?? []) settings.setWritable(group, true)
  const bridge = new FakeBridge()
  const server = await startWhatsApp(config, {
    bridge,
    logger: silentLogger,
  })
  cleanup.push(() => server.close())
  const url = `http://127.0.0.1:${(server.httpServer.address() as { port: number }).port}`
  const request = requestFor(url)
  const client = new Client({ name: 'fictional-agent', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${mcpToken}` } },
  })
  await connectClient(client, transport)
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>
      isError?: boolean
    }
    expect(result.isError).toBeFalsy()
    return result
  }
  const text = async (name: string, args: Record<string, unknown> = {}) =>
    (await call(name, args)).content.find((one) => one.type === 'text')!.text!
  return {
    url,
    config,
    settings: server.settings,
    bridge,
    client,
    sessionId: transport.sessionId,
    request,
    call,
    text,
    tools: async () => (await client.listTools()).tools,
  }
}
const refused = (line: string) => `Error: ${line}`

describe('WhatsApp package', () => {
  it('derives the server version from release metadata', () => {
    const metadata = JSON.parse(fs.readFileSync('plugins/whatsapp/manifest-template.json', 'utf8'))
    expect(VERSION).toBe(metadata.version)
  })

  it('requires explicit paths and distinct tokens', () => {
    expect(() => loadConfig({})).toThrow('Plugin unavailable')
    expect(() => loadConfig({ BROCREW_WHATSAPP_DATA: 'relative' })).toThrow('Plugin unavailable')
    expect(() =>
      loadConfig({
        BROCREW_WHATSAPP_DATA: 'relative',
        get BROCREW_WHATSAPP_PORT() {
          throw new Error('port read before paths')
        },
      }),
    ).toThrow('Plugin unavailable')
    const config = configured()
    fs.writeFileSync(config.authPath, JSON.stringify({ mcpToken, adminToken: mcpToken }))
    expect(() =>
      loadConfig({ BROCREW_WHATSAPP_DATA: config.home, BROCREW_WHATSAPP_AUTH: config.authPath }),
    ).toThrow('Plugin unavailable')
    fs.writeFileSync(config.authPath, JSON.stringify({ mcpToken, adminToken }))
    fs.chmodSync(config.home, 0o755)
    fs.chmodSync(config.authPath, 0o644)
    expect(() =>
      loadConfig({ BROCREW_WHATSAPP_DATA: config.home, BROCREW_WHATSAPP_AUTH: config.authPath }),
    ).not.toThrow()
    if (process.platform !== 'win32') {
      expect(fs.statSync(config.home).mode & 0o777).toBe(0o755)
      expect(fs.statSync(config.authPath).mode & 0o777).toBe(0o644)
    }
  })

  it('keeps the person’s routes apart from the tools, and refuses browser origins', async () => {
    const { request } = await boot()
    expect((await request('/healthz')).status).toBe(401)
    expect((await request('/v1/status', mcpToken)).status).toBe(401)
    expect((await request('/v1/read', mcpToken, { enabled: true })).status).toBe(401)
    expect((await request('/mcp', adminToken, {})).status).toBe(401)
    expect(await request('/healthz', adminToken)).toEqual({
      status: 200,
      body: { ok: true, version: VERSION },
    })
    expect(
      (await request('/v1/status', adminToken, undefined, 'https://fictional.invalid')).status,
    ).toBe(403)
  })

  it('starts without its own self-exam and still answers an older app’s startup exam', async () => {
    const { url } = await boot()
    const exam = (path: string, token: string | undefined, method: 'GET' | 'POST') =>
      fetch(url + path, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        redirect: 'manual',
      }).then(async (response) => {
        await response.body?.cancel()
        return response.status
      })
    for (const [path, token, method] of [
      ['/healthz', undefined, 'GET'],
      ['/healthz', 'invalid', 'GET'],
      ['/healthz', mcpToken, 'GET'],
      ['/mcp', undefined, 'POST'],
      ['/mcp', adminToken, 'POST'],
    ] as const)
      expect(await exam(path, token, method)).toBe(401)
    expect(await exam('/healthz', adminToken, 'GET')).toBe(200)
  })

  it('refreshes groups through the bridge only for the person, preserving writing choices', async () => {
    const { request, bridge, settings } = await boot({ writable: [ROWING.jid] })
    expect((await request('/v1/refresh-groups', mcpToken, {})).status).toBe(401)
    expect((await request('/v1/refresh-groups', adminToken, { route: '/chats' })).status).toBe(400)
    expect(bridge.requests).toEqual([])
    const answer = await request('/v1/refresh-groups', adminToken, {})
    expect(answer.status).toBe(200)
    expect(bridge.requests).toEqual([{ route: '/groups', body: { refresh: true } }])
    expect(answer.body.groups.find((one: { jid: string }) => one.jid === ROWING.jid).canWrite).toBe(
      true,
    )
    expect(settings.get().writable).toEqual([ROWING.jid])
    bridge.refreshGroups = async () => {
      throw new Error('unavailable')
    }
    expect((await request('/v1/refresh-groups', adminToken, {})).status).toBe(503)
  })

  it('serves the page its status and settings, and takes only the person’s switches', async () => {
    const { request, bridge, settings } = await boot()
    expect((await request('/v1/status', adminToken)).body).toEqual({
      state: 'linked',
      expired: false,
      account: 'Fictional Phone',
      qr: null,
      removeOnPhone: false,
    })
    const first = (await request('/v1/settings', adminToken)).body
    expect(first.read).toBe(false)
    expect(first.prefix).toBe(true)
    expect(first.groups.every((one: { canWrite: boolean }) => !one.canWrite)).toBe(true)
    expect((await request('/v1/read', adminToken, { enabled: true })).body.read).toBe(true)
    expect((await request('/v1/prefix', adminToken, { enabled: false })).body.prefix).toBe(false)
    const written = await request('/v1/group-write', adminToken, {
      group: ROWING.jid,
      enabled: true,
    })
    expect(
      written.body.groups.find((one: { jid: string }) => one.jid === ROWING.jid).canWrite,
    ).toBe(true)
    expect(
      (
        await request('/v1/group-write', adminToken, {
          group: '120363000000000099@g.us',
          enabled: true,
        })
      ).status,
    ).toBe(400)
    expect(
      (await request('/v1/group-write', adminToken, { group: INES, enabled: true })).status,
    ).toBe(400)
    expect((await request('/v1/read', adminToken, { enabled: 'yes' })).status).toBe(400)
    expect((await request('/v1/read', adminToken, { enabled: true, extra: 1 })).status).toBe(400)
    expect(settings.get()).toEqual({ read: true, prefix: false, writable: [ROWING.jid] })
    expect((await request('/v1/link', adminToken, {})).status).toBe(409)
    expect((await request('/v1/unlink', adminToken, {})).status).toBe(202)
    expect(bridge.unlinked).toBe(1)
    const linking = await request('/v1/link', adminToken, {})
    expect(linking.status).toBe(200)
    expect(linking.body.state).toBe('pairing')
    expect(linking.body.qr.size).toBe(21)
  })

  it('sends to the group enabled through Settings using the persisted settings store', async () => {
    const { request, config, bridge, text } = await boot()
    expect(JSON.parse(await text('list_groups')).groups).toEqual([])
    const enabled = await request('/v1/group-write', adminToken, {
      group: ROWING.jid,
      enabled: true,
    })
    expect(enabled.status).toBe(200)
    expect(enabled.body.groups.find((group: { jid: string }) => group.jid === ROWING.jid)).toEqual({
      ...ROWING,
      canWrite: true,
      watching: [],
    })
    expect(createSettingsStore(config.home).get().writable).toEqual([ROWING.jid])
    expect(JSON.parse(await text('list_groups'))).toEqual({
      groups: [{ id: ROWING.jid, name: ROWING.name }],
    })
    for (const [group, message] of [
      [ROWING.jid, 'Boats at seven'],
      [ROWING.name, 'Bring the oars'],
    ]) {
      expect(JSON.parse(await text('send_to_group', { group, text: message }))).toEqual({
        sent: true,
        group: ROWING.name,
      })
    }
    expect(bridge.requests).toEqual([
      { route: '/send', body: { group: ROWING.jid, text: '🤖 Boats at seven' } },
      { route: '/send', body: { group: ROWING.jid, text: '🤖 Bring the oars' } },
    ])
    await request('/v1/group-write', adminToken, { group: ROWING.jid, enabled: false })
    expect(createSettingsStore(config.home).get().writable).toEqual([])
    expect(JSON.parse(await text('list_groups')).groups).toEqual([])
    expect(await text('read_messages', { chat: ROWING.jid })).toBe(refused(REFUSALS['read-off']))
    expect(await text('send_to_group', { group: ROWING.jid, text: 'See you there' })).toBe(
      refused(REFUSALS['cannot-write']),
    )
    expect(bridge.requests).toHaveLength(2)
  })

  it('logs out and waits for the wipe before the app uninstalls it; only the person can ask', async () => {
    const { request, bridge } = await boot()
    expect((await request('/v1/uninstall', mcpToken, {})).status).toBe(401)
    expect(bridge.unlinked).toBe(0)
    expect(await request('/v1/uninstall', adminToken, {})).toEqual({ status: 200, body: {} })
    expect(bridge.unlinked).toBe(1)
    expect((await request('/v1/uninstall', adminToken, { now: true })).status).toBe(400)
  })

  it('keeps the settings in a private file that survives a restart', async () => {
    const { config, settings } = await boot({ read: true, writable: [ALLOTMENT.jid] })
    expect(fs.statSync(path.join(config.home, 'settings.json')).mode & 0o777).toBe(0o600)
    expect(createSettingsStore(config.home).get()).toEqual(settings.get())
    const workspace = 'fictional-workspace'
    settings.setRead(false, workspace)
    settings.setWritable(ROWING.jid, true, workspace)
    settings.forgetGroups()
    const reopened = createSettingsStore(config.home)
    expect(reopened.get()).toMatchObject({ read: true, writable: [] })
    expect(reopened.get(workspace)).toMatchObject({ read: false, writable: [] })
    fs.writeFileSync(path.join(config.home, 'settings.json'), '{"read":"yes"}')
    expect(createSettingsStore(config.home).get()).toEqual({
      read: false,
      prefix: true,
      writable: [],
    })
  })

  it('offers exactly the reviewed tools, naming the files folder by its absolute path', async () => {
    const { tools, config } = await boot()
    const listed = await tools()
    expect(listed.map((tool) => tool.name).sort()).toEqual([
      'get_media',
      'list_chats',
      'list_groups',
      'read_messages',
      'search_contacts',
      'search_messages',
      'send_to_group',
      'subscribe_group',
      'unsubscribe_group',
    ])
    const send = listed.find((tool) => tool.name === 'send_to_group')!
    expect(send.description).toContain(config.files)
    // The one argument that names a file, as the app reads it to copy a server agent's file over.
    expect(listed.filter((tool) => tool._meta)).toEqual([send])
    expect(send._meta).toEqual({ [FILE_FIELDS_META]: ['file'] })
    expect(path.isAbsolute(config.files)).toBe(true)
    expect(JSON.stringify(listed)).not.toContain('~/')
  })
})

describe('reading', () => {
  it('returns the fixed refusal for every reading tool while reading is off', async () => {
    const { call, config, bridge } = await boot()
    for (const [name, args] of [
      ['list_chats', { query: 'rowing' }],
      ['read_messages', { chat: ROWING.jid }],
      ['search_messages', { query: 'secret plans' }],
      ['search_contacts', { query: 'Ines' }],
      ['get_media', { chat: INES, message: 'MSG00003' }],
    ] as const) {
      const result = await call(name, args)
      expect(result.content).toEqual([{ type: 'text', text: refused(REFUSALS['read-off']) }])
    }
    expect(bridge.requests).toEqual([])
    expect(fs.existsSync(path.join(config.home, 'refusals.jsonl'))).toBe(false)
  })

  it('leaves existing refusal logs untouched', async () => {
    const { config, text } = await boot()
    const active = path.join(config.home, 'refusals.jsonl')
    const rotated = path.join(config.home, 'refusals.1.jsonl')
    const entry = '{"tool":"list_chats","refused":"read-off"}\n'
    const previous = entry.repeat(26_000)
    fs.writeFileSync(active, previous)
    fs.writeFileSync(rotated, entry)

    expect(await text('list_chats')).toBe(refused(REFUSALS['read-off']))
    expect(fs.readFileSync(active, 'utf8')).toBe(previous)
    expect(fs.readFileSync(rotated, 'utf8')).toBe(entry)
  })

  it('reads chats and messages once the person allows it, naming what an agent sent', async () => {
    const { text } = await boot({ read: true })
    expect(JSON.parse(await text('list_chats', { query: 'rowing' }))).toEqual({
      chats: [
        {
          id: ROWING.jid,
          name: ROWING.name,
          group: true,
          lastMessage: new Date(1_800_000_060_000).toISOString(),
          lastText: '🤖 Boats are booked',
          lastFromMe: true,
        },
      ],
    })
    const messages = JSON.parse(await text('read_messages', { chat: ROWING.jid }))
    expect(messages.messages.map((one: { from: string }) => one.from)).toEqual([
      'Me (via an agent)',
      'Ines Calder',
    ])
    const before = JSON.parse(
      await text('read_messages', { chat: ROWING.jid, before: '2027-01-15T08:00:30Z' }),
    )
    expect(before.messages.map((one: { id: string }) => one.id)).toEqual(['MSG00001'])
    expect(await text('read_messages', { chat: ROWING.jid, before: 'last tuesday' })).toBe(
      'Error: invalid arguments: "before" has the wrong format',
    )
    expect(JSON.parse(await text('search_messages', { query: 'thursday' })).messages).toHaveLength(
      1,
    )
    expect(JSON.parse(await text('search_contacts', { query: 'e' })).contacts).toHaveLength(2)
  })

  it('passes each local read the MCP request signal without a bridge deadline', async () => {
    const { text, bridge } = await boot({ read: true })
    const call = vi.spyOn(bridge as Bridge, 'call')
    await text('list_chats')
    await text('read_messages', { chat: ROWING.jid })
    await text('search_messages', { query: 'thursday' })
    await text('search_contacts', { query: 'Ines' })

    expect(call.mock.calls.map(([route]) => route)).toEqual([
      '/chats',
      '/messages',
      '/messages',
      '/contacts',
    ])
    for (const [, , options] of call.mock.calls) {
      expect(options.signal).toBeInstanceOf(AbortSignal)
      expect(options.timeoutMs).toBeUndefined()
    }
  })

  it('cancels a held local read on an MCP notification before closing HTTP', async () => {
    const { url, sessionId, bridge } = await boot({ read: true })
    const held = Promise.withResolvers<BridgeReply>()
    const call = vi.spyOn(bridge as Bridge, 'call').mockReturnValueOnce(held.promise)
    const http = new AbortController()
    const headers = {
      authorization: `Bearer ${mcpToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-session-id': sessionId!,
    }
    const read = fetch(url + '/mcp', {
      method: 'POST',
      headers,
      signal: http.signal,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'held-read',
        method: 'tools/call',
        params: { name: 'list_chats', arguments: {} },
      }),
    }).catch(() => undefined)
    try {
      await vi.waitFor(() => expect(call).toHaveBeenCalledOnce())
      const signal = call.mock.calls[0]![2].signal!
      expect(signal.aborted).toBe(false)
      const canceled = await fetch(url + '/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'notifications/cancelled',
          params: { requestId: 'held-read' },
        }),
      })
      expect(canceled.status).toBe(202)
      await vi.waitFor(() => expect(signal.aborted).toBe(true))
      expect(http.signal.aborted).toBe(false)
    } finally {
      held.resolve({ status: 200, body: { chats: [] } })
      http.abort()
      await (await read)?.body?.cancel().catch(() => undefined)
    }
  })

  it.each([
    { read: false, selected: false },
    { read: false, selected: true },
    { read: true, selected: false },
    { read: true, selected: true },
  ])(
    'applies the persisted access rule with read=$read and selected=$selected',
    async ({ read, selected }) => {
      const { text, request, config, bridge } = await boot()
      bridge.messages[2].text = 'Boats for a private trip'
      await request('/v1/read', adminToken, { enabled: read })
      await request('/v1/group-write', adminToken, { group: ROWING.jid, enabled: selected })
      expect(createSettingsStore(config.home).get()).toEqual({
        read,
        prefix: true,
        writable: selected ? [ROWING.jid] : [],
      })
      expect(JSON.parse(await text('list_groups')).groups).toEqual(
        selected ? [{ id: ROWING.jid, name: ROWING.name }] : [],
      )
      for (const chat of [ROWING.jid, ALLOTMENT.jid, INES]) {
        const readable = read || (selected && chat === ROWING.jid)
        for (const [tool, args] of [
          ['read_messages', { chat }],
          ['search_messages', { chat, query: 'boats' }],
          ['get_media', { chat, message: 'MSG00003' }],
        ] as const) {
          const reply = await text(tool, args)
          if (readable) expect(reply).not.toContain('Error:')
          else expect(reply).toBe(refused(REFUSALS['read-off']))
        }
        const sent = await text('send_to_group', { group: chat, text: 'Training is at seven' })
        if (selected && chat === ROWING.jid) expect(JSON.parse(sent).sent).toBe(true)
        else expect(sent).toBe(refused(REFUSALS['cannot-write']))
      }
      if (read || selected) {
        const listed = JSON.parse(await text('list_chats')).chats
        expect(listed.map((one: { id: string }) => one.id)).toEqual(
          read ? [ROWING.jid, INES] : [ROWING.jid],
        )
        const found = JSON.parse(await text('search_messages', { query: 'boats' })).messages
        expect(found.map((one: { chat: string }) => one.chat)).toEqual(
          read ? [INES, ROWING.jid] : [ROWING.jid],
        )
        const scope = read ? undefined : [ROWING.jid]
        expect(bridge.requests.find((one) => one.route === '/chats')?.body).toEqual({
          chats: scope,
        })
        expect(
          bridge.requests.find(
            (one) => one.route === '/messages' && !(one.body as { chat?: string }).chat,
          )?.body,
        ).toEqual({ query: 'boats', chats: scope })
      } else {
        expect(await text('list_chats')).toBe(refused(REFUSALS['read-off']))
        expect(await text('search_messages', { query: 'boats' })).toBe(
          refused(REFUSALS['read-off']),
        )
      }
      const contacts = await text('search_contacts', { query: 'Ines' })
      if (read) expect(JSON.parse(contacts).contacts).toHaveLength(2)
      else expect(contacts).toBe(refused(REFUSALS['read-off']))
    },
  )

  it('refuses reading while no phone is linked', async () => {
    const { call, bridge } = await boot({ read: true })
    bridge.state = 'unlinked'
    expect((await call('list_chats')).content[0].text).toBe(refused(REFUSALS['not-linked']))
  })

  it('returns a photo inline and saves it in the downloads folder', async () => {
    const { call, config, bridge } = await boot({ read: true })
    const result = await call('get_media', { chat: INES, message: 'MSG00003' })
    expect(result.content[0]).toEqual({ type: 'image', data: '/9j/AA==', mimeType: 'image/jpeg' })
    const saved = JSON.parse(result.content[1].text!)
    expect(path.dirname(saved.saved)).toBe(config.downloads)
    expect(path.basename(saved.saved)).toMatch(/^[0-9a-f]{16}_MSG00003\.jpg$/)
    bridge.mediaError = 'no_media'
    expect((await call('get_media', { chat: INES, message: 'MSG00001' })).content[0].text).toBe(
      refused(REFUSALS['no-media']),
    )
  })

  it('returns a downloaded document without requiring a photo or PDF kind', async () => {
    const { call, config, bridge } = await boot({ read: true })
    vi.spyOn(bridge, 'call').mockImplementationOnce(async (_route, request) => ({
      status: 200,
      body: {
        kind: 'document',
        mime: 'application/zip',
        size: 12,
        path: (request as { out: string }).out.replace(/\.jpg$/, '.zip'),
      },
    }))
    const result = await call('get_media', { chat: INES, message: 'MSG00003' })
    expect(result.content).toHaveLength(1)
    expect(JSON.parse(result.content[0].text!)).toMatchObject({
      kind: 'document',
      type: 'application/zip',
      bytes: 12,
    })
    expect(path.dirname(JSON.parse(result.content[0].text!).saved)).toBe(config.downloads)
  })
})

describe('sending', () => {
  it.each(['repeated', 'distinct'])('sends 45 %s texts without waiting', async (kind) => {
    const { call, bridge } = await boot({ writable: [ROWING.jid] })
    for (let i = 0; i < 45; i++)
      expect(
        (
          await call('send_to_group', {
            group: ROWING.jid,
            text: kind === 'repeated' ? 'Boats at seven' : `Note ${i}`,
          })
        ).content[0].text,
      ).toBe(JSON.stringify({ sent: true, group: ROWING.name }))
    expect(bridge.sends()).toHaveLength(45)
  })

  it('lists only the groups whose Can write is on, even while reading is off', async () => {
    const { text } = await boot({ writable: [ROWING.jid] })
    expect(JSON.parse(await text('list_groups'))).toEqual({
      groups: [{ id: ROWING.jid, name: ROWING.name }],
    })
  })

  it('sends only to a writable group, never to a person, with the 🤖 start', async () => {
    const { call, bridge } = await boot({ writable: [ROWING.jid, ALTOS.jid] })
    expect(
      (await call('send_to_group', { group: ROWING.name, text: 'Boats at seven' })).content[0].text,
    ).toBe(JSON.stringify({ sent: true, group: ROWING.name }))
    expect(bridge.sends()).toEqual([{ group: ROWING.jid, text: '🤖 Boats at seven' }])
    for (const group of [ALLOTMENT.name, ALLOTMENT.jid, INES, 'Ines Calder'])
      expect((await call('send_to_group', { group, text: 'Hello' })).content[0].text).toBe(
        refused(REFUSALS['cannot-write']),
      )
    expect(bridge.sends()).toHaveLength(1)
  })

  it('asks for the id when two writable groups share a name', async () => {
    const { call, settings } = await boot({ writable: [ALTOS.jid] })
    settings.setWritable('120363000000000004@g.us', true)
    expect(
      (await call('send_to_group', { group: 'Choir Altos', text: 'Hello' })).content[0].text,
    ).toBe(refused(REFUSALS['two-groups']))
    expect(
      (await call('send_to_group', { group: ALTOS.jid, text: 'Hello' })).content[0].text,
    ).toContain('"sent":true')
  })

  it('sends without the 🤖 start when the person turned it off', async () => {
    const { call, bridge } = await boot({ writable: [ROWING.jid], prefix: false })
    await call('send_to_group', { group: ROWING.jid, text: 'Plain words' })
    expect(bridge.sends()[0].text).toBe('Plain words')
  })

  it('sends long text and repeats it when asked again', async () => {
    const { call, bridge } = await boot({ writable: [ROWING.jid] })
    for (let i = 0; i < 2; i++)
      expect(
        (await call('send_to_group', { group: ROWING.jid, text: '🌊'.repeat(4001) })).content[0]
          .text,
      ).toContain('"sent":true')
    expect(bridge.sends()).toHaveLength(2)
  })

  it('sends both repeated texts when two calls run at the same time', async () => {
    const { client, bridge } = await boot({ writable: [ROWING.jid] })
    let release!: () => void
    bridge.sendHeld = new Promise((resolve) => {
      release = resolve
    })
    const send = () =>
      client.callTool({
        name: 'send_to_group',
        arguments: { group: ROWING.jid, text: 'Boats at seven' },
      })
    const both = [send(), send()]
    try {
      await vi.waitFor(() => expect(bridge.sends()).toHaveLength(2))
    } finally {
      release()
    }
    for (const result of await Promise.all(both)) {
      expect(result.isError).toBeFalsy()
      expect((result.content as Array<{ text: string }>)[0].text).toBe(
        JSON.stringify({ sent: true, group: ROWING.name }),
      )
    }
    expect(bridge.sends()).toEqual(Array(2).fill({ group: ROWING.jid, text: '🤖 Boats at seven' }))
  })

  it('sends a file larger than the former 100 MiB cap', async () => {
    const { call, bridge, config } = await boot({ writable: [ROWING.jid] })
    const file = path.join(config.files, 'large.pdf')
    fs.writeFileSync(file, '%PDF-1.7\n')
    fs.truncateSync(file, 101 * 1024 * 1024)
    expect((await call('send_to_group', { group: ROWING.jid, file })).content[0].text).toBe(
      JSON.stringify({ sent: true, group: ROWING.name, file: 'large.pdf' }),
    )
    expect(bridge.sends()[0].file?.size).toBe(101 * 1024 * 1024)
  })

  it('takes a file only from the files folder, sending its path, name and size', async () => {
    const { call, bridge, config } = await boot({ writable: [ROWING.jid] })
    const inside = path.join(config.files, 'minutes.pdf')
    const bytes = Buffer.from('%PDF-1.7\nfictional minutes\n')
    fs.writeFileSync(inside, bytes)
    const reply = await call('send_to_group', { group: ROWING.jid, file: inside })
    expect(reply.content[0].text).toBe(
      JSON.stringify({ sent: true, group: ROWING.name, file: 'minutes.pdf' }),
    )
    expect(bridge.sends()[0]).toEqual({
      group: ROWING.jid,
      text: '🤖',
      file: {
        path: fs.realpathSync(inside),
        name: 'minutes.pdf',
        size: bytes.length,
      },
    })
    const outside = path.join(config.home, 'elsewhere.pdf')
    fs.writeFileSync(outside, bytes)
    for (const file of [
      outside,
      'files/minutes.pdf',
      '~/files/minutes.pdf',
      path.join(config.files, 'missing.pdf'),
    ])
      expect(
        (await call('send_to_group', { group: ROWING.jid, file, text: 'x' })).content[0].text,
      ).toBe(refused(fileRefusal(config.files)))
    fs.symlinkSync(outside, path.join(config.files, 'link.pdf'))
    expect(
      (
        await call('send_to_group', {
          group: ROWING.jid,
          file: path.join(config.files, 'link.pdf'),
          text: 'y',
        })
      ).content[0].text,
    ).toBe(refused(fileRefusal(config.files)))
    expect(
      (await call('send_to_group', { group: ROWING.jid, file: inside, text: 'c'.repeat(1001) }))
        .content[0].text,
    ).toContain('"sent":true')
    bridge.sendError = 'unsupported_media_type'
    expect(
      (await call('send_to_group', { group: ROWING.jid, file: inside, text: 'typed' })).content[0]
        .text,
    ).toBe(refused(REFUSALS['file-type']))
    expect(bridge.sends()).toHaveLength(3)
  })

  it.each([ROWING.name, ROWING.jid])(
    'rechecks Can write after preparing a file for %s',
    async (group) => {
      const { call, bridge, config, settings } = await boot({
        writable: [ROWING.jid],
      })
      const file = path.join(config.files, 'minutes.pdf')
      fs.writeFileSync(file, '%PDF-1.7\nfictional minutes\n')
      const open = localFileGuard.openGuardedFile
      const preparing = vi
        .spyOn(localFileGuard, 'openGuardedFile')
        .mockImplementationOnce((...args) => {
          const guarded = open(...args)
          settings.setWritable(ROWING.jid, false)
          return guarded
        })

      const result = await call('send_to_group', { group, file })
      expect(preparing).toHaveBeenCalledOnce()
      expect(settings.get().writable).toEqual([])
      expect(bridge.sends()).toEqual([])
      expect(result.content[0].text).toBe(refused(REFUSALS['cannot-write']))

      settings.setWritable(ROWING.jid, true)
      expect((await call('send_to_group', { group, file })).content[0].text).toBe(
        JSON.stringify({ sent: true, group: ROWING.name, file: 'minutes.pdf' }),
      )
      expect(bridge.sends()).toHaveLength(1)
    },
  )

  it('reports audio sent and the source caption error without retrying', async () => {
    const { client, bridge, config } = await boot({ writable: [ROWING.jid] })
    const file = path.join(config.files, 'meeting.mp3')
    fs.writeFileSync(file, Buffer.from('ID3\u0004fictional audio'))
    const originalCall = bridge.call.bind(bridge)
    let sendCalls = 0
    vi.spyOn(bridge, 'call').mockImplementation(async (route, body) => {
      if (route !== '/send') return originalCall(route, body)
      sendCalls++
      return {
        status: 502,
        body: {
          error: 'caption_failed',
          audioSent: true,
          captionSent: false,
          cause: 'caption transport disconnected',
        },
      }
    })
    const result = await client.callTool({
      name: 'send_to_group',
      arguments: { group: ROWING.jid, text: 'Meet at six', file },
    })
    expect(result.isError).toBe(true)
    expect(JSON.parse((result.content as Array<{ text: string }>)[0].text)).toEqual({
      audioSent: true,
      captionSent: false,
      error: 'caption transport disconnected',
      group: ROWING.name,
      file: 'meeting.mp3',
    })
    expect(sendCalls).toBe(1)
    const repeated = await client.callTool({
      name: 'send_to_group',
      arguments: { group: ROWING.jid, text: 'Meet at six', file },
    })
    expect(repeated.isError).toBe(true)
    expect(JSON.parse((repeated.content as Array<{ text: string }>)[0].text)).toMatchObject({
      audioSent: true,
      captionSent: false,
    })
    expect(sendCalls).toBe(2)
  })

  it.each([
    ['send_to_group', 'Hello', 503, 'Connection closed'],
    ['search_contacts', 'Ines', 503, 'Connection closed'],
    ['send_to_group', 'x'.repeat(4001), 502, 'server returned error 413'],
  ] as const)('preserves bridge errors from %s', async (tool, text, status, detail) => {
    const { client, bridge } = await boot({ read: true, writable: [ROWING.jid] })
    const reply = { status, body: { error: 'send_failed', detail } }
    vi.spyOn(bridge, 'call').mockResolvedValueOnce(reply)
    const args = tool === 'search_contacts' ? { query: text } : { group: ROWING.jid, text }
    expect(await client.callTool({ name: tool, arguments: args })).toEqual({
      isError: true,
      content: [{ type: 'text', text: `Error: ${JSON.stringify(reply)}` }],
    })
  })

  it('refuses sending while no phone is linked', async () => {
    const { call, bridge } = await boot({ writable: [ROWING.jid] })
    bridge.state = 'pairing'
    expect(
      (await call('send_to_group', { group: ROWING.jid, text: 'Hello' })).content[0].text,
    ).toBe(refused(REFUSALS['not-linked']))
    expect(bridge.sends()).toEqual([])
  })

  it.each(['starting', 'linked before its groups are read'])(
    'says try again, not that a ticked group is gone, while the bridge is %s',
    async (moment) => {
      const { call, text, bridge } = await boot({ writable: [ROWING.jid] })
      if (moment === 'starting') bridge.state = 'starting'
      else bridge.groupsKnown = false
      expect((await call('list_groups')).content[0].text).toBe(refused(REFUSALS.busy))
      expect(
        (await call('send_to_group', { group: ROWING.jid, text: 'Hello' })).content[0].text,
      ).toBe(refused(REFUSALS.busy))
      expect(bridge.sends()).toEqual([])
      // Reading the ticked group's chat doesn't need the group list.
      if (moment !== 'starting') expect(JSON.parse(await text('list_chats')).chats).toHaveLength(1)
    },
  )

  it('says try again, not that no phone is linked, while a linked bridge reconnects', async () => {
    const { call, bridge } = await boot({ read: true, writable: [ROWING.jid] })
    bridge.sendError = 'not_connected'
    bridge.mediaError = 'not_connected'
    expect(
      (await call('send_to_group', { group: ROWING.jid, text: 'Hello' })).content[0].text,
    ).toBe(refused(REFUSALS.busy))
    expect((await call('get_media', { chat: INES, message: 'MSG00003' })).content[0].text).toBe(
      refused(REFUSALS.busy),
    )
  })

  it('says try again, not an empty error, when a read finds the bridge restarting', async () => {
    const { call, bridge } = await boot({ read: true })
    vi.spyOn(bridge, 'call')
      .mockRejectedValueOnce(new BridgeUnavailable())
      .mockImplementationOnce(async () => {
        bridge.state = 'unlinked'
        throw new BridgeUnavailable()
      })
    expect((await call('list_chats')).content[0].text).toBe(refused(REFUSALS.busy))
    // A phone unlinked while the read was on its way is still said to be unlinked.
    expect((await call('list_chats')).content[0].text).toBe(refused(REFUSALS['not-linked']))
  })

  it('says try again, and lets the message go once the bridge is back, when no bridge program was running to take it', async () => {
    const { call, bridge } = await boot({ writable: [ROWING.jid] })
    bridge.running = false
    // Each requested send reports the unavailable bridge.
    for (let i = 0; i < 5; i++)
      expect(
        (await call('send_to_group', { group: ROWING.jid, text: `Note ${i}` })).content[0].text,
      ).toBe(refused(REFUSALS.busy))
    bridge.running = true
    for (let i = 0; i < 5; i++)
      expect(
        (await call('send_to_group', { group: ROWING.jid, text: `Note ${i}` })).content[0].text,
      ).toContain('"sent":true')
    expect(
      (await call('send_to_group', { group: ROWING.jid, text: 'Sixth' })).content[0].text,
    ).toContain('"sent":true')
    expect(bridge.sends()).toHaveLength(6)
  })

  it.each([
    ['timed out or was cut off on its way', () => Promise.reject(new BridgeUnavailable())],
    [
      'failed after the bridge took it',
      () => Promise.resolve({ status: 502, body: { error: 'send_failed', detail: 'Closed' } }),
    ],
  ] as const)('allows a fresh requested send after one %s', async (_, failed) => {
    const { call, client, bridge } = await boot({ writable: [ROWING.jid] })
    const sent = vi.spyOn(bridge, 'call').mockImplementationOnce(failed)
    const first = await client.callTool({
      name: 'send_to_group',
      arguments: { group: ROWING.jid, text: 'Note 0' },
    })
    expect(first.isError).toBe(true)
    expect(
      (await call('send_to_group', { group: ROWING.jid, text: 'Note 0' })).content[0].text,
    ).toContain('"sent":true')
    for (let i = 1; i < 5; i++)
      expect(
        (await call('send_to_group', { group: ROWING.jid, text: `Note ${i}` })).content[0].text,
      ).toContain('"sent":true')
    expect(
      (await call('send_to_group', { group: ROWING.jid, text: 'Sixth' })).content[0].text,
    ).toContain('"sent":true')
    expect(sent).toHaveBeenCalledTimes(7)
  })
})

it('binds subscription tools to MCP caller metadata and shows watchers on existing group settings', async () => {
  const { client, settings, request, bridge } = await boot({ writable: [ROWING.jid] })
  const caller = {
    workspace: 'fictional-workspace',
    conversation: 'actual-conversation',
    label: 'Rowing assistant',
  }
  const call = (name: string, args: Record<string, unknown>, context = caller) =>
    client.callTool({ name, arguments: args, _meta: { 'brocrew/conversation': context } })
  await call('subscribe_group', { group: ROWING.jid })
  expect(settings.subscriptions()).toEqual([
    expect.objectContaining({ ...caller, group: ROWING.jid, cursor: 2 }),
  ])
  const subscription = settings.subscriptions()[0]
  await call('subscribe_group', { group: ROWING.jid })
  expect(settings.subscriptions()[0].id).toBe(subscription.id)
  const view = await request('/v1/settings', adminToken)
  expect(view.body.groups.find((one: { jid: string }) => one.jid === ROWING.jid).watching).toEqual([
    'Rowing assistant',
  ])
  const spoofed = await call('subscribe_group', {
    group: ROWING.jid,
    conversation: 'other-conversation',
  })
  expect(spoofed.content).toEqual([
    { type: 'text', text: 'Error: invalid arguments: unknown argument; allowed: group' },
  ])
  const missing = await client.callTool({
    name: 'subscribe_group',
    arguments: { group: ROWING.jid },
  })
  expect(missing.content).toEqual([
    { type: 'text', text: 'Error: Subscribe from an app conversation.' },
  ])
  await call(
    'unsubscribe_group',
    { group: ROWING.jid },
    { ...caller, conversation: 'someone-else' },
  )
  expect(settings.subscriptions()).toHaveLength(1)
  bridge.state = 'unlinked'
  await call('unsubscribe_group', { group: ROWING.jid })
  expect(settings.subscriptions()).toEqual([])
})

it('uses the same workspace permissions for Configure, tools and subscriptions', async () => {
  const { client, config, url } = await boot({ read: true, writable: [ROWING.jid] })
  const first = '675a7b52-16b7-4ad1-9143-055bec14e36f'
  const second = '6928004d-769c-41f0-ac0f-9d992967a99f'
  const call = (workspace: string, name: string, args: Record<string, unknown>) =>
    client.callTool({
      name,
      arguments: args,
      _meta: { 'brocrew/conversation': { workspace, conversation: 'one', label: workspace } },
    })
  const configure = async (workspace?: string, payload?: Record<string, unknown>) => {
    const response = await fetch(url + '/v1/configuration', {
      method: payload ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${adminToken}`,
        ...(workspace ? { 'x-brocrew-workspace': workspace } : {}),
        ...(payload ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload ? { body: JSON.stringify({ payload, configRevision: 0 }) } : {}),
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  for (const workspace of [first, second]) {
    expect((await call(workspace, 'subscribe_group', { group: ROWING.jid })).isError).toBeFalsy()
  }
  await configure(first, { action: 'set-read', enabled: false })
  await configure(first, { action: 'set-group-write', group: ROWING.jid, enabled: false })
  const group = (canWrite: boolean, watching: string[]) =>
    expect.arrayContaining([expect.objectContaining({ jid: ROWING.jid, canWrite, watching })])
  expect(await configure(first)).toMatchObject({ read: false, groups: group(false, []) })
  expect(await configure(second)).toMatchObject({ read: true, groups: group(true, [second]) })
  expect(await configure()).toMatchObject({ read: true, groups: group(true, [second]) })

  const read = (workspace: string) => call(workspace, 'read_messages', { chat: INES })
  expect((await read(first)).content).toEqual([
    { type: 'text', text: refused(REFUSALS['read-off']) },
  ])
  expect((await read(second)).isError).toBeFalsy()
  const send = (workspace: string) =>
    call(workspace, 'send_to_group', { group: ROWING.jid, text: 'Fictional message' })
  expect((await send(first)).content).toEqual([
    { type: 'text', text: refused(REFUSALS['cannot-write']) },
  ])
  expect((await send(second)).isError).toBeFalsy()

  await configure(second, { action: 'set-read', enabled: true })
  await configure(undefined, { action: 'set-group-write', group: ROWING.jid, enabled: false })
  expect(await configure()).toMatchObject({ groups: group(false, [second]) })
  expect(await configure(second)).toMatchObject({ groups: group(true, [second]) })
  const reopened = createSettingsStore(config.home)
  expect(reopened.get(first)).toMatchObject({ read: false, writable: [] })
  expect(reopened.get(second)).toMatchObject({ read: true, writable: [ROWING.jid] })
  expect(reopened.subscriptions()).toEqual([expect.objectContaining({ workspace: second })])
})

it('subscribes only to readable groups and rechecks access after the head lookup', async () => {
  const { client, settings, bridge } = await boot()
  const caller = {
    workspace: 'fictional-workspace',
    conversation: 'actual-conversation',
    label: 'Assistant',
  }
  const subscribe = (group = ROWING.jid) =>
    client.callTool({
      name: 'subscribe_group',
      arguments: { group },
      _meta: { 'brocrew/conversation': caller },
    })
  expect((await subscribe()).content).toEqual([
    { type: 'text', text: refused(REFUSALS['read-off']) },
  ])
  expect(settings.subscriptions()).toEqual([])
  settings.setRead(true)
  const direct = await subscribe(INES)
  expect(JSON.stringify(direct.content)).toContain('wrong format')
  expect(settings.subscriptions()).toEqual([])
  const call = bridge.call.bind(bridge)
  vi.spyOn(bridge, 'call').mockImplementationOnce(async (route, body) => {
    const answer = await call(route, body)
    settings.setRead(false)
    return answer
  })
  expect((await subscribe()).content).toEqual([
    { type: 'text', text: JSON.stringify({ subscribed: false, group: ROWING.jid }) },
  ])
  expect(settings.subscriptions()).toEqual([])
})

it.each(['unsubscribe', 'group-off', 'read-off', 'logout', 'other-caller'] as const)(
  'does not recreate a watcher when %s occurs during the subscribe cursor read',
  async (action) => {
    const { client, settings, bridge } = await boot({ read: true })
    const caller = {
      workspace: 'fictional-workspace',
      conversation: 'actual-conversation',
      label: 'Assistant',
    }
    const call = (name: string, context = caller) =>
      client.callTool({
        name,
        arguments: { group: ROWING.jid },
        _meta: { 'brocrew/conversation': context },
      })
    const held = Promise.withResolvers<void>()
    const began = Promise.withResolvers<void>()
    const ask = bridge.call.bind(bridge)
    vi.spyOn(bridge, 'call').mockImplementationOnce(async (route, body) => {
      began.resolve()
      await held.promise
      return ask(route, body)
    })
    const subscribing = call('subscribe_group')
    await began.promise
    // Another conversation's unsubscribe must not cancel this call.
    await call('unsubscribe_group', { ...caller, conversation: 'other-conversation' })
    if (action === 'unsubscribe') await call('unsubscribe_group')
    if (action === 'group-off') settings.setWritable(ROWING.jid, false) // Global reading stays on.
    if (action === 'read-off') {
      settings.setRead(false)
      settings.setRead(true)
    }
    if (action === 'logout') settings.forgetGroups()
    held.resolve()
    const subscribed = action === 'other-caller'
    expect((await subscribing).content).toEqual([
      { type: 'text', text: JSON.stringify({ subscribed, group: ROWING.jid }) },
    ])
    expect(settings.subscriptions()).toHaveLength(subscribed ? 1 : 0)
    // A later deliberate subscribe starts fresh, rather than inheriting a cancellation tombstone.
    await call('subscribe_group')
    expect(settings.subscriptions()).toHaveLength(1)
  },
)
