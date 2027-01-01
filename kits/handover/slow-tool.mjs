// A made-up tool server whose tool answers after the seconds it is asked for, and which writes down every call. A test aid, not product code.
// usage: node slow-tool.mjs <port> <log file>
import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'
const [port, log] = process.argv.slice(2), note = (line) => appendFileSync(log, `${JSON.stringify({ at: Date.now(), ...line })}\n`)
const TOOL = { name: 'wait', description: 'Answers after some seconds.', inputSchema: { type: 'object', properties: { seconds: { type: 'number' }, id: { type: 'string' } }, required: ['seconds', 'id'] }, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }
createServer((req, res) => {
  let body = ''; req.on('data', (d) => (body += d)); req.on('end', async () => {
    if (req.method !== 'POST') return void res.writeHead(405).end()
    let asked; try { asked = JSON.parse(body) } catch { return void res.writeHead(400).end() }
    if (asked.id === undefined) return void res.writeHead(202).end()
    const answer = (result) => { if (res.destroyed || res.writableEnded) return false; res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: asked.id, result })); return true }
    if (asked.method === 'initialize') return void answer({ protocolVersion: asked.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'slow', version: '1' } })
    if (asked.method === 'tools/list') return void answer({ tools: [TOOL] })
    if (asked.method !== 'tools/call') return void answer({})
    const { seconds, id } = asked.params.arguments; note({ call: id, seconds }); let left = false; res.on('close', () => { if (!res.writableEnded) { left = true; note({ left: id }) } })
    await new Promise((done) => setTimeout(done, seconds * 1000)); note({ answered: id, heard: answer({ content: [{ type: 'text', text: `Real answer of ${id}.` }] }) && !left })
  })
}).listen(Number(port), '127.0.0.1')
