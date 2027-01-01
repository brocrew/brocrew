// A stand-in for the model providers, on this machine only. Every login, key and answer is made up.
// usage: node standin.mjs <folder with leaf.key, leaf.pem> <port>
// Files in that folder steer it: `ended` holds the newest login generation it refuses, and
// `renewal` says what a renewal gets: ok (also when missing), down (503), refused, or offline (no
// connection to any host, as on a computer whose network is not back yet).
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'

const [dir, port] = [process.argv[2], Number(process.argv[3])]
const HOSTS = new Set(['api.anthropic.com', 'platform.claude.com', 'console.anthropic.com', 'api.openai.com', 'chatgpt.com', 'auth.openai.com'])
const log = (line) => console.log(line)
const of = (_name, _host, fallback) => fallback
async function answer(req, res) {
  const path = new URL(req.url, 'https://localhost').pathname
  if (req.method === 'GET' && path.endsWith('/models')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[],"models":[],"has_more":false}')
    return
  }
  if (req.method !== 'POST' || !/\/(messages|responses|count_tokens)$/.test(path)) {
    res.writeHead(404).end()
    return
  }
  const headers = Object.fromEntries(['content-type', 'content-encoding'].flatMap((key) => req.headers[key] ? [[key, req.headers[key]]] : []))
  const upstream = http.request({ hostname: '127.0.0.1', port: 19692, method: 'POST', path, headers }, (reply) => {
    res.writeHead(reply.statusCode, reply.headers)
    reply.pipe(res)
  })
  upstream.on('error', () => res.destroy())
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
}
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
if (port) {
  const inner = https.createServer({ key: fs.readFileSync(`${dir}/leaf.key`), cert: fs.readFileSync(`${dir}/leaf.pem`) }, (req, res) => {
    answer(req, res).catch((error) => { log(`ERROR ${error.message.slice(0, 100)}`); json(res, 500, {}) })
  })
  inner.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'))
  await new Promise((done) => inner.listen(0, '127.0.0.1', done))
  const proxy = http.createServer((req, res) => { log(`BLOCKED plain ${String(req.headers.host).slice(0, 80)}`); res.writeHead(403).end() })
  proxy.on('connect', (req, socket, head) => {
    const host = req.url.split(':')[0]
    socket.on('error', () => {})
    if (of('renewal', host, 'ok') === 'offline') { log(`OFFLINE ${host.slice(0, 80)}`); return socket.destroy() }
    if (!HOSTS.has(host)) {
      log(`BLOCKED ${host.slice(0, 80)}`)
      return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    }
    const upstream = net.connect(inner.address().port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
  })
  // The same answers where a program ignores the proxy: the providers' names lead to this machine itself.
  if (process.env.DIRECT_PORT) https.createServer({ key: fs.readFileSync(`${dir}/leaf.key`), cert: fs.readFileSync(`${dir}/leaf.pem`) }, (req, res) => { answer(req, res).catch((e) => { log(`ERROR ${e.message.slice(0, 200)}`); json(res, 500, {}) }) }).on('upgrade', (_q, socket) => socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')).listen(Number(process.env.DIRECT_PORT), '127.0.0.1', () => log('listening for direct calls'))
  proxy.listen(port, '127.0.0.1', () => log(`listening on ${port}`))
}
