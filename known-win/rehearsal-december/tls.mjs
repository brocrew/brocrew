// Answers the check of a new key in place of the provider, on this throwaway machine: node tls.mjs <key> <certificate>
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
createServer({ key: readFileSync(process.argv[2]), cert: readFileSync(process.argv[3]) }, (q, r) => { console.log('TLS', q.method, q.url); r.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[]}') }).listen(443, '127.0.0.1', () => console.log('TLS listens'))
