import { scene, crop } from '../capture'
import { storageWindow } from '../fixtures/storage-window'
import { STORAGE_PART_IDS, type StoragePartId } from '../../src/shared/storage'

const GiB = 1024 ** 3
const sizes: Record<Exclude<StoragePartId, 'tool-caches'>, number> = {
  workspace: 12,
  'provider-conversations': 2,
  plugins: 2,
  database: 0.5,
  backups: 0.25,
  'app-resources': 0.25,
  'agent-output': 0.1,
  'temp-files': 3.7,
  cache: 0.1,
  'other-app-data': 0.8,
  'other-workspaces': 2,
}

scene('storage-rows', async (stage) => {
  for (const withOthers of [true, false]) {
    const parts = STORAGE_PART_IDS.filter(
      (id): id is keyof typeof sizes =>
        id !== 'tool-caches' && (withOthers || id !== 'other-workspaces'),
    ).map((id) => ({
      id,
      bytes: Math.round(sizes[id] * GiB),
      partial: id === 'workspace' || id === 'other-app-data',
      ...(id === 'workspace' ? { error: 'limit' as const } : {}),
      ...(id === 'temp-files' ? { kept: 3 } : {}),
    }))
    const mounted = await storageWindow(stage, {
      totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0),
      freeBytes: 8 * GiB,
      measuredAt: Date.now(),
      parts,
      partial: true,
    })
    const label = document.createElement('p')
    label.textContent = 'Fictional data · row check'
    label.style.cssText = 'font-size:12px;color:var(--muted);margin:0'
    mounted.host.querySelector('.storage-page')!.prepend(label)
    await crop(withOthers ? 'storage-rows-with-others' : 'storage-rows-active-only', {
      x: 0,
      y: 0,
      width: stage.width,
      height: stage.height,
    })
    if (withOthers) mounted.unmount()
  }
})
