import { expect, it, vi } from 'vitest'
import { useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { changed, runtime } from './runtime-screen-fixture'

export function registerRootFileCases(screenWithLink: () => Promise<unknown>) {
  it('refreshes the actual file rows after the agent changes its display name', async () => {
    let name = 'Original author'
    runtime.filesKept.mockImplementation(async () => {
      const file = {
        resourceId: 'res_fictional',
        title: 'One kept note',
        name: 'note.md',
        form: 'markdown' as const,
        bytes: 14,
        role: 'made' as const,
        keptAt: 1,
        sha256: 'a'.repeat(64),
        addedBy: { conversation: 'fictional-source', name, identity: 'fictional-agent' },
        piece: 'work_fictional',
        label: 'W1',
        pieceTitle: null,
      }
      return { ok: true, files: [file], added: [file] }
    })
    try {
      await screenWithLink()
      const cast = useWhoCalledWhom()
      await expect.poll(() => cast.cardFiles.value?.files[0]?.addedBy?.name).toBe(name)
      expect(cast.treeFiles.value?.files[0]?.addedBy?.name).toBe(name)

      name = 'Renamed author'
      changed({ what: 'agents' })
      await expect.poll(() => cast.cardFiles.value?.files[0]?.addedBy?.name).toBe(name)
      expect(cast.treeFiles.value?.files[0]?.addedBy?.name).toBe(name)
    } finally {
      runtime.filesKept.mockImplementation(async () => ({ ok: true, files: [], added: [] }))
    }
  })

  it('asks again for files that did not answer when the window is next looked at', async () => {
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    try {
      await screenWithLink()
      const cast = useWhoCalledWhom()
      await expect.poll(() => cast.treeFiles.value?.answered).toBe(true)
      runtime.filesKept.mockRejectedValueOnce(new Error('The fictional reader was busy.'))
      changed({ what: 'agents' })
      await expect.poll(() => cast.treeFiles.value?.answered).toBe(false)
      window.dispatchEvent(new Event('focus'))
      await expect.poll(() => cast.treeFiles.value?.answered).toBe(true)
    } finally {
      focused.mockRestore()
    }
  })
}
