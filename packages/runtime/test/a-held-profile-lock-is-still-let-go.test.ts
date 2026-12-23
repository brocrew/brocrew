import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { withProviderHomeLock } from '../src/internal/provider-home'
import { holdBriefly } from '../../../plugins/shared/test/held-file'

it.runIf(process.platform === 'win32')(
  'lets a profile’s lock go although another program briefly holds its file',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'fictional-held-lock-'))
    const home = join(root, 'fern')

    await withProviderHomeLock(home, () => holdBriefly(`${home}.lock`))

    expect(existsSync(`${home}.lock`)).toBe(false)
    expect(await withProviderHomeLock(home, () => 'next', { timeoutMs: 100 })).toBe('next')
    rmSync(root, { recursive: true, force: true })
  },
  30_000,
)
