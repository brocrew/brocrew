import { nextTick } from 'vue'
import { crop, scene } from '../capture'
import { storageWindow } from '../fixtures/storage-window'

const GiB = 1024 ** 3

scene('storage-temp-files', async (stage) => {
  const mounted = await storageWindow(stage, {
    totalBytes: 4 * GiB,
    freeBytes: 8 * GiB,
    measuredAt: Date.now(),
    parts: [{ id: 'temp-files', bytes: 4 * GiB, partial: false, kept: 2 }],
    partial: false,
  })
  window.api.storage!.children = async (location) => ({
    location,
    entries: [
      { name: 'recipes-copy', bytes: 2.2 * GiB, isDirectory: true, kept: 'unsaved' },
      { name: 'W52', bytes: 1.2 * GiB, isDirectory: true },
      { name: 'old-checkout', bytes: 0.4 * GiB, isDirectory: true, kept: 'unsure' },
    ],
    smallerCount: 4,
    smallerBytes: 0.2 * GiB,
    totalBytes: 4 * GiB,
    partial: false,
  })
  mounted.host.querySelector<HTMLButtonElement>('[aria-label="Open Temporary files"]')!.click()
  for (let turn = 0; turn < 12; turn++) await nextTick()
  await crop('storage-temp-files', { x: 0, y: 0, width: stage.width, height: stage.height })
})
