import { NOT_A_SITE, readableSites, siteOf } from '../blockedSites.js'
import { isRecord } from '../shared/records.js'
import type { Express, Response } from 'express'
import type { Logger } from '../logger.js'
import { BrowserNotFoundError, ProfileInUseError } from '../browser/profileBrowser.js'
import type { ProfileBrowser } from '../browser/profileBrowser.js'
import {
  DESCRIPTION_MAX,
  FLAG_NAMES,
  PROFILE_NAME,
  ProfileStoreError,
  RENAME_ERRORS,
  checkDescription,
  isProfileName,
} from '../profiles/store.js'
import { ProfileInUseElsewhereError, RESERVED_PROFILE_NAME } from '../profiles/sharedStore.js'
import type { ProfileStore } from '../profiles/store.js'
import type { WindowTasks } from '../windows.js'
import { bareUrl } from '../tabs.js'
import type { TabRegistry } from '../tabs.js'
import type { ProfileOpener } from '../openWindow.js'
import { retryAsync } from '../../../shared/atomic-file.js'
export interface AdminDeps {
  store: ProfileStore
  browser: ProfileBrowser
  windows: WindowTasks
  opener: ProfileOpener
  logger: Logger
  version: string
  tabs: TabRegistry
}
const ADMIN_ERRORS = {
  body: 'The request body must be a JSON object with only the allowed fields.',
  name: 'Profile names are 1-32 characters of a-z, 0-9 and dash.',
  unknown: 'There is no such profile.',
  exists: 'A profile with that name already exists.',
  flags:
    'Give at least one of enabled, allowExtensions, allowSettings, allowSync, each true or false.',
  confirm: 'Type the profile name to confirm.',
  description: `The description must be plain text of at most ${DESCRIPTION_MAX} characters.`,
  inUse: 'The profile is open in another Chrome.',
  deleteInUse: 'Turn this profile off and wait for agent work to finish, then try again.',
  noBrowser: 'Install Google Chrome, then try again.',
  failed: 'The request could not be completed.',
} as const
type AdminCommand = (
  input: { body: unknown; profile?: unknown },
  res: Response,
  signal: AbortSignal,
) => void | Promise<void>
export function registerAdminRoutes(app: Express, deps: AdminDeps): void {
  const { store, browser } = deps
  app.use('/v1/profiles', (req, res, next) => {
    if (req.method === 'POST') {
      res.on('finish', () => {
        const parts = (req.originalUrl ?? req.url).split('?')[0].split('/').filter(Boolean).slice(2)
        const target =
          parts[0] && isProfileName(parts[0])
            ? parts[0]
            : parts.length === 0 && isRecord(req.body) && isProfileName(req.body.name)
              ? req.body.name
              : undefined
        deps.logger.info('admin action', {
          action: parts[1] ?? 'create',
          profile: target,
          actor: req.headers['x-brocrew-actor'] === 'panel' ? 'panel' : 'direct-bearer',
          origin: 'none',
          status: res.statusCode,
        })
      })
    }
    next()
  })
  const send = (res: Response, status: number, body: unknown): void => {
    const applied = res.locals.configuration && status >= 200 && status < 300
    res.status(applied ? 200 : status).json(applied ? { applied: true } : body)
  }
  const commands = new Map<string, AdminCommand>()
  const run = async (handle: AdminCommand, input: Parameters<AdminCommand>[0], res: Response) => {
    const request = new AbortController()
    const disconnected = () => request.abort()
    res.once('close', disconnected)
    try {
      await handle(input, res, request.signal)
    } finally {
      res.off('close', disconnected)
    }
  }
  const command = (action: string, path: string, handle: AdminCommand): void => {
    commands.set(action, handle)
    app.post('/v1' + path, (req, res) =>
      run(handle, { body: req.body, profile: req.params.name }, res),
    )
  }
  const fail = (res: Response, status: number, error: string): void => send(res, status, { error })
  const view = (
    name: string,
    sharedView = store.shared?.view,
  ): Record<string, unknown> | undefined => {
    const rec = store.get(name)
    if (!rec) return undefined
    const s = browser.state(name)
    const windowless = s?.windowOpen === false
    const shared = sharedView?.(name)
    return {
      ...rec,
      ...shared,
      ...(rec.deleting ? { status: 'deleting' } : {}),
      ...(windowless && shared?.inUseIn ? { inUseIn: undefined, reservedIn: shared.inUseIn } : {}),
      open: s !== null && !windowless,
      canClose: !!(s || shared?.inUseHere || (process.platform === 'darwin' && shared?.inUseIn)),
      closeStatus: browser.closeStatus?.(name, Boolean(shared?.inUseHere || shared?.inUseIn)),
      helperOff: rec.helper === 'off',
    }
  }
  const bodyOf = (input: unknown, allowed: readonly string[]): Record<string, unknown> | null => {
    const b = input === undefined || input === null ? {} : input
    return isRecord(b) && Object.keys(b).every((k) => allowed.includes(k)) ? b : null
  }
  const named = (name: unknown, res: Response): string | null => {
    if (!isProfileName(name)) {
      fail(res, 400, ADMIN_ERRORS.name)
      return null
    }
    if (!store.get(name)) {
      fail(res, 404, ADMIN_ERRORS.unknown)
      return null
    }
    return name
  }
  app.get('/healthz', (_req, res) => send(res, 200, { ok: true, version: deps.version }))
  const tabs = async (): Promise<AdminTab[]> => {
    const tabs = deps.tabs.list((name) => browser.state(name)?.generation ?? null).slice(0, 200)
    return Promise.all(
      tabs.map(async (tab) => ({
        id: tab.id,
        profile: tab.profile,
        url: bareUrl(tab.page.url()).slice(0, 2048),
        title: await Promise.race([
          tab.page.title().catch(() => ''),
          new Promise<string>((resolve) => {
            const timer = setTimeout(() => resolve(''), 250)
            timer.unref()
          }),
        ]).then((v) => v.slice(0, 512)),
      })),
    )
  }
  const profiles = async (res: Response) => {
    const lifetime = new AbortController()
    const disconnected = () => lifetime.abort()
    res.once('close', disconnected)
    try {
      const sharedView = await store.shared?.observeViews(lifetime.signal)
      return store.list().map((p) => view(p.name, sharedView))
    } finally {
      res.off('close', disconnected)
    }
  }
  app.get('/v1/tabs', async (_req, res) => send(res, 200, { tabs: await tabs() }))
  app.get('/v1/profiles', (_req, res, next) =>
    profiles(res)
      .then((records) => send(res, 200, { profiles: records }))
      .catch(next),
  )
  app.get('/v1/configuration', (_req, res, next) =>
    Promise.all([profiles(res), tabs()])
      .then(([records, currentTabs]) =>
        send(res, 200, {
          profiles: records,
          tabs: currentTabs,
          blockedSites: readableSites(store.blockedSites()),
        }),
      )
      .catch(next),
  )
  app.post('/v1/configuration', async (req, res) => {
    const { payload, configRevision } = req.body ?? {}
    if (!Number.isSafeInteger(configRevision) || configRevision < 0 || !isRecord(payload))
      return fail(res, 400, ADMIN_ERRORS.body)
    const { action, profile, ...body } = payload
    const handle = typeof action === 'string' ? commands.get(action) : undefined
    if (!handle) return fail(res, 400, ADMIN_ERRORS.body)
    res.locals.configuration = true
    try {
      await run(
        handle,
        { profile, body: action === 'create-profile' ? { ...body, name: profile } : body },
        res,
      )
    } catch (error) {
      fail(res, 500, error instanceof Error ? error.message : String(error))
    }
  })
  command('create-profile', '/profiles', ({ body: input }, res) => {
    const body = bodyOf(input, ['name', 'description'])
    if (!body) return fail(res, 400, ADMIN_ERRORS.body)
    if (typeof body.name !== 'string' || !PROFILE_NAME.test(body.name))
      return fail(res, 400, ADMIN_ERRORS.name)
    try {
      store.create(
        body.name,
        'panel',
        body.description === undefined ? {} : { description: checkDescription(body.description) },
      )
    } catch (e) {
      if (res.locals.configuration && !(e instanceof ProfileStoreError)) throw e
      if (e instanceof ProfileStoreError && /description/.test(e.message))
        return fail(res, 400, ADMIN_ERRORS.description)
      if (e instanceof ProfileStoreError && e.message === RESERVED_PROFILE_NAME)
        return fail(res, 400, RESERVED_PROFILE_NAME)
      return e instanceof ProfileStoreError && /already exists/.test(e.message)
        ? fail(res, 409, ADMIN_ERRORS.exists)
        : fail(res, 400, ADMIN_ERRORS.failed)
    }
    deps.logger.info('profile created', { by: 'panel' })
    send(res, 201, { profile: view(body.name) })
  })
  command('set-flags', '/profiles/:name/flags', async ({ profile, body: input }, res, signal) => {
    const name = named(profile, res)
    if (!name) return
    const body = bodyOf(input, FLAG_NAMES)
    if (!body || Object.keys(body).length === 0) return fail(res, 400, ADMIN_ERRORS.flags)
    if (Object.values(body).some((v) => typeof v !== 'boolean'))
      return fail(res, 400, ADMIN_ERRORS.flags)
    const before = store.get(name)
    store.setFlags(name, body as Partial<Record<(typeof FLAG_NAMES)[number], boolean>>)
    const extensionsChanged =
      body.allowExtensions !== undefined &&
      before !== undefined &&
      body.allowExtensions !== before.allowExtensions
    if (body.enabled === false || extensionsChanged)
      await browser
        .exclusive(name, () => browser.close(name, signal))
        .catch((error) => {
          if (!signal.aborted && res.locals.configuration) throw error
        })
    if (signal.aborted) return
    deps.logger.info('profile flags changed', { flags: Object.keys(body) })
    send(res, 200, { profile: view(name) })
  })
  commands.set('set-enabled', commands.get('set-flags')!)
  command('helper-on', '/profiles/:name/helper', async ({ profile, body }, res, signal) => {
    const name = named(profile, res)
    if (!name) return
    if (!bodyOf(body, [])) return fail(res, 400, ADMIN_ERRORS.body)
    store.setHelper(name, 'turning-on')
    await browser.turnHelperOn(name, signal).catch((error) => {
      if (!signal.aborted && res.locals.configuration) throw error
    })
    if (signal.aborted) return
    deps.logger.info('BroCrew helper turned on', { by: 'panel' })
    send(res, 200, { profile: view(name) })
  })
  for (const [action, blocked] of [
    ['block-site', true],
    ['unblock-site', false],
  ] as const)
    commands.set(action, async ({ body: input }, res) => {
      const body = bodyOf(input, ['site'])
      const site = typeof body?.site === 'string' ? siteOf(body.site) : undefined
      if (!site) return fail(res, 400, NOT_A_SITE)
      store.setBlockedSite(site, blocked)
      // Saved is enough here: a Chrome that doesn't take it now is asked again before agents use it.
      await Promise.all(store.list().map((p) => browser.blockSites?.(p.name)))
      deps.logger.info('blocked sites changed', { action })
      send(res, 200, {})
    })
  command('open-window', '/profiles/:name/open', async ({ profile, body }, res, signal) => {
    const name = named(profile, res)
    if (!name) return
    if (!bodyOf(body, [])) return fail(res, 400, ADMIN_ERRORS.body)
    try {
      await deps.opener.open(name, signal)
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof ProfileInUseElsewhereError) return fail(res, 409, e.message)
      if (e instanceof ProfileInUseError) return fail(res, 409, ADMIN_ERRORS.inUse)
      if (e instanceof BrowserNotFoundError) return fail(res, 409, ADMIN_ERRORS.noBrowser)
      if (res.locals.configuration) throw e
      deps.logger.warn('open window failed to open')
      return fail(res, 409, ADMIN_ERRORS.failed)
    }
    if (!signal.aborted) send(res, 202, { profile: view(name) })
  })
  command('close-profile', '/profiles/:name/close', async ({ profile, body }, res, signal) => {
    const name = named(profile, res)
    if (!name) return
    if (!bodyOf(body, [])) return fail(res, 400, ADMIN_ERRORS.body)
    try {
      await browser.requestClose(name, signal)
      if (!signal.aborted) {
        const current = view(name)
        if (current?.closeStatus === 'closing') return send(res, 202, { profile: current })
        if (current?.open || current?.inUseIn || current?.reservedIn || current?.closeStatus)
          return fail(res, 409, "Didn't close.")
        send(res, 200, { profile: current })
      }
    } catch (error) {
      if (signal.aborted) return
      if (res.locals.configuration) throw error
      fail(res, 409, ADMIN_ERRORS.failed)
    }
  })
  command('rename-profile', '/profiles/:name/rename', ({ profile, body: input }, res) => {
    const name = named(profile, res)
    if (!name) return
    const body = bodyOf(input, ['newName'])
    if (!body || typeof body.newName !== 'string') return fail(res, 400, ADMIN_ERRORS.body)
    try {
      store.rename(name, body.newName)
      browser.profileRenamed(name)
      send(res, 200, { profile: view(name) })
    } catch (error) {
      const message = error instanceof ProfileStoreError ? error.message : ''
      if (message === RENAME_ERRORS.invalid) return fail(res, 400, message)
      if (message === RENAME_ERRORS.duplicate || message === RENAME_ERRORS.deleting)
        return fail(res, 409, message)
      if (res.locals.configuration) throw error
      return fail(res, 409, ADMIN_ERRORS.failed)
    }
  })
  command('set-description', '/profiles/:name/description', ({ profile, body: input }, res) => {
    const name = named(profile, res)
    if (!name) return
    const body = bodyOf(input, ['description'])
    if (!body || typeof body.description !== 'string') return fail(res, 400, ADMIN_ERRORS.body)
    try {
      store.setDescription(name, body.description)
    } catch (e) {
      if (res.locals.configuration && !(e instanceof ProfileStoreError)) throw e
      return fail(
        res,
        400,
        e instanceof ProfileStoreError && /description/.test(e.message)
          ? ADMIN_ERRORS.description
          : ADMIN_ERRORS.failed,
      )
    }
    send(res, 200, { profile: view(name) })
  })
  command(
    'delete-profile',
    '/profiles/:name/delete',
    async ({ profile, body: input }, res, signal) => {
      const name = named(profile, res)
      if (!name) return
      const body = bodyOf(input, ['confirm', 'deleteConfirmation'])
      if (!body) return fail(res, 400, ADMIN_ERRORS.body)
      if (body.confirm !== name) return fail(res, 400, ADMIN_ERRORS.confirm)
      try {
        await browser.removeWhenIdle(
          name,
          async () => {
            if (store.shared?.view(name).shared === true) {
              if (typeof body.deleteConfirmation !== 'string')
                throw new ProfileStoreError('Review the global deletion warning first.')
              await store.shared.remove(name, body.deleteConfirmation)
            } else {
              store.setFlags(name, { enabled: false })
              await retryAsync(() => store.remove(name))
            }
          },
          signal,
        )
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof ProfileInUseElsewhereError) return fail(res, 409, error.message)
        if (error instanceof ProfileStoreError) return fail(res, 409, error.message)
        if (error instanceof ProfileInUseError) return fail(res, 409, ADMIN_ERRORS.deleteInUse)
        if (res.locals.configuration) throw error
        return fail(res, 409, ADMIN_ERRORS.failed)
      }
      deps.logger.info('profile deleted')
      send(res, 200, { deleted: name })
    },
  )
}

interface AdminTab {
  id: string
  profile: string
  url: string
  title: string
}
