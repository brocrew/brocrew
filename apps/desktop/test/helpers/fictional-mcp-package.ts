import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { pluginSha256 } from '../../src/main/plugins/package-digests'
import { tar } from '../plugin-package-fixtures'

type Options = {
  id: string
  version?: string
  description: string
  permissionDescription: string
  runtimeSource: string
  tools: Tool[]
  dataOnRemove: 'keep' | 'remove'
  settings?: { page: { entry: string; assets: string[] } }
  settingsHtml?: string
  ui?: unknown[]
  beforeRemove?: { tool: string; arguments: Record<string, unknown> }
  archiveUrl?: string
}

export function fictionalMcpPackage(options: Options) {
  const { id, version = '1.0.0', tools, dataOnRemove } = options
  const target = {
    os: process.platform as 'darwin' | 'linux' | 'win32',
    cpu: process.arch as 'arm64' | 'x64',
  }
  const files = new Map([
    ['main.cjs', Buffer.from(options.runtimeSource)],
    ['tools.json', Buffer.from(JSON.stringify({ tools }))],
  ])
  if (options.settingsHtml !== undefined)
    files.set('configure.html', Buffer.from(options.settingsHtml))
  const manifest = {
    format: 3,
    id,
    name: id,
    version,
    description: options.description,
    authors: ['Fictional Gardeners'],
    platforms: [target],
    permissions: { description: options.permissionDescription },
    files: [...files].map(([path, bytes]) => ({
      path,
      bytes: bytes.length,
      sha256: pluginSha256(bytes),
    })),
    runtime: { kind: 'node', entry: 'main.cjs' },
    mcp: { transport: 'stdio' },
    tools: { source: 'mcp', inventory: 'tools.json' },
    ...(options.settings ? { settings: options.settings } : {}),
    ...(options.ui ? { ui: options.ui } : {}),
    lifecycle: {
      stop: { signal: 'SIGTERM' },
      dataOnRemove,
      ...(options.beforeRemove ? { beforeRemove: options.beforeRemove } : {}),
    },
    data: { schema: 1 },
  }
  const bytes = Buffer.from(JSON.stringify(manifest))
  const archive = tar([
    { path: 'plugin.json', body: bytes },
    ...[...files].map(([path, body]) => ({ path, body })),
  ])
  return {
    tools,
    archive,
    target,
    dataOnRemove,
    release: {
      id,
      version,
      sourceCommit: 'f'.repeat(40),
      platforms: [target],
      archive: {
        url: options.archiveUrl ?? `https://plugins.example.invalid/${id}.tar`,
        size: archive.length,
        sha256: pluginSha256(archive),
        compression: 'tar' as const,
      },
      manifestSha256: pluginSha256(bytes),
    },
  }
}
