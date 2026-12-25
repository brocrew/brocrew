import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OpenDialogOptions } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({
  app: { getPath: () => '' },
  BrowserWindow: { fromWebContents: () => null },
  clipboard: {},
}))
vi.mock('../src/main/app-ipc', () => ({
  ipcMain: {
    handle: (name: string, run: (...args: unknown[]) => unknown) => handlers.set(name, run),
  },
}))

import { registerPickerIpc } from '../src/main/desktop-pickers'

let folder: string
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'attach-')))
})
afterEach(() => {
  handlers.clear()
  rmSync(folder, { recursive: true, force: true })
})

/** Presses Attach where the window hands back `picked`, and says what the window was asked for. */
async function attach(platform: NodeJS.Platform, picked: string) {
  const asked: OpenDialogOptions[] = []
  registerPickerIpc(async (_owner, options) => {
    asked.push(options)
    return { canceled: false, filePaths: [picked] }
  }, platform)
  const answer = await handlers.get('app:choose-attachment')!({ sender: {} }, { cwd: folder })
  return { asked, answer }
}

it.each(['win32', 'linux'] as const)(
  'asks for files alone on %s, where asking for folders too would hide every file',
  async (platform) => {
    const file = join(folder, 'Rückfrage – Ответ.txt')
    writeFileSync(file, 'Grüße')
    const { asked, answer } = await attach(platform, file)
    expect(asked).toEqual([
      {
        title: 'Choose a file to hand to the agent',
        buttonLabel: 'Attach',
        properties: ['openFile'],
      },
    ])
    expect(answer).toMatchObject({ handed: { path: file, kind: 'file' } })
  },
)

it('asks for files and folders in one window on a Mac', async () => {
  const { asked, answer } = await attach('darwin', folder)
  expect(asked[0]?.properties).toEqual(['openFile', 'openDirectory'])
  expect(answer).toMatchObject({ handed: { path: folder, kind: 'directory' } })
})
