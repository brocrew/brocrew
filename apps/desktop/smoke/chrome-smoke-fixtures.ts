import { EventEmitter } from 'node:events'
import { registerPluginSettings } from '../src/main/plugins/settings'
import type { PluginSettingsReply } from '../src/shared/plugin-settings'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { preparePluginNodeRuntime, runtimeFiles } from '../src/main/plugins/node-runtime'
import { privateChild } from '../src/main/plugins/node-host-files'

export async function waitForProof<T>(read: () => Promise<T>): Promise<T> {
  for (let i = 0; i < 300; i++) {
    try {
      return await read()
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  throw new Error('fictional-proof-timeout')
}

export async function chromeSmokeFiles(config: { root: string; resources: string }) {
  await mkdir(config.root, { mode: 0o700 })
  const root = await privateChild(config.root, 'g'),
    workspace = await privateChild(config.root, 'workspace')
  const runtime = await preparePluginNodeRuntime({
    resourcesRoot: config.resources,
    durableRoot: join(root, 'runtimes'),
  })
  const { node } = await runtimeFiles(runtime)
  const browser = join(root, 'fake-browser')
  await writeFile(
    browser,
    `#!${node}\nimport fs from 'node:fs';import path from 'node:path';import {spawn} from 'node:child_process';\nconst child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});\nfs.writeFileSync(path.join(process.env.BROCREW_PLUGIN_DATA,'fake-browser.json'),JSON.stringify({pid:process.pid,child:child.pid,serverPid:process.ppid}));\nprocess.on('SIGTERM',()=>{});setInterval(()=>{},1000);\n`,
    { mode: 0o700 },
  )
  const data = await privateChild(root, 'host/data/chrome')
  await privateChild(data, 'profiles/fir')
  const kept = join(data, 'profiles/fir/fictional-kept')
  const download = join(await privateChild(data, 'downloads'), 'fictional-download')
  await writeFile(download, 'fictional download stays', { mode: 0o600 })
  await writeFile(kept, 'fictional profile and downloads stay', { mode: 0o600 })
  await writeFile(
    join(data, 'profiles.json'),
    JSON.stringify({ profiles: [{ name: 'fir', enabled: true, temporary: false }] }),
    { mode: 0o600 },
  )
  await writeFile(
    join(data, 'restore.json'),
    JSON.stringify({
      savedAt: new Date().toISOString(),
      profiles: [{ name: 'fir', urls: ['https://example.invalid/fictional'] }],
    }),
    { mode: 0o600 },
  )
  return { root, workspace, browser, data, kept, download }
}

export function settingsHandlerFixture(client: Parameters<typeof registerPluginSettings>[2]) {
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { mainFrame: {}, send() {} }),
  })
  let handler!: (event: unknown, input: unknown) => Promise<PluginSettingsReply>
  registerPluginSettings(
    {
      handle(_channel: string, callback: typeof handler) {
        handler = callback
      },
    } as never,
    () => window as never,
    client,
  )
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
  return { handler, event }
}
