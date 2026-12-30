import { spawn, spawnSync } from 'node:child_process'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
  process.exit(9)
}

const [seconds, ...args] = process.argv.slice(2)
const child = spawn(process.execPath, args, { stdio: 'inherit', windowsHide: true })
const limit = Number(seconds)
if (!Number.isSafeInteger(limit) || limit < 1 || !child.pid) process.exit(9)
let timedOut = false

const timer = setTimeout(() => {
  timedOut = true
  console.error(`The walk driver did not finish within ${limit} seconds.`)
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  }
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
}, limit * 1000)

child.on('exit', (code) => {
  clearTimeout(timer)
  process.exit(timedOut ? 124 : code ?? 1)
})
