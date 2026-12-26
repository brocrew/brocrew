// Test proxy: GitHub passes, everything else is refused. The plugin lists are replaced by
// override-v1.json / override-v2.json when those exist. api.elevenlabs.io is a made-up stand-in.
import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import tls from 'node:tls'; import fs from 'node:fs'
const D = process.argv[2] + '/'
const log = (s) => fs.appendFileSync(D + 'proxy.log', new Date().toISOString() + ' ' + s + '\n')
const key = fs.readFileSync(D + 'leaf.key'), cert = fs.readFileSync(D + 'leaf.crt')
const inner = http.createServer((req, res) => {
  const host = req.headers.host.split(':')[0]
  log(`TLS ${req.method} ${host}${req.url.split('?')[0]}`)
  if (host === 'api.elevenlabs.io') {
    const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    const voice = (id, name) => ({ voice_id: id, name, category: 'premade', labels: {}, preview_url: null })
    if (req.url.includes('/voices')) return send({ voices: [voice('madeUpVoiceAlpha0001', 'Alpha (made up)'), voice('madeUpVoiceBravo0002', 'Bravo (made up)')], has_more: false, total_count: 2, next_page_token: null })
    if (req.url.includes('/user')) return send({ subscription: { tier: 'free', character_count: 0, character_limit: 10000 } })
    return send({})
  }
  const m = /\/plugins\/catalogue(-v2)?\.json$/.exec(req.url.split('?')[0])
  const over = m && D + (m[1] ? 'override-v2.json' : 'override-v1.json')
  if (over && fs.existsSync(over)) { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(fs.readFileSync(over)) }
  const up = https.request({ host, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
  up.on('error', () => { res.writeHead(502); res.end() }); req.pipe(up)
})
const server = http.createServer((req, res) => { log('REFUSED plain'); res.writeHead(403); res.end() })
server.on('connect', (req, sock, head) => {
  sock.on('error', () => {})
  const [host, port] = req.url.split(':')
  if (host === 'raw.githubusercontent.com' || host === 'api.elevenlabs.io') {
    sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    const t = new tls.TLSSocket(sock, { isServer: true, key, cert, ALPNProtocols: ['http/1.1'] }); t.on('error', () => {}); return inner.emit('connection', t)
  }
  if (host === 'github.com' || host.endsWith('.githubusercontent.com') || host === 'api.github.com') {
    log('TUNNEL ' + req.url)
    const up = net.connect(Number(port), host, () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up) })
    up.on('error', () => sock.destroy()); return
  }
  log('REFUSED ' + req.url); sock.end('HTTP/1.1 403 Forbidden\r\n\r\n')
})
server.listen(19461, '127.0.0.1', () => log('listening'))
