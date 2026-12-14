import type { Options, Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentToolset } from '../agent-tools'
import type { ToolInventoryEvent } from '../events'
import type { ManagedPluginMcpServer } from '../managed-plugin-mcp'
import { observeManagedPlugins, type ManagedPluginObserver } from '../managed-plugin-observation'
import type { ManagedPluginRefreshResult } from '../runtime'
import {
  boundInventory,
  declaredToolsetOf,
  qualifyWith,
  type DeclaredToolset,
} from '../tool-inventory'
import { publishedServerForDisplay } from './inventory-display'
import { CLAUDE_TOOL_NAMING } from './tool-naming'

export type ManagedPluginMcpBuilder = (
  servers: readonly ManagedPluginMcpServer[],
) => NonNullable<Options['mcpServers']>

export interface ClaudeMcpQuery {
  mcpServerStatus?: Query['mcpServerStatus']
  reconnectMcpServer?: Query['reconnectMcpServer']
  setMcpServers?(servers: NonNullable<Options['mcpServers']>): Promise<unknown>
}

interface InventorySession {
  query(): ClaudeMcpQuery | null
  isIdle(): boolean
  isShuttingDown(): boolean
  emit(event: ToolInventoryEvent): void
}

export class ClaudeToolInventory {
  private pluginRefresh?: ManagedPluginMcpBuilder
  private managedPluginGeneration = 0
  private attemptedManagedPluginNames: readonly string[] = []
  private declaredToolset: DeclaredToolset | null = null

  private lastInventory = ''

  constructor(
    private managedPluginMcp: readonly ManagedPluginMcpServer[],
    private readonly managedPluginObserver: ManagedPluginObserver | undefined,
    private readonly session: InventorySession,
  ) {}

  configurePluginRefresh(build: ManagedPluginMcpBuilder): void {
    this.pluginRefresh = build
  }
  async managedPluginHealth(
    servers: readonly ManagedPluginMcpServer[],
  ): Promise<readonly string[] | undefined> {
    const query = this.session.query()
    if (!query?.mcpServerStatus || !this.session.isIdle()) return undefined
    try {
      const rows = await query.mcpServerStatus()
      if (!Array.isArray(rows)) return undefined
      const failed: string[] = []
      let unknown = false
      for (const { name } of servers) {
        const row = rows.find((one) => one?.name === name)
        if (row?.status === 'failed') failed.push(name)
        else if (row?.status !== 'connected') unknown = true
      }
      return failed.length || !unknown ? failed : undefined
    } catch {
      return undefined
    }
  }
  async refreshManagedPlugins(
    servers: readonly ManagedPluginMcpServer[],
    reconnect: readonly string[],
  ): Promise<ManagedPluginRefreshResult | void> {
    const generation = ++this.managedPluginGeneration
    const query = this.session.query()
    const next = servers.map((server) => ({ ...server }))
    this.attemptedManagedPluginNames = next.map(({ name }) => name)
    try {
      if (!query?.setMcpServers || !this.pluginRefresh)
        throw new Error('Plugin unavailable. Try again.')
      const result = await query.setMcpServers(this.pluginRefresh(next))
      const failed = new Set<string>()
      if (
        result &&
        typeof result === 'object' &&
        'errors' in result &&
        result.errors &&
        typeof result.errors === 'object'
      )
        for (const name of Object.keys(result.errors)) failed.add(name)
      for (const name of new Set(reconnect)) {
        if (
          this.session.query() !== query ||
          this.managedPluginGeneration !== generation ||
          this.session.isShuttingDown()
        )
          throw new Error('Plugin unavailable. Try again.')
        if (!next.some((one) => one.name === name)) continue
        try {
          if (!query.reconnectMcpServer) throw new Error('Plugin unavailable. Try again.')
          await query.reconnectMcpServer(name)
          failed.delete(name)
        } catch {
          failed.add(name)
        }
      }
      if (
        this.session.query() !== query ||
        this.managedPluginGeneration !== generation ||
        this.session.isShuttingDown()
      )
        throw new Error('Plugin unavailable. Try again.')
      this.managedPluginMcp = next
      this.observeRefreshedPlugins(query, generation, next)
      if (failed.size) return { failed: [...failed] }
    } catch {
      throw new Error('Plugin unavailable. Try again.')
    }
  }
  private observeRefreshedPlugins(
    query: ClaudeMcpQuery,
    generation: number,
    servers: readonly ManagedPluginMcpServer[],
  ): void {
    const offered = servers.map(({ name, url, via, pluginId }) => ({
      route: { name, url, ...(pluginId === undefined ? {} : { pluginId }) },
      dials: via ?? url, // where it was told to reach it: its host's proxy, if behind one
    }))
    // This inventory read never joins refresh, Send or close.
    void (async () => {
      try {
        if (!query.mcpServerStatus) return
        const rows = await query.mcpServerStatus()
        if (!Array.isArray(rows)) return
        for (const { route, dials } of offered) {
          if (
            this.session.query() !== query ||
            this.managedPluginGeneration !== generation ||
            this.session.isShuttingDown()
          )
            return
          const matches = rows.filter(
            (row) =>
              row.name === route.name && row.config?.type === 'http' && row.config.url === dials,
          )
          const row = matches.length === 1 ? matches[0] : undefined
          const tools =
            row?.status === 'connected' && Array.isArray(row.tools)
              ? row.tools.map(({ name }) => name)
              : undefined
          observeManagedPlugins(this.managedPluginObserver, {
            server: route.name,
            route: row ? route : null,
            ...(tools === undefined ? {} : { tools }),
            outcome:
              tools !== undefined
                ? 'discovered'
                : row?.status === 'failed' || row?.status === 'disabled'
                  ? 'unavailable'
                  : 'unknown',
          })
        }
      } catch {
        /* Best-effort SDK inventory only. */
      }
    })()
  }

