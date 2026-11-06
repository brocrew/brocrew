import { retryNamedTemporaryRemoval } from '../profiles/sharedStore.js'
import { ToolError } from './schema.js'
import { explicitProfile, profileTab, usableProfile } from './common.js'
import type { ToolDef, ToolDeps } from './common.js'

const unavailable = () =>
  new ToolError('profile is unavailable — check Settings → Plugins → Chrome')
type SharedAccess = { authorization(name: string): string }
export function sharedAccess(deps: Pick<ToolDeps, 'store'>): SharedAccess | undefined {
  return (deps.store as unknown as { shared?: SharedAccess }).shared
}
/** Acting calls validate their explicitly supplied profile and tab before the operation. */
export function fenceToolDefs(defs: ToolDef[]): ToolDef[] {
  return defs.map((def) => ({
    ...def,
    async run(args, deps) {
      const profile = explicitProfile(args.profile)
      if (
        def.spec.name === 'delete_browser_profile' &&
        args.tabId === undefined &&
        args.windowOf === undefined &&
        !deps.store.get(profile) &&
        retryNamedTemporaryRemoval(deps.store, profile)
      )
        return { json: { deleted: profile } }
      if (def.spec.name === 'create_browser_profile') {
        if (deps.store.get(profile)) throw new ToolError(`profile "${profile}" already exists`)
      } else {
        try {
          usableProfile(deps, profile)
        } catch (error) {
          if (sharedAccess(deps)) throw unavailable()
          throw error
        }
      }
      for (const key of ['tabId', 'windowOf']) {
        if (typeof args[key] === 'string') profileTab(deps, profile, args[key] as string)
      }
      const call = deps.browser.agentCall
      if (!call) return def.run(args, deps)
      return deps.browser.agentCall!([profile], () => def.run(args, deps))
    },
  }))
}
