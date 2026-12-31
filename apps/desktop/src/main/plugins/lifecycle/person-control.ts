import { PLUGIN_FRAMEWORK_FEATURES } from '../hooks/definitions'
import { createServer, createConnection, type Socket } from 'node:net'
import { lstat, unlink } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { isSocketFile, localEndpoint } from '../local-endpoint'
import { z } from 'zod'
import { privateChild } from '../node-host-files'
import { ensureSocketFolder, pluginSocketPath, SOCKET_PATH_BYTES } from '../socket-path'
import { PluginSupervisorError, Hex } from '../supervisor/protocol'
import { PersonChannel } from './transport'
import type { PluginLifecycleController, PreparedPluginMutation } from './controller'
import { DICTATION_FEATURE, dictationPlugins, transcribeWith } from './dictation'
import { SPEAKING_FEATURE, SpeakingAgentShape, speakingPlugins, speakWith } from './speaking'
import { SPEECH_READINESS_FEATURE, SPEECH_READY_FEATURE } from './speech'
import type { LifecycleWorkspace, PluginArchiveTransfer } from './types'
import { ProjectionReceipt } from '../state/format'
import type {
  ConversationMessage,
  ConversationMessageReceipt,
} from '../../../../../../plugins/shared/conversation-messages'
import { ConversationMessageSchema } from '../conversation-message-contract'
import { KINDS_FEATURE, pluginKinds } from '../plugin-kinds'