  isThisAppsTool(toolName: string): boolean {
    const declared = this.declaredToolset
    return (
      declared !== null &&
      declared.tools.some(
        (one) => qualifyWith(CLAUDE_TOOL_NAMING, declared.server, one.name) === toolName,
      )
    )
  }

  noteDeclaredToolset(toolset: AgentToolset | undefined): void {
    this.declaredToolset = declaredToolsetOf(toolset)
  }

  publish(message: Extract<SDKMessage, { type: 'system'; subtype: 'init' }>): void {
    const { tools, mcp_servers: servers } = message as unknown as Record<string, unknown>
    const namedTools = Array.isArray(tools)
      ? tools.filter((one): one is string => typeof one === 'string')
      : []

    const rawServers = Array.isArray(servers) ? servers : []
    const namedServers = rawServers
      .filter((one): one is { name: string; status: string } => {
        if (typeof one !== 'object' || one === null) return false
        const row = one as Record<string, unknown>
        return typeof row['name'] === 'string' && typeof row['status'] === 'string'
      })
      .map((server) => publishedServerForDisplay({ name: server.name, status: server.status }))

    const managedNames = new Set([
      ...this.managedPluginMcp.map(({ name }) => name),
      ...this.attemptedManagedPluginNames,
    ])
    for (const name of managedNames) {
      const status = namedServers.find((server) => server.name === name)?.status
      const connected = status === 'connected' && Array.isArray(tools)
      const unavailable = status === 'failed' || status === 'disabled'
      const prefix = `mcp__${name}__`
      observeManagedPlugins(this.managedPluginObserver, {
        server: name,
        ...(Array.isArray(tools) && (connected || unavailable)
          ? {
              tools: connected
                ? namedTools
                    .filter((tool) => tool.startsWith(prefix))
                    .map((tool) => tool.slice(prefix.length))
                : [],
            }
          : {}),
        outcome: connected ? 'discovered' : unavailable ? 'unavailable' : 'unknown',
        ...(this.managedPluginGeneration === 0 ? {} : { route: null }),
      })
    }
    if (!Array.isArray(tools)) return

    const shedBeforeBounding =
      tools.length - namedTools.length + (rawServers.length - namedServers.length)
    const bounded = boundInventory({
      naming: CLAUDE_TOOL_NAMING,
      declared: this.declaredToolset,
      published: { tools: namedTools, servers: namedServers },
    })
    const dropped = bounded.dropped + shedBeforeBounding
    const key = JSON.stringify([bounded.declared, bounded.published, dropped])
    if (key === this.lastInventory) return
    this.lastInventory = key
    this.session.emit({
      type: 'tool_inventory',
      naming: bounded.naming,
      declared: bounded.declared,
      published: bounded.published,
      ...(dropped > 0 ? { dropped } : {}),
      source: message.subtype,
    })
  }
}
