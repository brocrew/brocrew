import { setup, settingsCall } from './plugin-production-fixtures'
import { describe, expect, it, vi } from 'vitest'
import type { PluginCard } from '../src/shared/plugin-settings'

const removal = { data: 'deleted' as const, notice: 'Check your fictional phone.' }
const restart = {
  id: 'fixture-restart',
  kind: 'restart' as const,
  label: 'Restart Fictional bakery',
  note: 'Closes the fictional oven.',
  failureAction: 'restart Fictional bakery',
}
const changes = ['install', 'update', 'uninstall', 'action'] as const
type Change = (typeof changes)[number]

/** The real production controller and Settings, over a fake owner whose change then runs `then`. */
async function owner(change: Change, then: (list: () => void) => Promise<void>) {
  const f = await setup()
  const id = f.pkg.release.id
  const card: PluginCard = {
    id,
    name: 'Fictional bakery',
    installed: change !== 'install',
    state: change === 'install' ? 'Available' : 'Running',
    ...(change === 'update'
      ? { installedVersion: '0.0.1', updateVersion: f.pkg.release.version }
      : {}),
    ...(change === 'action' ? { toolsUnavailable: true, action: restart } : {}),
  }
  f.peer.catalogue.mockResolvedValue([card])
  // The next reads of the plugin list fail, from the moment the change has been made.
  const made = vi.fn(async () => {
    await then(() => f.peer.catalogue.mockRejectedValue(new Error('fictional list read failed')))
    return change === 'uninstall' ? removal : undefined
  })
  Object.assign(f.peer, { [change]: made })
  f.controller.start(f.options)
  expect(await f.controller.ready!()).toBe(true)
  const call = settingsCall(f.controller)
  const input =
    change === 'action' ? { kind: change, id, actionId: restart.id } : { kind: change, id }
  return { id, made, answer: () => call(input) }
}

describe.skipIf(process.platform === 'win32')(
  'a plugin change is answered by the change, not by reading the list again',
  () => {
    it.each(changes)('answers a done %s as done when the list cannot be read', async (change) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const f = await owner(change, async (breakList) => breakList())
      expect(await f.answer()).toMatchObject({
        ok: true,
        cards: [{ id: f.id, state: 'Unavailable' }],
        ...(change === 'uninstall' ? { removal } : {}),
      })
      expect(f.made).toHaveBeenCalledOnce()
    })
    it.each(changes)('still answers a failed %s as failed', async (change) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const f = await owner(change, async () => {
        throw new Error('fictional change failed')
      })
      expect(await f.answer()).toMatchObject({ ok: false })
      expect(f.made).toHaveBeenCalledOnce()
    })
  },
)
