import { createRouteAdmissionTrace } from './route-admission-trace'
import { randomUUID, createHash } from 'node:crypto'
import { z } from 'zod'
import { providerSchema } from '@brobot2/shared'
import type {
  ManagedPluginAttachment,
  ManagedPluginAttachmentSource,
} from '@brobot2/runtime/managed-plugin-session'
import type { PluginSupervisorAttachment } from './supervisor/client'
import type { CallContext } from '../../../../../plugins/shared/conversation-messages'

const Route = {
  name: z.string().max(64),
  url: z.string().max(256),
  capability: z.string().regex(/^[a-f0-9]{64}$/),
}
const PluginId = z.string().min(1).max(128)
/** An owner that did not negotiate a named reply: every route it serves, and nothing else. */
const Routes = z.array(z.strictObject(Route)).max(32)
/** The named reply: served routes by plugin, plugins still starting, plugins off. */
const NamedRoutes = z
  .strictObject({
    format: z.literal(2),
    servers: z.array(z.strictObject({ ...Route, pluginId: PluginId })).max(32),
    pending: z.array(PluginId),
    none: z.array(PluginId),
    unknown: z.boolean(),
  })
  // Each plugin is named at most once: served, starting or off, never two of them.
  .refine((reply) => {
    const ids = [...reply.servers.map((one) => one.pluginId), ...reply.pending, ...reply.none]
    return new Set(ids).size === ids.length
  })

/** Reads a reply in the format the lease that carried the request negotiated. */
function parsed(reply: {
  readonly format: 1 | 2
  readonly value: unknown
}): Omit<ManagedPluginAttachment, 'revision'> {
  if (reply.format === 1) return { servers: Routes.parse(reply.value) }
  const named = NamedRoutes.parse(reply.value)
  return {
    servers: named.servers,
    plugins: { pending: named.pending, none: named.none, unknown: named.unknown },
  }
}

/** The same reply with these plugins off. A reply that names no plugin stays as it is. */
function without(
  silent: readonly string[],
  reply: Omit<ManagedPluginAttachment, 'revision'>,
): Omit<ManagedPluginAttachment, 'revision'> {
  const { servers, plugins } = reply
  if (!plugins || silent.length === 0) return reply
  const heard = (id: string | undefined) => id === undefined || !silent.includes(id)
  return {
    servers: servers.filter((one) => heard(one.pluginId)),
    plugins: {
      ...plugins,
      pending: plugins.pending.filter(heard),
      none: [...new Set([...plugins.none, ...silent])],
    },
  }
}

/** One fresh source per runtime incarnation. The supervisor owns all broker and private authority. */
export class WorkspacePluginAttachments {
  constructor(
    private readonly owner: Pick<PluginSupervisorAttachment, 'agentRoutes'> &
      Partial<Pick<PluginSupervisorAttachment, 'recordTrace'>>,
    private readonly workspaceId: string,
    /** The plugins agents get nothing of, although they run. */
    private readonly silent: () => readonly string[] = () => [],
  ) {}
  agent(
    occupied: readonly string[],
    caller?: Omit<CallContext, 'workspace'>,
  ): ManagedPluginAttachmentSource {
    const incarnation = randomUUID()
    const trace = createRouteAdmissionTrace((event) => this.owner.recordTrace?.(event))({
      incarnation,
    })
    const input = {
      workspaceId: this.workspaceId,
      incarnation,
      occupied: [...occupied],
      ...(caller ? { caller } : {}),
    }
    let closed = false
    let launch: string | undefined
    let lastRead: string | undefined
    /** Whether the provider has reported each server it was given. */
    const reported = new Map<string, boolean>()
    return {
      observe: (event) => {
        if (closed) return
        const provider = providerSchema.safeParse(event.provider)
        const detail = {
          launch: event.launch,
          stage: event.stage,
          outcome: event.outcome,
          provider: provider.success ? provider.data : undefined,
          failureStage: event.failureStage,
        } as const
        launch = event.launch
        if (event.discovery) {
          if (event.discovery.outcome !== 'unknown') reported.set(event.discovery.server, true)
          const server = event.servers.find((one) => one.name === event.discovery!.server)
          trace.emit('launch-discovery', {
            ...detail,
            server: event.discovery.server,
            ...(server ? { plugin: server.pluginId, attachmentRoute: server.url } : {}),
            ...(event.discovery.outcome === 'unknown' || event.discovery.tools === undefined
              ? {}
              : {
                  discoveredTools: [...event.discovery.tools].sort(),
                  discoveredCount: event.discovery.tools.length,
                }),
          })
        } else {
          const read = {
            plugins: event.servers.map((one) => one.pluginId ?? one.name).sort(),
            pending: event.pending,
            off: event.off,
            unknown: event.unknown,
          }
          const asRead = JSON.stringify(read)
          trace.emit('launch-attachment', {
            ...detail,
            ...read,
            serverCount: event.servers.length,
            unchanged: asRead === lastRead,
          })
          lastRead = asRead
          for (const { name } of event.servers) if (!reported.has(name)) reported.set(name, false)
          for (const server of event.servers)
            trace.emit('launch-attachment', {
              ...detail,
              server: server.name,
              plugin: server.pluginId,
              attachmentRoute: server.url,
            })
        }
      },
      read: async () => {
        if (closed) throw new Error('Plugin unavailable. Try again.')
        const attachment = without(this.silent(), parsed(await this.owner.agentRoutes(input)))
        if (closed) throw new Error('Plugin unavailable. Try again.')
        return {
          revision: createHash('sha256').update(JSON.stringify(attachment)).digest('hex'),
          ...attachment,
        }
      },
      close: async () => {
        if (!closed) {
          closed = true
          // A provider that reports none, or ended before it could, says nothing of any one plugin.
          const some = [...reported.values()].includes(true)
          for (const [server, was] of reported)
            if (some && !was)
              trace.emit('launch-discovery', {
                launch,
                stage: 'provider-discovery',
                outcome: 'unknown',
                server,
              })
          await this.owner.agentRoutes({ ...input, release: true })
        }
      },
    }
  }
}
