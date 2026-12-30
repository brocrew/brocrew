// Gate-only scripted provider. It consumes the real per-launch broker route, never a plugin credential.
import fs from 'node:fs'
import path from 'node:path'
import { FakeRuntime } from '../../../packages/runtime/test/fake-runtime.ts'
import { Client } from '../../../apps/desktop/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import { StreamableHTTPClientTransport } from '../../../apps/desktop/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js'
import { managedPluginHttpServers } from '../../../packages/runtime/src/managed-plugin-mcp.ts'
import { deriveProviderHome } from '../../../apps/desktop/src/main/connections/homes.ts'
import { listProfilesPrompt } from './contract.mjs'

function refused(category) {
  const error = new Error('Fixture provider refused')
  error.providerCategory = category
  return error
}

/** This user's folder, private by its mode; on Windows the gate's scratch root's access list does that. */
const ownedPrivately = (stat) =>
  process.platform === 'win32' || (stat.uid === process.getuid() && !(stat.mode & 0o077))
// The gate never provisions or checks a credential. Normal builds refuse this named seam.
export function preparePackagedGateHome(root, userData, provider, profileId) {
  const rootStat = fs.lstatSync(root)
  if (
    !rootStat.isDirectory() ||
    rootStat.isSymbolicLink() ||
    fs.realpathSync(root) !== root ||
    !ownedPrivately(rootStat) ||
    !['claude', 'codex'].includes(provider)
  )
    throw new Error('Invalid fake-provider root')
  const home = deriveProviderHome(userData, { provider, profileId })
  if (
    !path.isAbsolute(root) ||
    !userData.startsWith(root + path.sep) ||
    path.resolve(userData) !== userData ||
    !home.startsWith(userData + path.sep)
  )
    throw new Error('Invalid fake-provider root')
  const relative = path.relative(root, home)
  let folder = root
  for (const part of relative.split(path.sep)) {
    folder = path.join(folder, part)
    if (!fs.existsSync(folder)) fs.mkdirSync(folder, { mode: 0o700 })
    const stat = fs.lstatSync(folder)
    if (!stat.isDirectory() || stat.isSymbolicLink() || !ownedPrivately(stat))
      throw new Error('Invalid fake-provider folder')
  }
  // A fresh scripted session cannot inherit a saved login, even inside scratch.
  for (const name of ['auth.json', '.credentials.json', '.claude.json', 'credentials.json'])
    if (fs.existsSync(path.join(home, name)))
      throw new Error('Fake-provider home is not credential-free')
  return home
}

function scriptedHandle(handle, options) {
  const send = handle.send.bind(handle)
  handle.send = async (text, origin) => {
    // RuntimeHost surrounds the person's words with factory/plugin/app context.
    if (!text.split(/\r?\n/).some((line) => line.trim() === listProfilesPrompt))
      return send(text, origin)
    const client = await brokerClient(options.managedPluginMcp)
    try {
      const result = await client.callTool(
        { name: 'list_browser_profiles', arguments: {} },
        undefined,
        { timeout: 20000 },
      )
      if (result.isError) throw refused('tool')
      const profiles = JSON.parse(result.content.find((part) => part.type === 'text')?.text ?? '')
      const profile = profiles.find((one) => one.name === 'fern' && one.enabled === true)
      if (!profile) throw new Error('Expected the profile created in Chrome Settings')
      await send(`Chrome lists enabled profile: ${profile.name}`, origin)
    } finally {
      await client.close()
    }
  }
  return handle
}

async function brokerClient(servers = []) {
  try {
    managedPluginHttpServers(servers)
  } catch {
    throw refused('route-invalid')
  }
  const server = servers.find((candidate) => candidate.name === 'plugin-chrome')
  if (!server) throw refused('route-absent')
  const client = new Client({ name: 'fern-fixture-provider', version: '1' })
  client.onerror = () => {}
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { headers: { Authorization: `Bearer ${server.capability}` }, redirect: 'error' },
  })
  let category = 'connect'
  try {
    await client.connect(transport, { timeout: 10000 })
    category = 'inventory'
    const inventory = await client.listTools({}, { timeout: 10000 })
    if (!inventory.tools.some((tool) => tool.name === 'list_browser_profiles'))
      throw new Error('Fixture tools absent')
    return client
  } catch {
    await client.close().catch(() => {})
    throw refused(category)
  }
}
export class PackagedGateRuntime extends FakeRuntime {
  async start(options) {
    return scriptedHandle(await super.start(options), options)
  }
  async resume(ref, options) {
    return scriptedHandle(await super.resume(ref, options), options)
  }
}
