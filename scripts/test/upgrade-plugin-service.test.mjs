import { afterEach, describe, expect, it } from 'vitest'
import { supervisorFixtures } from '../../apps/desktop/test/plugin-supervisor-fixtures'
import {
  askThePluginServiceToStop,
  endThePluginService,
  pluginOwnerQuiescence,
  pluginServiceState,
} from '../lib/upgrade-run/plugin-service.mjs'
import { ROOT } from './upgrade-runner-source.mjs'

const fixtures = supervisorFixtures()
afterEach(() => fixtures.cleanup())

/** A running service with its idle grace, one app attached, and the run's way of ending it. */
async function service() {
  const f = await fixtures.fixture()
  const owner = await f.start({ idleGraceMs: 600_000 })
  const app = await f.attach()
  const end = (given = {}) =>
    endThePluginService({
      root: f.root,
      within: 10_000,
      ask: () =>
        askThePluginServiceToStop({ repo: ROOT, root: f.root, workspace: f.workspaceRoot }),
      ...given,
    })
  return { ...f, owner, app, end }
}

describe('the plugin service across a packaged upgrade', { timeout: 60_000 }, () => {
  it('is left idle by a quit app, and stops when the run asks it at the end', async () => {
    const f = await service()
    await f.app.close()
    expect(pluginServiceState(f.root)).toBe('idle')
    expect(await f.end()).toEqual({ ok: true, how: 'stopped on request' })
    expect(f.read().phase).toBe('stopped')
  })

  it('fails the run when an app still holds it', async () => {
    const f = await service()
    expect(await f.end()).toMatchObject({ ok: false, how: 'it refused the stop request' })
    expect(f.read().phase).toBe('accepting')
  })

  it('fails the run when it accepts the request and does not stop within the bound', async () => {
    const f = await service()
    await f.app.close()
    const accepts = async () => ({ running: true, stopping: true })
    expect(await f.end({ ask: accepts, within: 100 })).toEqual({
      ok: false,
      how: 'it accepted the stop request and did not stop within the bound',
    })
  })

  it('says so when it had stopped without being asked', async () => {
    const f = await service()
    await f.app.close()
    await f.owner.shutdown()
    expect(await f.end()).toEqual({ ok: true, how: 'stopped without being asked (shutdown)' })
  })

  it('has nothing to end where none was started', async () => {
    const f = await fixtures.fixture()
    expect(await endThePluginService({ root: f.root, within: 100 })).toEqual({
      ok: true,
      how: 'it was never started',
    })
  })
})

describe('what an owner record says after a quit', () => {
  const record = (phase) => ({ version: 1, epoch: '11111111-1111-4111-8111-111111111111', phase })

  it('tells no plugin flow, a stopped service and an idle one apart', () => {
    expect(pluginOwnerQuiescence(null)).toBe('not-exercised')
    expect(pluginOwnerQuiescence(record('stopped'))).toBe('stopped')
    expect(pluginOwnerQuiescence(record('accepting'))).toBe('idle')
  })

  it.each(['draining', 'blocked', 'unknown'])('does not pass a %s service', (phase) => {
    expect(pluginOwnerQuiescence(record(phase))).toBe('not-stopped')
  })

  it.each([undefined, {}, { phase: 'stopped' }, { version: 1, epoch: 'bad', phase: 'accepting' }])(
    'fails closed on malformed owner evidence %j',
    (value) => {
      expect(pluginOwnerQuiescence(value)).toBe('not-stopped')
    },
  )
})
