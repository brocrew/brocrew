import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BridgeNotRunning, BridgeUnavailable, startBridge, type Bridge } from '../src/bridge.js'
import { loadConfig } from '../src/config.js'
import { silentLogger } from '../src/logger.js'
import { createSettingsStore } from '../src/settings.js'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
  vi.restoreAllMocks()
})

/** A stand-in for the Go program: it reads its configuration line, serves /status and /unlink, and records what it was given. */
const FAKE = `#!${process.execPath}
const http = require('node:http'), fs = require('node:fs'), path = require('node:path')
let line = '', started = false, dataDir = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  line += chunk
  if (started || !line.includes('\\n')) return
  started = true
  const cfg = JSON.parse(line.slice(0, line.indexOf('\\n')))
  dataDir = cfg.dataDir
  const runFile = path.join(cfg.dataDir, 'fake-run.json')
  fs.writeFileSync(runFile + '.tmp', JSON.stringify({
    pid: process.pid, cwd: process.cwd(), env: Object.keys(process.env).sort(), config: cfg,
  }))
  fs.renameSync(runFile + '.tmp', runFile)
  fs.writeFileSync(path.join(cfg.dataDir, 'session.db'), 'fictional session')
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + cfg.token) { res.writeHead(401); res.end('{}'); return }
    res.writeHead(200, { 'content-type': 'application/json' })
    if (req.url === '/unlink') {
      fs.appendFileSync(path.join(cfg.dataDir, '..', 'fake-log-outs'), process.pid + '\\n')
      const confirmed = !fs.existsSync(path.join(cfg.dataDir, 'fake-unconfirmed'))
      const finish = () => {
        if (fs.existsSync(path.join(cfg.dataDir, 'fake-hold-unlink'))) { setTimeout(finish, 20); return }
        res.end(JSON.stringify({ ok: true, confirmed })); setTimeout(() => process.exit(3), 20)
      }
      setTimeout(finish, 300)
      return
    }
    if (req.url === '/pair') {
      fs.appendFileSync(path.join(cfg.dataDir, '..', 'fake-pairs'), process.pid + '\\n')
      res.end(JSON.stringify({ state: 'pairing', expired: false, account: '' }))
      return
    }
    if (req.url === '/groups') {
      if (fs.existsSync(path.join(cfg.dataDir, 'fake-groups-fail'))) { fs.appendFileSync(path.join(cfg.dataDir, 'fake-refused'), 'x'); const seen = path.join(cfg.dataDir, 'fake-seen-before'); res.end(JSON.stringify({ groups: fs.existsSync(seen) ? [{ jid: '120363000000000002@g.us', name: 'Birch Club' }] : [], failed: 'whatsapp_429' })); return }
      let body = ''
      req.on('data', (chunk) => body += chunk)
      req.on('end', () => {
        fs.appendFileSync(path.join(cfg.dataDir, 'fake-groups'), body + '\\n')
        const give = () => {
          if (fs.existsSync(path.join(cfg.dataDir, 'fake-hold-groups'))) { setTimeout(give, 20); return }
          res.end(JSON.stringify({ groups: [{ jid: '120363000000000001@g.us', name: 'ATLAS Team' }] }))
        }
        give()
      })
      return
    }
    if (req.url === '/message-event') {
      process.stdout.write(JSON.stringify({ messagesChanged: true }) + '\\n')
      res.end('{}'); return
    }
    if (req.url === '/send') {
      // A send the phone never confirms: recorded as it arrives, and never answered.
      fs.appendFileSync(path.join(cfg.dataDir, 'fake-sends'), process.pid + '\\n')
      if (fs.existsSync(path.join(cfg.dataDir, 'fake-half-answer'))) { res.write('{"ki'); setTimeout(() => process.exit(3), 50) }
      return
    }
    const linked = fs.existsSync(path.join(cfg.dataDir, 'fake-linked'))
    const connecting = fs.existsSync(path.join(cfg.dataDir, 'fake-connecting'))
    res.end(JSON.stringify({ state: connecting ? 'connecting' : linked ? 'linked' : 'unlinked', expired: false, account: '' }))
  })
  server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ listening: server.address().port }) + '\\n'))
})
process.stdin.on('end', () => process.exit(dataDir && fs.existsSync(path.join(dataDir, 'fake-phone-logout-on-close')) ? 3 : 0))
`

