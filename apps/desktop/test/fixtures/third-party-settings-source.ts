/** A made-up plugin server: one tool and its own settings, both named by the release it ships in. */
export const lanternServerSource = (release: {
  version: string
  tool: string
  defaults: Record<string, string | number>
}) => String.raw`
import { createServer } from 'node:http'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const release = ${JSON.stringify(release)}
const kept = join(process.env.BROCREW_FICTIONAL_LANTERN_DATA, 'settings.json')
const auth = JSON.parse(readFileSync(process.env.BROCREW_FICTIONAL_LANTERN_AUTH, 'utf8'))
const settings = () => ({
  ...release.defaults,
  ...(existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : {}),
})
const replies = {
  initialize: (params) => ({
    protocolVersion: params.protocolVersion,
    serverInfo: { name: 'fictional-lantern', version: release.version },
    capabilities: { tools: {} },
  }),
  'tools/list': () => ({
    tools: [{ name: release.tool, description: 'A fictional lantern.', inputSchema: { type: 'object' } }],
  }),
  'tools/call': () => ({ content: [{ type: 'text', text: release.tool + ' ' + release.version }] }),
}
const server = createServer((req, res) => {
  const token = req.url === '/mcp' ? auth.mcpToken : auth.adminToken
  if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end()
  res.setHeader('content-type', 'application/json')
  if (req.url === '/healthz') return res.end(JSON.stringify({ ok: true, version: release.version }))
  if (req.url === '/admin/configuration' && req.method === 'GET')
    return res.end(JSON.stringify(settings()))
  if (req.url !== '/mcp' && req.url !== '/admin/configuration') return res.writeHead(404).end()
  if (req.method !== 'POST') return res.writeHead(405).end()
  let body = ''
  req.on('data', (chunk) => {
    body += chunk
  })
  req.on('end', () => {
    const packet = JSON.parse(body)
    if (req.url === '/admin/configuration') {
      writeFileSync(kept, JSON.stringify(packet.payload))
      return res.end(JSON.stringify({ applied: true }))
    }
    if (packet.id === undefined) return res.writeHead(202).end()
    res.end(JSON.stringify({ jsonrpc: '2.0', id: packet.id, result: replies[packet.method](packet.params) }))
  })
})
server.listen(0, '127.0.0.1', () => {
  process.send({
    channel: 'brocrew-plugin-node:v1',
    runId: process.env.BROCREW_PLUGIN_RUN_ID,
    type: 'listening',
    port: server.address().port,
  })
})
`
