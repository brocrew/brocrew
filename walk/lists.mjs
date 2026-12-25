// Serves the public plugin list on this throwaway machine only: today's, then the one with the new Chrome once the flag file is there.
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:https'
const [dir, flag] = process.argv.slice(2)
createServer({ key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) }, (q, r) => {
  const n = q.url.split('?')[0].split('/plugins/')[1], fresh = existsSync(flag)
  console.log('LIST asked for', n, fresh ? 'new' : 'old')
  const file = n === 'catalogue-v2.json' ? (fresh ? 'new-v2.json' : 'old-v2.json') : n === 'catalogue.json' ? 'old-v1.json' : null
  if (!file) { r.statusCode = 404; return r.end() }
  r.setHeader('content-type', 'text/plain; charset=utf-8'); r.end(readFileSync(`${dir}/${file}`))
}).listen(443, '127.0.0.1', () => console.log('LIST ready'))
