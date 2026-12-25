import { alive } from './helpers/process-alive'
import { expect, it, vi } from 'vitest'
import { once } from 'node:events'
import { spawn, type ChildProcess } from 'node:child_process'
import { watchClaudeChild } from '../src/claude/claude-child'
import { ClaudeSessionHandle } from '../src/claude'
import { AsyncQueue } from '../src/internal/async-queue'

const ON_WINDOWS = process.platform === 'win32'
const RUNS_ON = 'setInterval(() => {}, 1000)'
/** A command that started another: it prints both numbers and runs on. */
const COMMAND = `
  const other = require('node:child_process').spawn(process.execPath, ['-e', '${RUNS_ON}'], {
    stdio: 'ignore',
  })
  console.log(process.pid + ' ' + other.pid)
  ${RUNS_ON}
`

// Windows has no signal a program could ignore.
it.each(['session close', 'CLI exit', ...(ON_WINDOWS ? [] : ['ignored SIGTERM'])])(
  'ends a Claude command and what it started after %s',
  async (ending) => {
    const witness = watchClaudeChild()
    const child = witness.spawn({
      command: process.execPath,
      args: [
        '-e',
        `
        const { spawn } = require('node:child_process')
        if (${JSON.stringify(ending)} === 'ignored SIGTERM') {
          const stubborn = spawn('sh', ['-c', 'trap "" TERM; exec tail -f /dev/null'], { stdio: 'ignore' })
          console.log(stubborn.pid)
        } else
          spawn(process.execPath, ['-e', ${JSON.stringify(COMMAND)}], {
            stdio: ['ignore', 'inherit', 'ignore'],
            // On Windows Node ends its children with itself unless they are detached; Claude leaves some.
            detached: ${ON_WINDOWS},
            windowsHide: true,
          })
        process.stdin.resume()
        process.stdin.on('end', () => process.exit(0))
      `,
      ],
      cwd: process.cwd(),
      env: { ...process.env },
      signal: new AbortController().signal,
    }) as unknown as ChildProcess
    let started: number[] = []
    const unrelated = spawn(process.execPath, ['-e', RUNS_ON], { stdio: 'ignore' })
    const unrelatedExit = once(unrelated, 'exit')
    try {
      const [chunk] = await once(child.stdout!, 'data')
      started = String(chunk).trim().split(' ').map(Number)
      expect(started.map(alive)).toEqual(started.map(() => true))
      if (ending === 'CLI exit') {
        const exited = once(child, 'exit')
        child.stdin!.end()
        await exited
      }
      const handle = new ClaudeSessionHandle(new AsyncQueue(), process.cwd(), 0)
      handle.attachQuery(
        {
          interrupt: async () => undefined,
          close: () => child.stdin!.end(),
          [Symbol.asyncIterator]: async function* () {},
        },
        witness,
      )
      await handle.close()
      await handle.awaitProcessExit()
      await vi.waitFor(() => expect(started.filter(alive)).toEqual([]), { timeout: 3000 })
      expect(alive(unrelated.pid!)).toBe(true)
    } finally {
      for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL')
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      unrelated.kill('SIGTERM')
      await unrelatedExit
    }
  },
  60_000,
)