const HELD_ANNOUNCEMENT = FAKE.replace(
  "  server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ listening: server.address().port }) + '\\n'))",
  `  const waiting = setInterval(() => {
    if (!fs.existsSync(path.join(cfg.dataDir, 'fake-announce'))) return
    clearInterval(waiting)
    server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ listening: server.address().port }) + '\\n'))
  }, 20)`,
)

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await delay(20)
  }
}

function setup(program = FAKE, built = program) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-whatsapp-bridge-'))
  cleanup.push(() => removeTempHome(home))
  const authPath = path.join(home, 'fixture-auth.json')
  fs.writeFileSync(
    authPath,
    JSON.stringify({
      mcpToken: 'fictional-mcp-'.repeat(8),
      adminToken: 'fictional-person-'.repeat(8),
    }),
    { mode: 0o600 },
  )
  const config = loadConfig({ BROCREW_WHATSAPP_DATA: home, BROCREW_WHATSAPP_AUTH: authPath })
  const settings = createSettingsStore(config.home)
  const packaged = path.join(home, 'package-whatsapp-bridge')
  fs.writeFileSync(packaged, program, { mode: 0o400 })
  let unlinked = 0
  const begin = (): Bridge => {
    const started = startBridge({
      config,
      program: packaged,
      sha256: createHash('sha256').update(built).digest('hex'),
      logger: silentLogger,
      onUnlinked: () => {
        unlinked++
        settings.forgetGroups()
      },
      pollMs: 50,
    })
    cleanup.push(() => started.close())
    return started
  }
  const bridge = begin()
  const run = () => {
    const file = path.join(config.bridgeData, 'fake-run.json')
    return fs.existsSync(file)
      ? (JSON.parse(fs.readFileSync(file, 'utf8')) as {
          pid: number
          cwd: string
          env: string[]
          config: Record<string, string>
        })
      : null
  }
  return { config, settings, bridge, begin, run, unlinked: () => unlinked }
}