const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const Request = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('attach'),
    workspaceId: z.uuid(),
    catalogueDigest: Hex.optional(),
  }),
  z.strictObject({ kind: z.literal('list') }),
  z.strictObject({ kind: z.literal('list-v2') }),
  z.strictObject({ kind: z.literal('list-tool-health') }),
  z.strictObject({ kind: z.literal('list-tool-cause') }),
  z.strictObject({ kind: z.literal('list-startup-diagnostic') }),
  z.strictObject({ kind: z.literal('list-tool-starting') }),
  z.strictObject({ kind: z.literal('features') }),
  z.strictObject({ kind: z.literal('list-actions') }),
  // `updating` asks for that reason; a client that does not know it gets `operation-pending`.
  // `kinds` likewise asks for what each installed plugin is for.
  z.strictObject({
    kind: z.literal('list-display'),
    updating: z.literal(true).optional(),
    kinds: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal('plugin-action'), pluginId: id, actionId: z.string() }),
  z.strictObject({ kind: z.literal('mutation-policy'), catalogueDigest: Hex }),
  z.strictObject({ kind: z.literal('mutation-status'), catalogueDigest: Hex }),
  z.strictObject({
    kind: z.literal('prepare-mutation'),
    action: z.enum(['install', 'update']),
    pluginId: id,
    releaseDigest: Hex,
    requestId: z.uuid().optional(),
  }),
  z.strictObject({ kind: z.literal('cancel-transfer'), requestId: z.uuid() }),
  z.strictObject({
    kind: z.literal('update-prepared'),
    requestId: z.uuid().optional(),
    pluginId: id,
    operationId: z.uuid(),
    releaseDigest: Hex,
    preparation: z.uuid(),
  }),
  z.strictObject({ kind: z.literal('configure-ledger'), format: z.literal(2) }),
  z.strictObject({ kind: z.literal('refresh'), catalogueDigest: Hex }),
  z.strictObject({ kind: z.literal('update'), pluginId: id, operationId: z.uuid() }),
  z.strictObject({ kind: z.literal('install'), pluginId: id, operationId: z.uuid() }),
  z.strictObject({
    kind: z.literal('install-prepared'),
    requestId: z.uuid().optional(),
    preparation: z.uuid(),
    pluginId: id,
    operationId: z.uuid(),
    releaseDigest: Hex,
  }),
  z.strictObject({ kind: z.literal('uninstall'), pluginId: id, operationId: z.uuid() }),
  z.strictObject({ kind: z.literal('uninstall-result-v1'), pluginId: id, operationId: z.uuid() }),
  z.strictObject({ kind: z.literal('screen'), pluginId: id }),
  z.strictObject({ kind: z.literal('read'), pluginId: id, installId: z.uuid() }),
  z.strictObject({
    kind: z.literal('apply'),
    pluginId: id,
    installId: z.uuid(),
    incarnation: z.uuid(),
    revision: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER - 1),
    proposal: z.unknown(),
  }),
  z.strictObject({ kind: z.literal('dictation-plugins'), readiness: z.literal(true).optional() }),
  z.strictObject({
    kind: z.literal('transcribe'),
    pluginId: id,
    requestId: z.uuid(),
    file: z.string(),
  }),
  z.strictObject({
    kind: z.literal('speaking-plugins'),
    readiness: z.union([z.literal(true), z.literal('with-ready')]).optional(),
  }),
  z.strictObject({
    kind: z.literal('speak'),
    pluginId: id,
    requestId: z.uuid(),
    file: z.string(),
    agent: SpeakingAgentShape,
  }),
  z.strictObject({ kind: z.literal('detach') }),
])
const ProjectionChange = z.strictObject({
  pluginId: id,
  before: ProjectionReceipt.nullable(),
  receipt: ProjectionReceipt.nullable(),
})
export const ConsumerCommand = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('conversation-message'),
    pluginId: id,
    message: ConversationMessageSchema,
  }),
  z.strictObject({ kind: z.literal('revoke'), pluginId: id, installId: z.uuid() }),
  z.strictObject({ kind: z.literal('reconcile'), change: ProjectionChange }),
  z.strictObject({
    kind: z.literal('applied'),
    pluginId: id,
    receipt: ProjectionReceipt.nullable(),
  }),
])
type PersonSession = {
  channel: PersonChannel
  workspaceId?: string
  handle?: LifecycleWorkspace
  attaching: boolean
  lost: boolean
  failed: boolean
  ledgerV2?: boolean
  mutationNegotiated?: boolean
  preparations: Map<string, PreparedPluginMutation>
  transfers: Map<string, AbortController>
  legacyIds?: readonly string[]
  detaching?: Promise<void>
}
export async function servePersonPluginControl(options: {
  root: string
  key: string
  controller: PluginLifecycleController
  restartPlugin?: (id: string) => Promise<void>
  workspaceConnected?: (workspace: string) => void
  read(
    pluginId: string,
    connection: Awaited<ReturnType<PluginLifecycleController['screen']>['connection']>,
    workspaceId: string,
  ): Promise<unknown>
}) {
  if (!Hex.safeParse(options.key).success) throw new PluginSupervisorError('unavailable')
  await privateChild(options.root, 'person-control')
  const socket = pluginSocketPath(options.root, 'person-control', 'person.sock')
  ensureSocketFolder(options.root, socket)
  const path = localEndpoint(socket, 'person', options.key)
  if (isSocketFile() && Buffer.byteLength(path) > SOCKET_PATH_BYTES)
    throw new PluginSupervisorError('path-too-long')
  const channels = new Set<PersonChannel>(),
    sessions = new Set<PersonSession>()
  let closing = false
  const detach = (session: PersonSession): Promise<void> =>
    (session.detaching ??= (async () => {
      if (session.failed && session.channel.open) throw new PluginSupervisorError('cleanup-pending')
      const handle = session.handle
      session.handle = undefined
      try {
        if (handle) await options.controller.detach(handle)
        session.failed = false
      } catch {
        session.failed = true
        session.handle = handle
        throw new PluginSupervisorError('cleanup-pending')
      }
    })().finally(() => {
      session.detaching = undefined
    }))
  const server = createServer((socket: Socket) => {
    if (closing || channels.size >= 64) {
      socket.destroy()
      return
    }
    const challenge = randomBytes(32).toString('hex')
    socket.write(challenge + '\n')
    let negotiatedRefusals = false
    const disconnected = new AbortController()
    const channel = new PersonChannel(
      socket,
      challenge,
      'server',
      async (input, progress) => {
        const request = Request.parse(input)
        if (closing) throw new PluginSupervisorError('unavailable')
        if (request.kind === 'attach') {
          if (session.handle || session.attaching || session.lost || session.failed)
            throw new PluginSupervisorError('unavailable')
          // legacyCatalogueIds finds the catalogue by digest among those kept for this owner.
          session.legacyIds =
            request.catalogueDigest === undefined
              ? undefined
              : options.controller.legacyCatalogueIds(request.catalogueDigest)
          clearTimeout(authentication)
          session.attaching = true
          const tell = async (command: z.infer<typeof ConsumerCommand>): Promise<unknown> => {
            const id = command.kind === 'reconcile' ? command.change.pluginId : command.pluginId
            if (session.legacyIds && !session.legacyIds.includes(id)) return true
            if (!channel.open) return true
            try {
              return await channel.call(command)
            } catch (error) {
              if (!channel.open) return true
              throw error
            }
          }
          try {
            session.handle = await options.controller.attach({
              workspaceId: request.workspaceId,
              revoke: async (pluginId, installId) =>
                (await tell({ kind: 'revoke', pluginId, installId })) === true,
            })
          } catch (error) {
            session.attaching = false
            session.failed =
              error instanceof PluginSupervisorError && error.code === 'cleanup-pending'
            if (session.lost && !session.failed) sessions.delete(session)
            throw error
          }
          session.attaching = false
          clearTimeout(authentication)
          if (session.lost || closing) {
            await detach(session)
            throw new PluginSupervisorError('unavailable')
          }
          session.workspaceId = request.workspaceId
          options.workspaceConnected?.(request.workspaceId)
          return { personProtocol: 2 }
        }
        if (!session.handle || session.failed) throw new PluginSupervisorError('unavailable')
        const handle = session.handle
        if (
          'pluginId' in request &&
          session.legacyIds &&
          !session.legacyIds.includes(request.pluginId)
        )
          throw new PluginSupervisorError('incompatible')
        const visible = (id: string) => !session.legacyIds || session.legacyIds.includes(id)
        const visibleCards = async () =>
          (await options.controller.status()).cards.filter((card) => visible(card.id))
        const withTransfer = async <T>(
          requestId: string | undefined,
          pluginId: string,
          work: (transfer?: PluginArchiveTransfer) => Promise<T>,
        ): Promise<T> => {
          if (!requestId) return work()
          if (session.transfers.has(requestId)) throw new PluginSupervisorError('policy-refused')
          const abort = new AbortController()
          session.transfers.set(requestId, abort)
          try {
            const value = await work({
              signal: abort.signal,
              onProgress: (value) => {
                if (!abort.signal.aborted) progress?.({ ...value, requestId, id: pluginId })
              },
            })
            abort.signal.throwIfAborted()
            return value
          } finally {
            session.transfers.delete(requestId)
          }
        }
        switch (request.kind) {
          case 'cancel-transfer':
            session.transfers.get(request.requestId)?.abort()
            return true
          case 'mutation-status':
            if (!session.mutationNegotiated || !options.controller.requiresPreparedMutations())
              throw new PluginSupervisorError('incompatible')
            return { format: 1, catalogueDigest: request.catalogueDigest }
          case 'mutation-policy':
            negotiatedRefusals = true
            session.preparations.clear()
            session.mutationNegotiated = false
            if (!options.controller.requiresPreparedMutations())
              throw new PluginSupervisorError('incompatible')
            session.mutationNegotiated = true
            // Echo the window's catalogue identity for its local review. The owner checks
            // the selected release in its own catalogue when preparing the mutation.
            return { format: 1, catalogueDigest: request.catalogueDigest }
          case 'prepare-mutation': {
            if (!session.mutationNegotiated) throw new PluginSupervisorError('incompatible')
            const value = await options.controller.prepareMutation(
              handle,
              request.action,
              request.pluginId,
              request.releaseDigest,
              options.controller.mutationCatalogueDigest(),
            )
            // One preparation per plugin per session: a new one replaces the older one.
            for (const [key, old] of session.preparations)
              if (old.pluginId === request.pluginId) session.preparations.delete(key)
            const preparation = randomUUID()
            session.preparations.set(preparation, value)
            return { preparation }
          }
          case 'features':
            return {
              features: [
                ...PLUGIN_FRAMEWORK_FEATURES,
                'tool-health-v1',
                'tool-cause-v1',
                'tool-starting-v1',
                'startup-diagnostic-v1',
                'download-progress-v1',
                'removal-results-v1',
                'installation-evidence-v1',
                'updating-v1',
                KINDS_FEATURE,
                DICTATION_FEATURE,
                SPEAKING_FEATURE,
                SPEECH_READINESS_FEATURE,
                SPEECH_READY_FEATURE,
                ...(options.restartPlugin ? ['plugin-actions-v1'] : []),
                ...(options.controller.preparedMutationFeature()
                  ? ['authors-v1', 'prepared-mutations-v1']
                  : []),
              ],
            }
          case 'list':
            if (!session.legacyIds) throw new PluginSupervisorError('incompatible')
            return (await visibleCards()).map(
              ({ id, name, state, installed, priorityClamped }) => ({
                id,
                name,
                state,
                installed,
                ...(priorityClamped !== undefined ? { priorityClamped } : {}),
              }),
            )
          case 'list-v2':
            // Clients of older list kinds validate their reply strictly, so newer fields are
            // removed.
            return (await visibleCards()).map((card) => {
              const legacy = { ...card }
              delete legacy.unavailableReason
              delete legacy.startupDiagnostic
              delete legacy.toolsUnavailable
              delete legacy.toolsCause
              delete legacy.toolsPending
              return legacy
            })
          case 'list-tool-health':
            return (await visibleCards()).map((card) => {
              const health = { ...card }
              delete health.unavailableReason
              delete health.startupDiagnostic
              delete health.toolsCause
              delete health.toolsPending
              return health
            })
          case 'list-tool-cause':
            return (await visibleCards()).map((card) => {
              const legacy = { ...card }
              delete legacy.unavailableReason
              delete legacy.startupDiagnostic
              delete legacy.toolsPending
              if (!legacy.toolsUnavailable && legacy.state === 'Running') delete legacy.toolsCause
              return legacy
            })
          case 'list-startup-diagnostic':
            return (await visibleCards()).map((card) => {
              const legacy = { ...card }
              delete legacy.toolsPending
              if (!legacy.toolsUnavailable && legacy.state === 'Running') delete legacy.toolsCause
              return legacy
            })
          case 'list-tool-starting':
            return visibleCards()
          case 'list-display':
          case 'list-actions': {
            const status = await options.controller.status()
            const updating =
              request.kind === 'list-display' && request.updating ? status.updating : undefined
            const kindsOf = (id: string) => {
              const manifest = status.manifests.get(id)
              const kinds = manifest ? pluginKinds(manifest) : []
              return kinds.length ? { kinds } : {}
            }
            const cards = await Promise.all(
              status.cards
                .filter((card) => visible(card.id))
                .map(async (card) => ({
                  ...card,
                  ...(card.id === updating ? { unavailableReason: 'updating' } : {}),
                  ...(request.kind === 'list-display' && request.kinds ? kindsOf(card.id) : {}),
                  ...(options.restartPlugin &&
                  card.installed &&
                  (card.toolsUnavailable || card.state === 'Unavailable')
                    ? { action: await options.controller.action(card.id) }
                    : {}),
                })),
            )
            return request.kind === 'list-display' ? { cards, evidence: status.evidence } : cards
          }
          case 'plugin-action': {
            const action = await options.controller.action(request.pluginId)
            if (
              !options.restartPlugin ||
              !visible(request.pluginId) ||
              action?.id !== request.actionId
            )
              throw new PluginSupervisorError('incompatible')
            await options.restartPlugin(request.pluginId)
            return true
          }
          case 'refresh':
            for (const one of sessions) one.preparations.clear()
            await options.controller.refreshCatalogue(request.catalogueDigest)
            return true
          case 'update':
          case 'install':
            if (options.controller.requiresPreparedMutations())
              throw new PluginSupervisorError('incompatible')
            if (request.kind === 'install')
              await options.controller.install(handle, request.pluginId, request.operationId)
            else await options.controller.update(handle, request.pluginId, request.operationId)
            return true
          case 'install-prepared':
          case 'update-prepared': {
            if (!session.mutationNegotiated) throw new PluginSupervisorError('incompatible')
            const prepared = session.preparations.get(request.preparation)
            session.preparations.delete(request.preparation) // Consume even a failed attempt; no replay.
            const action = request.kind === 'install-prepared' ? 'install' : 'update'
            if (
              !prepared ||
              prepared.action !== action ||
              prepared.pluginId !== request.pluginId ||
              prepared.releaseDigest !== request.releaseDigest
            )
              throw new PluginSupervisorError('policy-refused')
            await withTransfer(request.requestId, request.pluginId, (transfer) =>
              action === 'install'
                ? options.controller.installPrepared(
                    handle,
                    request.pluginId,
                    prepared,
                    request.operationId,
                    transfer,
                  )
                : options.controller.updatePrepared(
                    handle,
                    request.pluginId,
                    prepared,
                    request.operationId,
                    transfer,
                  ),
            )
            return true
          }
          case 'uninstall':
          case 'uninstall-result-v1': {
            const outcome = await options.controller.uninstall(
              handle,
              request.pluginId,
              request.operationId,
            )
            return request.kind === 'uninstall' ? true : (outcome ?? true)
          }
          case 'screen': {
            const screen = options.controller.screen(handle, request.pluginId)
            return screen.installation
          }
          case 'configure-ledger':
            session.ledgerV2 = true
            return { format: 2, maxRevision: Number.MAX_SAFE_INTEGER }
          case 'apply':
            if (!session.ledgerV2 && request.revision > 4095)
              throw new PluginSupervisorError('incompatible')
            await options.controller.applyProfile(handle, request, disconnected.signal)
            return true
          case 'read': {
            const screen = options.controller.screen(handle, request.pluginId)
            if (screen.installation.installId !== request.installId)
              throw new PluginSupervisorError('unavailable')
            const revision = await options.controller.profileRevision(
              handle,
              request.pluginId,
              request.installId,
              session.ledgerV2 === true,
            )
            const snapshot = await options.read(
              request.pluginId,
              await screen.connection,
              screen.workspaceId,
            )
            // Check again after the async read: an uninstall or profile change may have happened.
            if (!options.controller.admitted(handle, request.pluginId, request.installId))
              throw new PluginSupervisorError('unavailable')
            if (
              revision !==
                (await options.controller.profileRevision(
                  handle,
                  request.pluginId,
                  request.installId,
                  session.ledgerV2 === true,
                )) ||
              !snapshot ||
              typeof snapshot !== 'object' ||
              Array.isArray(snapshot)
            )
              throw new PluginSupervisorError('unavailable')
            return { ...snapshot, configRevision: revision }
          }
          case 'dictation-plugins':
            return dictationPlugins(
              options.controller,
              visible,
              request.readiness ? handle : undefined,
            )
          case 'transcribe':
            return withTransfer(request.requestId, request.pluginId, (transfer) =>
              transcribeWith(
                options.controller,
                handle,
                request.pluginId,
                request.file,
                transfer!.signal,
              ),
            )
          case 'speaking-plugins':
            return speakingPlugins(
              options.controller,
              visible,
              request.readiness ? handle : undefined,
              request.readiness === 'with-ready',
            )
          case 'speak':
            return withTransfer(request.requestId, request.pluginId, (transfer) =>
              speakWith(
                options.controller,
                handle,
                request.pluginId,
                { file: request.file, agent: request.agent },
                transfer!.signal,
                (phase) => progress?.({ phase }),
              ),
            )
          case 'detach':
            await detach(session)
            return true
        }
      },
      () => negotiatedRefusals,
    )
    // Closed after 2 s without an attach request, so it can't hold one of the 64 slots.
    const authentication = setTimeout(() => channel.close(), 2000)
    const session: PersonSession = {
      channel,
      preparations: new Map(),
      transfers: new Map(),
      attaching: false,
      lost: false,
      failed: false,
    }
    sessions.add(session)
    channels.add(channel)
    channel.onClose(() => {
      disconnected.abort()
      clearTimeout(authentication)
      session.lost = true
      for (const abort of session.transfers.values()) abort.abort()
      void channel.settled().then(() => channels.delete(channel))
      // A session whose detach fails twice stays in `sessions`, so close() tries it again.
      if (!session.attaching)
        void detach(session)
          .catch(() => detach(session)) // An attempt begun while it was open is made again.
          .then(
            () => sessions.delete(session),
            () => undefined,
          )
    })
  })
  if (isSocketFile()) {
    const leftover = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (leftover?.isSocket()) {
      const stale = await new Promise<boolean>((resolve) => {
        const probe = createConnection(path)
        probe.once('connect', () => {
          probe.destroy()
          resolve(false)
        })
        probe.once('error', (error: NodeJS.ErrnoException) =>
          resolve(error.code === 'ECONNREFUSED'),
        )
      })
      if (stale) {
        const now = await lstat(path, { bigint: true }).catch(() => null)
        if (now && now.dev === leftover.dev && now.ino === leftover.ino) await unlink(path)
      }
    }
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const held = isSocketFile() ? await lstat(path, { bigint: true }) : null
  server.on('error', () => {
    for (const channel of channels) channel.close()
  })
  const endConsumers = () => {
    closing = true
    for (const channel of channels) channel.close()
  }
  return {
    path,
    async sendMessage(
      pluginId: string,
      message: ConversationMessage,
    ): Promise<ConversationMessageReceipt> {
      const session = [...sessions].find(
        (one) =>
          one.workspaceId === message.workspace &&
          one.handle &&
          !one.lost &&
          !one.failed &&
          one.channel.open,
      )
      if (!session) throw new Error('The app is not connected to this workspace.')
      return (await session.channel.call({
        kind: 'conversation-message',
        pluginId,
        message,
      })) as ConversationMessageReceipt
    },
    endConsumers,
    async close(options: { endConsumers?: boolean } = {}): Promise<void> {
      closing = true
      if (options.endConsumers) endConsumers()
      await Promise.allSettled([...sessions].map(detach))
      for (const channel of channels) channel.close()
      await Promise.all([...channels].map((channel) => channel.settled()))
      const result = await Promise.allSettled(
        [...sessions]
          .filter((session) => session.failed || session.detaching)
          .map((session) => detach(session)),
      )
      await new Promise<void>((resolve) => server.close(() => resolve()))
      const now = held && (await lstat(path, { bigint: true }).catch(() => null))
      if (held && now && now.dev === held.dev && now.ino === held.ino) await unlink(path)
      if (result.some((one) => one.status !== 'fulfilled'))
        throw new PluginSupervisorError('cleanup-pending')
    },
  }
}
export async function connectPersonPluginControl(options: {
  path: string
  key: string
  handle(input: unknown): Promise<unknown>
  signal?: AbortSignal
}): Promise<PersonChannel> {
  if (!Hex.safeParse(options.key).success) throw new PluginSupervisorError('unavailable')
  if (options.signal?.aborted)
    throw new PluginSupervisorError('unavailable', { cause: options.signal.reason })
  return new Promise((resolve, reject) => {
    const socket = createConnection(localEndpoint(options.path, 'person', options.key))
    let input = ''
    const cleanup = () => {
      socket.off('data', hello)
      socket.off('error', failed)
      socket.off('close', closed)
      options.signal?.removeEventListener('abort', cancelled)
    }
    const failed = (cause?: unknown) => {
      cleanup()
      socket.destroy()
      reject(new PluginSupervisorError('unavailable', { cause }))
    }
    const closed = () => failed()
    const cancelled = () => failed(options.signal?.reason)
    const hello = (bytes: Buffer) => {
      input += bytes.toString('utf8')
      if (input.length > 65 || !input.endsWith('\n')) {
        if (input.length > 65) failed()
        return
      }
      const challenge = input.trimEnd()
      if (!Hex.safeParse(challenge).success) return failed()
      cleanup()
      resolve(new PersonChannel(socket, challenge, 'client', options.handle))
    }
    socket.once('error', failed)
    socket.once('close', closed)
    options.signal?.addEventListener('abort', cancelled, { once: true })
    socket.on('data', hello)
  })
}
