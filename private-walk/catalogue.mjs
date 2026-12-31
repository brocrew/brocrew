import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:https'
import { basename, join } from 'node:path'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
  process.exit(9)
}

const [release, keyFile, certFile] = process.argv.slice(2)
const entry = JSON.parse(readFileSync(join(release, 'plugin-list-entry.json'), 'utf8'))
const catalogue = Buffer.from(JSON.stringify({ format: 2, entries: [entry] }))
const packages = new Map()
for (const target of entry.targets) {
  const archive = new URL(target.url)
  const manifest = archive.pathname.replace(/\.tar\.gz$/, '.json')
  packages.set(archive.pathname, readFileSync(join(release, basename(archive.pathname))))
  const standalone = join(release, basename(manifest))
  const packaged = join(release, basename(manifest, '.json'), 'package', 'plugin.json')
  const bytes = readFileSync(existsSync(standalone) ? standalone : packaged)
  if (createHash('sha256').update(bytes).digest('hex') !== target.manifestSha256) {
    throw new Error(`The manifest does not match the test catalogue for ${target.os}.`)
  }
  packages.set(manifest, bytes)
}

createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (request, response) => {
  const path = request.url?.split('?')[0]
  const bytes = path?.endsWith('/catalogue-v2.json') ? catalogue : packages.get(path)
  const type = path?.endsWith('.json') ? 'application/json' : 'application/octet-stream'
  console.log(request.method, path, bytes === undefined ? 404 : 200)
  if (bytes === undefined) return response.writeHead(404).end()
  response.writeHead(200, { 'content-type': type, 'content-length': bytes.length }).end(bytes)
}).listen(443, '127.0.0.1', () => console.log('catalogue ready'))
