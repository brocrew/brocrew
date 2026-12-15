import type { Express, Request, Response } from 'express'
import type { AccountStore, Cap } from './accounts.js'
import type { Google } from './google.js'
import type { SignIn, SignInError } from './signIn.js'
import type { Logger } from '../../shared/logger.js'

export interface AdminDeps {
  accounts: AccountStore
  google: Google
  signIn: SignIn
  logger: Logger
  version: string
  /** Whether this build can sign anyone in: the Google Cloud client was put in it. */
  configured: boolean
}
interface AdminView {
  configured: boolean
  signIn: { waiting: boolean; error: SignInError | null; link?: string }
  accounts: Array<{ email: string; caps: Cap[]; reconnect: boolean }>
  /** Something the person should be told that no tool call will say. */
  notice: 'damaged' | 'unconfirmed' | null
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const email = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 320

/** The settings page's routes. They carry the person's choices; agents never reach them. */
export function registerAdminRoutes(app: Express, deps: AdminDeps): void {
  const { accounts, google, signIn } = deps
  /** What the last Disconnect could not do, until the person's next change. */
  let unconfirmed = false
  const view = (): AdminView => ({
    configured: deps.configured,
    signIn: signIn.state(),
    accounts: accounts.list().map((one) => ({
      email: one.email,
      caps: one.caps,
      reconnect: one.reconnect,
    })),
    notice: unconfirmed ? 'unconfirmed' : accounts.damaged ? 'damaged' : null,
  })
  const bad = (res: Response) => res.status(400).json({ error: 'invalid' })

  app.get('/healthz', (_req, res) => res.json({ ok: true, version: deps.version }))
  app.get('/v1/configuration', (_req, res) => res.json(view()))
  app.post('/v1/configuration', async (req: Request, res: Response) => {
    const { payload, configRevision } = req.body ?? {}
    if (!Number.isSafeInteger(configRevision) || configRevision < 0 || !isRecord(payload))
      return bad(res)
    const { action, email: given, ...rest } = payload
    if (Object.keys(rest).length > 0) return bad(res)
    try {
      if (action === 'connect' && (given === undefined || email(given))) {
        unconfirmed = false
        await signIn.start(given as string | undefined)
      } else if (action === 'copy-link' && given === undefined) {
        // A sign-in already waiting keeps its address, so the copy is the link Connect opened.
        if (!signIn.state().waiting) await signIn.start(undefined, { browser: false })
      } else if (action === 'disconnect' && email(given)) {
        const gone = accounts.remove(given)
        if (!gone) return bad(res)
        google.forget(gone.email)
        unconfirmed = !(await google.revoke(gone.refreshToken))
        if (unconfirmed) deps.logger.warn('revoke not confirmed')
      } else return bad(res)
    } catch (error) {
      deps.logger.error('admin action failed', {
        action,
        errorName: error instanceof Error ? error.name : 'unknown',
      })
      return res.status(500).json({ error: 'unavailable' })
    }
    deps.logger.info('admin action', { action })
    res.json({ applied: true })
  })
  // Uninstalling ends every link at Google first; the folder is deleted after.
  app.post('/v1/before-remove', async (_req, res) => {
    // A sign-in still waiting must not link an account into a folder that is about to go.
    const answering = await signIn.close()
    const all = [...accounts.list()]
    const results = await Promise.all(all.map((one) => google.revoke(one.refreshToken)))
    // A code exchange that was under way may have made a grant we never saw: say so.
    res.json({
      notice:
        results.every(Boolean) && !answering
          ? null
          : 'Google may still list BroCrew. Remove it in your Google account’s third-party access.',
    })
  })
}
