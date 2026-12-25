import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A "server" for the file copies that is a folder: a stand-in `sftp` runs the batch it is given in
 * it, and can be told to die half-way through a copy (a file `dies` beside it) or to find no server
 * (`unreachable`). The real `sftp` runs in the container check
 * (apps/desktop/smoke/remote-server-container.smoke.ts).
 */
const FAKE_SFTP = `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const root = process.env.FAKE_SERVER
const flag = (name) => fs.existsSync(path.join(root, '..', name))
if (flag('unreachable')) {
  process.stderr.write('ssh: Could not resolve hostname nowhere: Name or service not known\\n')
  process.exit(255)
}
fs.appendFileSync(path.join(root, '..', 'sftp.log'), JSON.stringify(process.argv.slice(2)) + '\\n')
const words = (line) => {
  const out = []
  const re = /"((?:[^"\\\\]|\\\\.)*)"|(\\S+)/g
  let m
  while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1].replace(/\\\\(["\\\\])/g, '$1') : m[2])
  return out
}
const onServer = (p) => (path.isAbsolute(p) ? p : path.join(root, p))
const fail = (why) => {
  process.stderr.write(why + '\\n')
  process.exit(1)
}
const half = (from, to) => {
  const bytes = fs.readFileSync(from)
  fs.writeFileSync(to, bytes.subarray(0, Math.floor(bytes.length / 2)))
  fail('Connection closed')
}
const lines = fs.readFileSync(0, 'utf8').split('\\n').filter((l) => l.trim() !== '')
for (const raw of lines) {
  const ignore = raw.startsWith('-')
  const [verb, a, b] = words(ignore ? raw.slice(1) : raw)
  try {
    if (verb === 'pwd') console.log('Remote working directory: ' + root)
    else if (verb === 'mkdir') fs.mkdirSync(onServer(a))
    else if (verb === 'rm') fs.rmSync(onServer(a))
    else if (verb === 'rename') fs.renameSync(onServer(a), onServer(b))
    else if (verb === 'put') {
      if (flag('dies')) half(a, onServer(b))
      fs.copyFileSync(a, onServer(b))
    } else if (verb === 'get') {
      if (!fs.existsSync(onServer(a))) fail('File "' + a + '" not found.')
      if (fs.statSync(onServer(a)).isDirectory()) fail('download ' + a + ': not a regular file')
      if (flag('dies')) half(onServer(a), b)
      fs.copyFileSync(onServer(a), b)
    } else fail('unknown command ' + verb)
  } catch (error) {
    if (!ignore) fail(error.message)
  }
}
`

export class AFakeServer {
  readonly work = mkdtempSync(join(tmpdir(), 'rf-'))
  /** The server's home folder. */
  readonly server = join(this.work, 'home')
  /** A folder of this Mac's. */
  readonly mac = join(this.work, 'mac')
  /** The `sftp` to run, for `SshSeams.sftpProgram`. */
  readonly sftp = join(this.work, 'sftp')

  constructor() {
    mkdirSync(this.server)
    mkdirSync(this.mac)
    writeFileSync(this.sftp, FAKE_SFTP, { mode: 0o755 })
    process.env['FAKE_SERVER'] = this.server
  }

  /** Tells the stand-in to behave as `what` (`dies`, `unreachable`). */
  say(what: string): void {
    writeFileSync(join(this.work, what), '')
  }

  /** A file of this Mac's. */
  aMacFile(name: string, text: string): string {
    const path = join(this.mac, name)
    writeFileSync(path, text)
    return path
  }

  close(): void {
    delete process.env['FAKE_SERVER']
    rmSync(this.work, { recursive: true, force: true })
  }
}
