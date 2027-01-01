// Stands before ssh: passes everything on, and once, when the file says so, spoils the middle of the first long line from the server.
import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
const flag = process.argv[2], child = spawn('/usr/bin/ssh', process.argv.slice(3), { stdio: ['inherit', 'pipe', 'inherit'] })
let inLine = 0
child.stdout.on('data', (chunk) => {
  const end = chunk.lastIndexOf(10); inLine = end === -1 ? inLine + chunk.length : chunk.length - end - 1
  if (inLine > 60000 && existsSync(flag)) { rmSync(flag); chunk.fill('"', chunk.length - 40, chunk.length - 20) }
  if (!process.stdout.write(chunk)) { child.stdout.pause(); process.stdout.once('drain', () => child.stdout.resume()) }
})
process.stdout.on('error', () => child.kill())
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal))
child.on('close', (code, signal) => { process.exitCode = code ?? 255; if (signal) process.exitCode = 255 })
