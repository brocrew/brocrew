import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [receipt, ...args] = process.argv.slice(2)
const ssh = spawn('/usr/bin/ssh', args, { stdio: ['pipe', 'pipe', 'inherit'] })
const decode = (line) => {
  try { return JSON.parse(line) } catch { return null }
}
let request
const input = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
const output = createInterface({ input: ssh.stdout, crlfDelay: Infinity, terminal: false })
input.on('line', (line) => {
  const message = decode(line)
  const text = message?.op === 'turn.call' && message.args?.method === 'send' && message.args.args?.[0]
  const marker = typeof text === 'string' && /\bWalk (claude|codex)-ambiguous-delivery DO64\(/.exec(text)
  if (marker && request === undefined) {
    request = { id: message.id, token: message.args.args[2], provider: marker[1] }
  }
  if (!ssh.stdin.destroyed) ssh.stdin.write(line + '\n')
})
output.on('line', (line) => {
  if (!request) {
    process.stdout.write(line + '\n')
    return
  }
  if (request.cut) return
  const message = decode(line)
  const ack = message?.args?.accepted === request.token || (message?.id === request.id && message?.ok === true)
  if (ack) {
    request.cut = true
    appendFileSync(receipt, JSON.stringify({ provider: request.provider, serverAccepted: true, at: Date.now() }) + '\n')
    ssh.kill()
  } else if (message?.id === request.id && message?.ok === false) {
    request = undefined
    process.stdout.write(line + '\n')
  }
})
ssh.stdin.on('error', () => {})
input.on('close', () => ssh.stdin.end())
process.on('SIGTERM', () => ssh.kill())
ssh.once('close', (code) => {
  input.close()
  process.stdin.unref?.()
  process.exitCode = request?.cut ? 255 : (code ?? 255)
})
