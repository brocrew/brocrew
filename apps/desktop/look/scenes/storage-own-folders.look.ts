import { nextTick } from 'vue'
import { crop, scene } from '../capture'
import { storageWindow } from '../fixtures/storage-window'
import { wearTheme } from '../fixtures/themes'
import type { AgentOwnFolder } from '../../src/shared/storage'

const GiB = 1024 ** 3
const folder = (name: string, size: number, profile: string, days: number): AgentOwnFolder => ({
  id: name,
  name,
  location: { part: 'workspace', segments: ['provider-homes', 'default', profile, name] },
  profile,
  conversations: [],
  bytes: size * GiB,
  partial: false,
  changedAt: Date.now() - days * 86_400_000,
})

/** Agents' own folders in the light theme: two picked, one of which stayed, and the question. */
scene('storage-own-folders', async (stage) => {
  wearTheme('brocrew')
  const settle = async () => {
    for (let turn = 0; turn < 16; turn++) await nextTick()
    await new Promise((done) => setTimeout(done, 60))
  }
  await storageWindow(
    stage,
    {
      totalBytes: 60 * GiB,
      freeBytes: 3 * GiB,
      measuredAt: Date.now(),
      parts: [{ id: 'workspace', bytes: 60 * GiB, partial: false }],
      partial: false,
    },
    {
      ownFolders: async () => ({
        ok: true,
        folders: [
          folder('shop-app-builds', 13, 'Ada', 36),
          folder('downloads', 10.1, 'Theo', 21),
          folder('work', 4.8, 'Mira', 0),
          folder('shop-app-copy', 3.9, 'Theo', 9),
        ],
      }),
      checkOwnFolders: async (ids) => ({
        ok: true,
        unsaved: Object.fromEntries(
          ids.map((id) => [id, id === 'shop-app-copy' ? 'unsaved' : null]),
        ),
      }),
      trashOwnFolders: async (ids) => ({
        ok: true,
        stayed: Object.fromEntries(ids.map((id) => [id, 'in-use'])),
      }),
    },
  )
  const press = async (what: string) => {
    document.querySelector<HTMLElement>(what)!.click()
    await settle()
  }
  const whole = { x: 0, y: 0, width: stage.width, height: stage.height }
  await settle()
  await press('[data-cy="own-folders-open"]')
  for (const name of ['work', 'shop-app-copy']) await press(`[id="own-folder-${name}"]`)
  await press('[data-cy="own-folders-move"]')
  await crop('storage-own-folders-asks', whole)
  await press('[data-cy="trash-folders-confirm"]')
  await crop('storage-own-folders', whole)
})