describe('the bridge program', () => {
  it('announces stored-message changes through the existing bridge stdout channel', async () => {
    const { bridge } = setup()
    await until(() => bridge.status().state !== 'starting')
    const notified = vi.fn()
    const detach = bridge.onMessages(notified)
    await bridge.call('/message-event', {}, {})
    await vi.waitFor(() => expect(notified).toHaveBeenCalledOnce())
    detach()
    await bridge.call('/message-event', {}, {})
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(notified).toHaveBeenCalledOnce()
  })

  it('accepts a late port announcement from the original bridge', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { bridge, config, run } = setup(HELD_ANNOUNCEMENT)
      await until(() => run() !== null)
      const firstPid = run()!.pid
      expect(bridge.status().state).toBe('starting')
      await vi.advanceTimersByTimeAsync(30_001)
      fs.writeFileSync(path.join(config.bridgeData, 'fake-announce'), '')
      await until(() => bridge.status().state !== 'starting')
      expect(bridge.status().state).toBe('unlinked')
      expect(run()!.pid).toBe(firstPid)
    } finally {
      vi.useRealTimers()
    }
  })

  it('finishes an explicit logout when the original bridge never announces a port', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    try {
      const { bridge, config, run, unlinked } = setup(HELD_ANNOUNCEMENT)
      await until(() => run() !== null)
      const pid = run()!.pid
      const marker = path.join(config.home, 'log-out.pending')
      const messages = path.join(config.bridgeData, 'messages.db')
      fs.writeFileSync(messages, 'older fictional messages')

      await vi.advanceTimersByTimeAsync(10_000)
      const done = bridge.unlink()
      expect(bridge.status().state).toBe('unlinked')
      expect(fs.existsSync(marker)).toBe(true)
      await vi.advanceTimersByTimeAsync(19_999)
      expect(fs.existsSync(messages)).toBe(true)

      await vi.advanceTimersByTimeAsync(1)
      // Poll the actual child exit without advancing the process's startup clock.
      const deadline = performance.now() + 1000
      while (unlinked() === 0 && performance.now() < deadline) await delay(20)
      expect(unlinked()).toBe(1)
      await done
      expect(() => process.kill(pid, 0)).toThrow()
      expect(fs.existsSync(marker)).toBe(false)
      expect(fs.existsSync(messages)).toBe(false)
      expect(bridge.status().removeOnPhone).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('runs the local program even when its bytes differ from the build digest', async () => {
    const { bridge, config, run } = setup(FAKE, FAKE + '// another build\n')
    await until(() => bridge.status().state !== 'starting')
    expect(bridge.status().state).toBe('unlinked')
    expect(run()).not.toBeNull()
    const [copy] = fs.readdirSync(config.bin)
    expect(fs.readFileSync(path.join(config.bin, copy), 'utf8')).toBe(FAKE)
  })

  it('refreshes from the bridge even while the cached groups are fresh', async () => {
    const { bridge, config } = setup()
    await until(() => bridge.status().state === 'unlinked')
    await expect(bridge.refreshGroups()).rejects.toThrow()
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    await until(() => bridge.groups().length === 1)
    await bridge.refreshGroups()
    await bridge.refreshGroups()
    const requests = fs
      .readFileSync(path.join(config.bridgeData, 'fake-groups'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(requests.slice(-2)).toEqual([{ refresh: true }, { refresh: true }])
    expect(bridge.groups()).toEqual([{ jid: '120363000000000001@g.us', name: 'ATLAS Team' }])
    fs.writeFileSync(path.join(config.bridgeData, 'fake-groups-fail'), '')
    const failing = bridge.refreshGroups()
    // A second press while the first is under way asks WhatsApp nothing more.
    expect(bridge.refreshGroups()).toBe(failing)
    expect(bridge.groupsReading()).toEqual({ refreshing: true, groupsFailed: false })
    await expect(failing).rejects.toThrow()
    expect(bridge.groupsReading()).toEqual({ refreshing: false, groupsFailed: true })
    expect(bridge.groups()).toEqual([{ jid: '120363000000000001@g.us', name: 'ATLAS Team' }])
    fs.rmSync(path.join(config.bridgeData, 'fake-groups-fail'))
    await bridge.refreshGroups()
    expect(bridge.groupsReading()).toEqual({ refreshing: false, groupsFailed: false })
  })

  it('keeps a list that comes while the phone reconnects, and says so when it has to drop one', async () => {
    const { bridge, config } = setup()
    const mark = (name: string) => path.join(config.bridgeData, name)
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(mark('fake-linked'), '')
    await until(() => bridge.groupsRead())
    fs.writeFileSync(mark('fake-hold-groups'), '')
    const reconnecting = bridge.refreshGroups()
    fs.writeFileSync(mark('fake-connecting'), '')
    await until(() => bridge.status().state === 'connecting')
    fs.rmSync(mark('fake-hold-groups'))
    await reconnecting
    expect(bridge.groupsReading()).toEqual({ refreshing: false, groupsFailed: false })
    // Asked while the phone isn't connected, WhatsApp gives nothing, and the page has to say so.
    await expect(bridge.refreshGroups()).rejects.toThrow()
    expect(bridge.groupsReading()).toEqual({ refreshing: false, groupsFailed: true })
    // Once the account is gone its list is too, and so is the word about it.
    fs.rmSync(mark('fake-linked'))
    fs.rmSync(mark('fake-connecting'))
    await until(() => !bridge.groupsReading().groupsFailed)
    expect(bridge.groups()).toEqual([])
  })

  it('has the groups seen before a restart while WhatsApp refuses, and says they may be old', async () => {
    const { bridge, config } = setup()
    const mark = (name: string) => path.join(config.bridgeData, name)
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(mark('fake-groups-fail'), '')
    fs.writeFileSync(mark('fake-seen-before'), '')
    fs.writeFileSync(mark('fake-linked'), '')
    await until(() => bridge.groupsRead())
    expect(bridge.groups()).toEqual([{ jid: '120363000000000002@g.us', name: 'Birch Club' }])
    expect(bridge.groupsReading()).toEqual({ refreshing: false, groupsFailed: true })
  })

  it('asks no more often after WhatsApp refused, and logs the reason once', async () => {
    const warn = vi.spyOn(silentLogger, 'warn')
    const { bridge, config } = setup()
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-groups-fail'), '')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    await until(() => warn.mock.calls.length > 0)
    // Ten more looks at the bridge, 50 ms apart.
    await delay(500)
    expect(fs.readFileSync(path.join(config.bridgeData, 'fake-refused'), 'utf8')).toBe('x')
    await expect(bridge.refreshGroups()).rejects.toThrow()
    expect(fs.readFileSync(path.join(config.bridgeData, 'fake-refused'), 'utf8')).toBe('xx')
    expect(warn.mock.calls).toEqual([['groups not read', { reason: 'whatsapp_429' }]])
    // No list at all: the groups are unknown, so agents are told to try again, not that there are none.
    expect(bridge.groupsRead()).toBe(false)
    warn.mockRestore()
  })

  it('runs an executable copy, with its folders and a fresh token on standard input only', async () => {
    const { bridge, config, run } = setup()
    await until(() => bridge.status().state === 'unlinked')
    const [copy] = fs.readdirSync(config.bin)
    expect(copy).toMatch(/^whatsapp-bridge-[0-9a-f]{16}$/)
    expect(fs.statSync(path.join(config.bin, copy)).mode & 0o100).toBe(0o100)
    const started = run()!
    expect(started.cwd).toBe(fs.realpathSync(config.bridgeData))
    // macOS adds __CF_USER_TEXT_ENCODING inside every process it starts; the server passes only these.
    expect(started.env.filter((name) => name !== '__CF_USER_TEXT_ENCODING')).toEqual([
      'HOME',
      'LC_ALL',
      'PATH',
      'TMPDIR',
    ])
    expect(started.config).toEqual({
      dataDir: config.bridgeData,
      filesDir: config.files,
      downloadsDir: config.downloads,
      scratchDir: config.scratch,
      token: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
  })

  it('after Log out, reads not linked at once, deletes the session and starts afresh with a new token', async () => {
    const { bridge, config, run, unlinked } = setup()
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    fs.writeFileSync(
      path.join(config.downloads, '0123456789abcdef_MSG00003.jpg'),
      'fictional photo',
    )
    fs.writeFileSync(path.join(config.scratch, 'upload-fictional'), 'fictional upload')
    await until(() => bridge.status().state === 'linked')
    const first = run()!
    const done = bridge.unlink()
    const seen = new Set<string>()
    await until(() => {
      seen.add(bridge.status().state)
      return unlinked() === 1 && run() !== null && run()!.pid !== first.pid
    })
    for (let i = 0; i < 5; i++) {
      seen.add(bridge.status().state)
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    expect([...seen]).toEqual(['unlinked'])
    expect(bridge.groups()).toEqual([])
    expect(bridge.status().removeOnPhone).toBe(false)
    await done
    expect(fs.readdirSync(config.downloads)).toEqual([])
    expect(fs.readdirSync(config.scratch)).toEqual([])
    expect(fs.existsSync(path.join(config.home, 'log-out.pending'))).toBe(false)
    expect(run()!.config.token).not.toBe(first.config.token)
    expect(fs.readFileSync(path.join(config.bridgeData, 'session.db'), 'utf8')).toBe(
      'fictional session',
    )
    expect(fs.statSync(config.bridgeData).mode & 0o777).toBe(0o700)
  })

  it('asks the person to remove the device on the phone only when WhatsApp did not confirm it, until the next link', async () => {
    const { bridge, config, run, unlinked } = setup()
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-unconfirmed'), '')
    await until(() => bridge.status().state === 'linked')
    const first = run()!
    bridge.unlink()
    expect(bridge.status().removeOnPhone).toBe(false)
    await until(() => unlinked() === 1 && run() !== null && run()!.pid !== first.pid)
    await until(() => bridge.status().state === 'unlinked')
    expect(bridge.status()).toMatchObject({ state: 'unlinked', removeOnPhone: true })
    // The restarted bridge takes a moment to listen; the person's next Link a phone starts a new link.
    let linking = false
    for (const end = Date.now() + 10_000; !linking && Date.now() < end;) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      linking = await bridge.pair()
    }
    expect(linking).toBe(true)
    expect(bridge.status().removeOnPhone).toBe(false)
  })

  it('finishes at the next start a Log out the app quit during: WhatsApp first, then the wipe', async () => {
    const { bridge, begin, config, run, unlinked } = setup()
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    fs.writeFileSync(path.join(config.bridgeData, 'messages.db'), 'fictional messages')
    fs.writeFileSync(
      path.join(config.downloads, '0123456789abcdef_MSG00003.jpg'),
      'fictional photo',
    )
    await until(() => bridge.status().state === 'linked')
    void bridge.unlink()
    // The app quits while the bridge is still logging out: nothing is wiped yet.
    await until(() => fs.existsSync(path.join(config.home, 'fake-log-outs')))
    await bridge.close()
    expect(unlinked()).toBe(0)
    expect(fs.existsSync(path.join(config.bridgeData, 'messages.db'))).toBe(true)
    const next = begin()
    expect(next.status().state).toBe('unlinked')
    await until(() => unlinked() === 1)
    expect(
      fs.readFileSync(path.join(config.home, 'fake-log-outs'), 'utf8').trim().split('\n'),
    ).toHaveLength(2)
    expect(fs.existsSync(path.join(config.bridgeData, 'messages.db'))).toBe(false)
    expect(fs.readdirSync(config.downloads)).toEqual([])
    expect(fs.existsSync(path.join(config.home, 'log-out.pending'))).toBe(false)
    await until(() => run() !== null && next.status().state === 'unlinked')
  })

  it('restarts a bridge that stops, and stops it when the server closes', async () => {
    const { bridge, run, unlinked } = setup()
    await until(() => bridge.status().state === 'unlinked')
    const first = run()!
    process.kill(first.pid, 'SIGKILL')
    await until(() => bridge.status().state === 'unavailable')
    await until(() => run()!.pid !== first.pid && bridge.status().state === 'unlinked')
    expect(unlinked()).toBe(0)
    const second = run()!.pid
    await bridge.close()
    expect(() => process.kill(second, 0)).toThrow()
  })

  it('says a call never reached the bridge only when no bridge program was running to take it', async () => {
    const { bridge, config, run } = setup()
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    await until(() => bridge.groupsRead())
    const arrived = path.join(config.bridgeData, 'fake-sends')
    const reached = () =>
      fs.existsSync(arrived) ? fs.readFileSync(arrived, 'utf8').trim().split('\n').length : 0
    const send = (timeoutMs: number) =>
      bridge
        .call('/send', { group: '120363000000000001@g.us', text: 'Fictional note' }, { timeoutMs })
        .then(
          () => null,
          (error: unknown) => error,
        )
    const timedOut = await send(500)
    const cutOff = send(10_000)
    await until(() => reached() === 2)
    process.kill(run()!.pid, 'SIGKILL')
    // Both reached the bridge, so neither is said to have found none.
    for (const failed of [timedOut, await cutOff]) {
      expect(failed).toBeInstanceOf(BridgeUnavailable)
      expect(failed).not.toBeInstanceOf(BridgeNotRunning)
    }
    await until(() => bridge.status().state === 'unavailable')
    // The groups stay as last read until the restart, so a send gets as far as the call.
    expect(bridge.groupsRead()).toBe(true)
    expect(await send(10_000)).toBeInstanceOf(BridgeNotRunning)
    expect(reached()).toBe(2)
  })

  it('counts an answer that breaks off as none', async () => {
    const { bridge, config } = setup()
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-half-answer'), '')
    await until(() => bridge.groupsRead())
    const failed: unknown = await bridge
      .call('/send', { group: '120363000000000001@g.us', text: 'Fictional note' }, {})
      .catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(BridgeUnavailable)
    expect(failed).not.toBeInstanceOf(BridgeNotRunning)
  })

  it('records and wipes a phone-side logout received while closing', async () => {
    const { bridge, config, settings, run, unlinked } = setup()
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    fs.writeFileSync(path.join(config.bridgeData, 'messages.db'), 'older messages')
    fs.writeFileSync(path.join(config.downloads, 'photo.jpg'), 'older photo')
    fs.writeFileSync(path.join(config.scratch, 'upload'), 'older upload')
    settings.setWritable('120363000000000001@g.us', true)
    await until(() => bridge.status().state === 'linked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-phone-logout-on-close'), '')
    const pending = path.join(config.home, 'log-out.pending')
    let recordedBeforeWipe = false
    const remove = fs.rmSync
    vi.spyOn(fs, 'rmSync').mockImplementation((...args) => {
      if (args[0] === config.bridgeData) recordedBeforeWipe = fs.existsSync(pending)
      return remove(...args)
    })

    await bridge.close()
    expect(recordedBeforeWipe).toBe(true)
    expect(unlinked()).toBe(1)
    expect(fs.existsSync(path.join(config.bridgeData, 'messages.db'))).toBe(false)
    expect(fs.readdirSync(config.downloads)).toEqual([])
    expect(fs.readdirSync(config.scratch)).toEqual([])
    expect(settings.get().writable).toEqual([])
    expect(bridge.groups()).toEqual([])
    expect(bridge.status().state).toBe('unlinked')
    expect(fs.existsSync(pending)).toBe(false)
    expect(run()).toBeNull()
  })

  it('finishes a failed close-time wipe before accepting a new link', async () => {
    const { bridge, begin, config, settings, unlinked } = setup()
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-linked'), '')
    fs.writeFileSync(path.join(config.bridgeData, 'messages.db'), 'older messages')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-phone-logout-on-close'), '')
    settings.setWritable('120363000000000001@g.us', true)
    await until(() => bridge.status().state === 'linked')
    const remove = fs.rmSync
    const interrupted = vi.spyOn(fs, 'rmSync').mockImplementation((...args) => {
      if (args[0] === config.bridgeData) throw new Error('fictional interrupted wipe')
      return remove(...args)
    })
    try {
      await bridge.close()
    } finally {
      interrupted.mockRestore()
    }
    expect(fs.existsSync(path.join(config.home, 'log-out.pending'))).toBe(true)
    expect(unlinked()).toBe(0)
    expect(bridge.status().state).toBe('unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'fake-hold-unlink'), '')
    const next = begin()
    try {
      await until(() => fs.existsSync(path.join(config.home, 'fake-log-outs')))
      expect(await next.pair()).toBe(false)
      expect(next.status().state).toBe('unlinked')
      expect(fs.existsSync(path.join(config.home, 'fake-pairs'))).toBe(false)
      expect(fs.existsSync(path.join(config.bridgeData, 'messages.db'))).toBe(true)
    } finally {
      fs.rmSync(path.join(config.bridgeData, 'fake-hold-unlink'), { force: true })
    }
    await until(() => unlinked() === 1)
    expect(fs.existsSync(path.join(config.bridgeData, 'messages.db'))).toBe(false)
    expect(settings.get().writable).toEqual([])
    expect(fs.existsSync(path.join(config.home, 'log-out.pending'))).toBe(false)
  })

  it('preserves local data and group switches on an ordinary close', async () => {
    const { bridge, config, settings, unlinked } = setup()
    await until(() => bridge.status().state === 'unlinked')
    fs.writeFileSync(path.join(config.bridgeData, 'messages.db'), 'kept messages')
    fs.writeFileSync(path.join(config.downloads, 'photo.jpg'), 'kept photo')
    fs.writeFileSync(path.join(config.scratch, 'upload'), 'kept upload')
    settings.setWritable('120363000000000001@g.us', true)
    await bridge.close()
    expect(unlinked()).toBe(0)
    expect(fs.readFileSync(path.join(config.bridgeData, 'messages.db'), 'utf8')).toBe(
      'kept messages',
    )
    expect(fs.readFileSync(path.join(config.downloads, 'photo.jpg'), 'utf8')).toBe('kept photo')
    expect(fs.readFileSync(path.join(config.scratch, 'upload'), 'utf8')).toBe('kept upload')
    expect(settings.get().writable).toEqual(['120363000000000001@g.us'])
    expect(fs.existsSync(path.join(config.home, 'log-out.pending'))).toBe(false)
  })
})
