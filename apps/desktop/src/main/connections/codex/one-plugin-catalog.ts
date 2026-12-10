import { lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CODEX_PLUGIN_DIRECTORIES } from '../../providers/worker-safe'

/**
 * Codex downloads its plugin catalog, over 100 MB, into every home it runs in, the same file each
 * time. Every other home's catalog folder is a link to the settings home's, so it is kept once.
 */
export function keepOnePluginCatalog(home: string, settingsHome: string): void {
  if (home === settingsHome) return
  for (const parts of CODEX_PLUGIN_DIRECTORIES) {
    const shared = join(settingsHome, ...parts)
    const own = join(home, ...parts)
    try {
      if (lstatSync(own, { throwIfNoEntry: false })?.isSymbolicLink()) continue
      mkdirSync(shared, { recursive: true, mode: 0o700 })
      mkdirSync(dirname(own), { recursive: true, mode: 0o700 })
      // Only a download cache, which Codex fetches again into the shared folder.
      rmSync(own, { recursive: true, force: true })
      // A junction needs no Developer Mode on Windows.
      symlinkSync(shared, own, 'junction')
    } catch (error) {
      // Only a cache: Codex makes one again if need be, and the next launch tries the link again.
      console.warn('BroCrew could not keep one Codex plugin catalog:', error)
    }
  }
}
