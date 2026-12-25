import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, request as httpRequest } from 'node:http'
import { Agent, request as httpsRequest } from 'node:https'
import { connect as tlsConnect } from 'node:tls'
import { pipeline } from 'node:stream/promises'
import {
  offeredAgain,
  requestFor,
  startControlledTransport,
} from '../mac-signed-upgrade-transport.mjs'

vi.mock('node:stream/promises', { spy: true })

const bytes = Buffer.from('candidate disk image bytes')
const names = ['BroCrew-0.2.12-arm64.dmg', 'latest-mac.yml']
const build = { version: '0.2.12', manifest: 'version: 0.2.12\n', names }

test('only the update file, the feed and the release files are served, and nothing else', () => {
  assert.equal(requestFor('brocrew.app', '/update/latest-mac.yml?v=0.2.11', build).kind, 'manifest')
  assert.equal(requestFor('github.com', '/brocrew/brocrew/releases.atom', build).kind, 'atom')
  assert.equal(
    requestFor(
      'github.com',
      '/brocrew/brocrew/releases/download/v0.2.12/BroCrew-0.2.12-arm64.dmg',
      build,
    ).name,
    'BroCrew-0.2.12-arm64.dmg',
  )
  assert.throws(() => requestFor('brocrew.app', '/update/other.dmg', build))
  assert.throws(() =>
    requestFor(
      'github.com',
      '/other/repo/releases/download/v0.2.12/BroCrew-0.2.12-arm64.dmg',
      build,
    ),
  )
})

test("another version's blockmap is not found, on either host, without failing the check", () => {
  for (const [host, path] of [
    ['brocrew.app', '/update/BroCrew-Setup-0.2.11-x64.exe.blockmap'],
    [
      'github.com',
      '/brocrew/brocrew/releases/download/v0.2.11/BroCrew-Setup-0.2.11-x64.exe.blockmap',
    ],
  ])
    assert.equal(requestFor(host, path, build).kind, 'missing')
})

test('a build offered again carries the next number in every name, read from the same files', () => {
  const release = {
    version: '0.2.12',
    directory: '/release',
    manifest:
      'version: 0.2.12\nfiles:\n  - url: BroCrew-Setup-0.2.12-x64.exe\npath: BroCrew-Setup-0.2.12-x64.exe\n',
    names: ['BroCrew-Setup-0.2.12-x64.exe', 'latest.yml'],
  }
  const again = offeredAgain(release)
  assert.equal(again.version, '0.2.13')
  // The app takes only names that carry the number it is offered.
  assert.equal(
    again.manifest,
    'version: 0.2.13\nfiles:\n  - url: BroCrew-Setup-0.2.13-x64.exe\npath: BroCrew-Setup-0.2.13-x64.exe\n',
  )
  const asked = requestFor(
    'github.com',
    '/brocrew/brocrew/releases/download/v0.2.13/BroCrew-Setup-0.2.13-x64.exe',
    again,
  )
  assert.equal(asked.name, 'BroCrew-Setup-0.2.13-x64.exe')
  assert.equal(again.directory, '/release')
  assert.equal(again.onDisk(asked.name), 'BroCrew-Setup-0.2.12-x64.exe')
  // Windows reads latest.yml from the stand-in's words too, not from the release's file.
  assert.equal(requestFor('brocrew.app', '/update/latest.yml', again).kind, 'manifest')
})

async function throughProxy(proxy, path) {
  const address = new URL(proxy.address)
  const socket = await new Promise((done, failed) => {
    const request = httpRequest({
      hostname: address.hostname,
      port: address.port,
      method: 'CONNECT',
      path: 'brocrew.app:443',
    })
    request.once('connect', (_response, socket) => done(socket))
    request.once('error', failed)
    request.end()
  })
  const agent = new Agent({ keepAlive: true })
  agent.createConnection = () =>
    tlsConnect({ socket, servername: 'brocrew.app', rejectUnauthorized: false })
  try {
    const received = await new Promise((done, failed) => {
      const request = httpsRequest({ hostname: 'brocrew.app', path, agent }, (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.once('end', () =>
          done({ status: response.statusCode, body: Buffer.concat(chunks) }),
        )
        response.once('error', failed)
      })
      request.once('error', failed)
      request.end()
    })
    // Reading the last byte does not mean the server's file pipeline has finished.
    await Promise.all(vi.mocked(pipeline).mock.results.map(({ value }) => value))
    return received
  } finally {
    agent.destroy()
    socket.destroy()
  }
}

test('the CONNECT TLS transport serves the update file and the release folder files', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'signed-upgrade-transport-'))
  let proxy
  try {
    writeFileSync(join(folder, names[0]), bytes)
    proxy = await startControlledTransport({ folder, initial: { ...build, directory: folder } })
    assert.equal(
      (await throughProxy(proxy, '/update/latest-mac.yml?v=0.2.11')).body.toString(),
      build.manifest,
    )
    const asset = await throughProxy(proxy, '/update/BroCrew-0.2.12-arm64.dmg?v=0.2.11')
    assert.deepEqual(asset.body, bytes)
    assert.equal(proxy.requests[1].bytes, bytes.length)
    assert.equal(vi.mocked(pipeline).mock.calls.length, 1)
    assert.equal(proxy.requests[1].completed, true)
    proxy.requireHealthy()
    assert.equal(JSON.stringify(proxy.requests).includes('?'), false)
    proxy.switchTo({ ...build, version: '0.2.13', manifest: 'version: 0.2.13\n' })
    assert.equal(
      (await throughProxy(proxy, '/update/latest-mac.yml')).body.toString(),
      'version: 0.2.13\n',
    )
  } finally {
    if (proxy) await proxy.close()
    rmSync(folder, { recursive: true })
  }
}, 30_000)

test('a missing release file fails the transport', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'signed-upgrade-transport-fail-'))
  let proxy
  try {
    proxy = await startControlledTransport({ folder, initial: { ...build, directory: folder } })
    await assert.rejects(throughProxy(proxy, '/update/BroCrew-0.2.12-arm64.dmg'))
    assert.throws(() => proxy.requireHealthy())
    assert.equal(proxy.requests[0].completed, false)
  } finally {
    if (proxy) await proxy.close()
    rmSync(folder, { recursive: true })
  }
}, 30_000)

test('a closed transport passes no other host on', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'signed-upgrade-transport-closed-'))
  const elsewhere = createServer()
  await new Promise((done) => elsewhere.listen(0, '127.0.0.1', done))
  let proxy
  try {
    proxy = await startControlledTransport({
      folder,
      initial: { ...build, directory: folder },
      closed: true,
    })
    const address = new URL(proxy.address)
    await assert.rejects(
      new Promise((done, failed) => {
        const request = httpRequest({
          hostname: address.hostname,
          port: address.port,
          method: 'CONNECT',
          path: `127.0.0.1:${elsewhere.address().port}`,
        })
        request.once('connect', (response, socket) => {
          socket.destroy()
          done()
        })
        request.once('error', failed)
        request.end()
      }),
    )
  } finally {
    if (proxy) await proxy.close()
    elsewhere.close()
    rmSync(folder, { recursive: true })
  }
}, 30_000)
