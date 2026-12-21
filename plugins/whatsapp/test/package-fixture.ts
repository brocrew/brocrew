import { packageTestHelpers } from '../../shared/test/package-helpers.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { loadConfig } from '../src/config.js'
import { startWhatsApp } from '../src/app.js'
import { silentLogger } from '../src/logger.js'
import { createSettingsStore } from '../src/settings.js'
import { FakeBridge } from './fakes.js'

const { cleanup, temporary, requestFor, connectClient } = packageTestHelpers('fictional-whatsapp-')
afterEach(async () => {
  vi.restoreAllMocks()
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
export const mcpToken = 'fictional-mcp-'.repeat(8)
export const adminToken = 'fictional-person-'.repeat(8)
export function configured() {
  const home = temporary()
  const authPath = path.join(home, 'fixture-auth.json')
  fs.writeFileSync(authPath, JSON.stringify({ mcpToken, adminToken }), { mode: 0o600 })
  return loadConfig({ BROCREW_WHATSAPP_DATA: home, BROCREW_WHATSAPP_AUTH: authPath })
}
export async function boot(
  options: { read?: boolean; writable?: string[]; prefix?: boolean } = {},
) {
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
