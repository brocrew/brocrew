import type { Express, Request, Response } from 'express'
import type { Bridge } from '../bridge.js'
import type { Logger } from '../logger.js'
import { GROUP_ID, type SettingsStore } from '../settings.js'

export interface AdminDeps {
  bridge: Bridge
  settings: SettingsStore
  logger: Logger
  version: string
}
interface AdminSettings {
  read: boolean
  prefix: boolean
  groups: Array<{ jid: string; name: string; canWrite: boolean; watching: string[] }>
}
/** Inside the app's 45 seconds for an uninstall's log out; the bridge itself takes at most about 35. */
const UNINSTALL_MS = 40_000
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const actorOf = (req: Request): 'panel' | 'direct-bearer' =>
  req.headers['x-brocrew-actor'] === 'panel' ? 'panel' : 'direct-bearer'
const workspaceOf = (req: Request): string | undefined => req.get('X-BroCrew-Workspace')

/** The settings page's routes. They carry the person's choices; agents never reach them. */
export function registerAdminRoutes(app: Express, deps: AdminDeps): void {
  const { bridge, settings } = deps
  app.use('/v1', (req, res, next) => {
    if (req.method === 'POST')
      res.on('finish', () =>
        deps.logger.info('admin action', {
          action: req.path.slice(1),
          actor: actorOf(req),
          status: res.statusCode,
        }),
      )
    next()
  })
  const send = (res: Response, status: number, body: unknown): void => {
    const applied = res.locals.configuration && status >= 200 && status < 300
    res.status(applied ? 200 : status).json(applied ? { applied: true } : body)
  }
  type AdminCommand = (body: unknown, res: Response, workspace?: string) => void | Promise<void>
  const commands = new Map<string, AdminCommand>()
  const command = (action: string, path: string, handle: AdminCommand): void => {
    commands.set(action, handle)
    app.post('/v1' + path, (req, res) => handle(req.body, res, workspaceOf(req)))
  }
  const invalid = (res: Response): void => send(res, 400, { error: 'invalid' })
  const bodyOf = (input: unknown, allowed: readonly string[]): Record<string, unknown> | null => {
    const b = input === undefined || input === null ? {} : input
    return isRecord(b) && Object.keys(b).every((k) => allowed.includes(k)) ? b : null
  }
  const view = (workspace?: string): AdminSettings => {
    const current = settings.get(workspace)
    const writable = new Set(current.writable)
    return {
      read: current.read,
      prefix: current.prefix,
      groups: bridge.groups().map((group) => ({
        jid: group.jid,
        name: group.name,
        canWrite: writable.has(group.jid),
        watching: settings
          .subscriptions()
          .filter(
            (one) =>
              one.group === group.jid && (workspace === undefined || one.workspace === workspace),
          )
          .map((one) => one.label || one.conversation),
      })),
    }
  }
  const switched = (
    input: unknown,
    res: Response,
    workspace: string | undefined,
    change: (body: Record<string, unknown>) => void | false,
    allowed: readonly string[] = ['enabled'],
  ): void => {
    const body = bodyOf(input, allowed)
    if (!body || typeof body.enabled !== 'boolean') return invalid(res)
    try {
      if (change(body) === false) return invalid(res)
    } catch (error) {
      if (res.locals.configuration) throw error
      return invalid(res)
    }
    send(res, 200, view(workspace))
  }

  app.get('/healthz', (_req, res) => send(res, 200, { ok: true, version: deps.version }))
  app.get('/v1/status', (_req, res) => send(res, 200, bridge.status()))
  app.get('/v1/settings', (req, res) => send(res, 200, view(workspaceOf(req))))
  app.get('/v1/configuration', (req, res) =>
    send(res, 200, {
      status: bridge.status(),
      ...bridge.groupsReading(),
      ...view(workspaceOf(req)),
    }),
  )
  app.post('/v1/configuration', async (req, res) => {
    const { payload, configRevision } = req.body ?? {}
    if (!Number.isSafeInteger(configRevision) || configRevision < 0 || !isRecord(payload))
      return invalid(res)
    const { action, ...body } = payload
    const handle = typeof action === 'string' ? commands.get(action) : undefined
    if (!handle) return invalid(res)
    res.locals.configuration = true
    try {
      await handle(body, res, workspaceOf(req))
    } catch (error) {
      send(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  })
  command('refresh-groups', '/refresh-groups', async (body, res, workspace) => {
    if (!bodyOf(body, [])) return invalid(res)
    const read = bridge.refreshGroups()
    if (res.locals.configuration) {
      // The app takes one change from the page at a time, so this one only begins the reading; the
      // page follows it in what it reads.
      read.catch(() => undefined)
      return send(res, 200, {})
    }
    try {
      await read
      send(res, 200, view(workspace))
    } catch {
      send(res, 503, { error: 'unavailable' })
    }
  })
  command('link-phone', '/link', async (body, res) => {
    if (!bodyOf(body, [])) return invalid(res)
    if (!(await bridge.pair())) return send(res, 409, { error: 'state' })
    send(res, 200, bridge.status())
  })
  command('unlink-phone', '/unlink', (body, res) => {
    if (!bodyOf(body, [])) return invalid(res)
    const work = bridge.unlink()
    if (res.locals.configuration) return work.then(() => send(res, 200, {}))
    send(res, 202, {})
  })
  const beforeRemove = async (req: Request, res: Response): Promise<void> => {
    if (!bodyOf(req.body, [])) return invalid(res)
    const before = bridge.status()
    let timer: NodeJS.Timeout | undefined
    try {
      const done = await Promise.race([
        bridge.unlink().then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), UNINSTALL_MS)
        }),
      ])
      if (!done) return send(res, 504, { error: 'timeout' })
      const after = bridge.status()
      const confirmed =
        before.state === 'linked' &&
        before.removeOnPhone === false &&
        after.state === 'unlinked' &&
        after.removeOnPhone === false
      const noLink =
        (before.state === 'unlinked' || before.state === 'pairing') &&
        !before.removeOnPhone &&
        !after.removeOnPhone
      send(
        res,
        200,
        req.path === '/v1/uninstall'
          ? {}
          : {
              notice: noLink
                ? null
                : confirmed
                  ? 'WhatsApp’s device was logged out.'
                  : 'Logout was not confirmed. Open Linked devices on your phone and remove this device if it is still listed.',
            },
      )
    } finally {
      clearTimeout(timer)
    }
  }
  app.post(['/v1/uninstall', '/v1/before-remove'], (req, res, next) => {
    void beforeRemove(req, res).catch(next)
  })
  command('set-read', '/read', (body, res, workspace) =>
    switched(body, res, workspace, (body) => {
      settings.setRead(body.enabled as boolean, workspace)
    }),
  )
  command('set-prefix', '/prefix', (body, res, workspace) =>
    switched(body, res, workspace, (body) => {
      settings.setPrefix(body.enabled as boolean)
    }),
  )
  command('set-group-write', '/group-write', (body, res, workspace) =>
    switched(
      body,
      res,
      workspace,
      (body) => {
        const group = body.group
        if (
          typeof group !== 'string' ||
          !GROUP_ID.test(group) ||
          (body.enabled === true && !bridge.groups().some((one) => one.jid === group))
        )
          return false
        settings.setWritable(group, body.enabled as boolean, workspace)
      },
      ['group', 'enabled'],
    ),
  )
}
