import { newerVersion } from '../../newer-version'
import type { PluginManifest, PluginRelease } from '../package-schema'
import type { WorkspaceAdmission } from '../state/store'
import { toolsCause } from '../startup-failure'
import { PluginSupervisorError } from '../supervisor/protocol'
import type { PluginCard, PluginStartupDiagnostic } from '../../../shared/plugin-settings'
import type { LifecycleOptions, Running } from './types'

const refuse = (): never => {
  throw new PluginSupervisorError('unavailable')
}

/** What the lifecycle controller knows of a plugin's run when Settings describes it. */
export interface PluginCardFacts {
  options: Pick<
    LifecycleOptions,
    'names' | 'target' | 'toolsUnavailable' | 'toolsPending' | 'toolsCause'
  >
  runs: ReadonlyMap<string, Running>
  cleanup: ReadonlySet<string>
  blocks: ReadonlyMap<string, symbol>
  startFailures: ReadonlyMap<string, string>
  startDiagnostics: ReadonlyMap<string, PluginStartupDiagnostic>
}

/** One plugin's Settings card from the committed state, the admitted catalogue and its run. */
export function pluginCard(
  id: string,
  activations: WorkspaceAdmission['installations'],
  releases: readonly PluginRelease[],
  pending: WorkspaceAdmission['pending'],
  facts: PluginCardFacts,
): PluginCard {
  const active = activations.find((one) => one.pluginId === id),
    release = releases.find((one) => one.id === id)
  const name = facts.options.names[id] ?? id
  if (typeof name !== 'string' || !name.length || name.length > 128 || /[\r\n\0]/.test(name))
    return refuse()
  return {
    id,
    name,
    ...(active ? { installedVersion: active.release.version } : {}),
    ...(active &&
    release &&
    newerVersion(release.version, active.release.version) &&
    release.platforms.some(
      (one) => one.os === facts.options.target.os && one.cpu === facts.options.target.cpu,
    )
      ? { updateVersion: release.version }
      : {}),
    ...(facts.runs.get(id)?.priorityClamped !== undefined
      ? { priorityClamped: facts.runs.get(id)!.priorityClamped }
      : {}),
    ...(!facts.cleanup.has(id) &&
    !facts.blocks.has(id) &&
    facts.runs.has(id) &&
    !facts.runs.get(id)!.ended &&
    (facts.options.toolsUnavailable?.(id) || facts.options.toolsPending?.(id))
      ? {
          ...(facts.options.toolsUnavailable?.(id) ? { toolsUnavailable: true as const } : {}),
          ...(toolsCause(facts.options.toolsPending?.(id))
            ? { toolsPending: facts.options.toolsPending!(id) }
            : {}),
          ...(toolsCause(facts.options.toolsCause?.(id))
            ? { toolsCause: facts.options.toolsCause!(id) }
            : {}),
        }
      : {}),
    // An installed plugin that failed to start says why on the agents' plugin line.
    ...(active &&
    !facts.runs.has(id) &&
    !facts.cleanup.has(id) &&
    !facts.blocks.has(id) &&
    facts.startFailures.has(id)
      ? { toolsCause: facts.startFailures.get(id)! }
      : {}),
    ...(pending?.next?.pluginId === id
      ? { unavailableReason: 'operation-pending' }
      : facts.startFailures.has(id) || facts.startDiagnostics.has(id)
        ? {
            unavailableReason: 'plugin-start',
            startupDiagnostic: facts.startDiagnostics.get(id),
          }
        : facts.cleanup.has(id) || facts.blocks.has(id)
          ? { unavailableReason: 'cleanup-pending' }
          : {}),
    installed:
      !!active ||
      (['uninstall', 'update'].includes(pending?.request.consent.action ?? '') &&
        pending?.next?.pluginId === id),
    state:
      facts.cleanup.has(id) || facts.blocks.has(id) || facts.startFailures.has(id)
        ? 'Unavailable'
        : active
          ? facts.runs.has(id) && !facts.runs.get(id)!.ended
            ? 'Running'
            : 'Installed'
          : release?.platforms.some(
                (one) => one.os === facts.options.target.os && one.cpu === facts.options.target.cpu,
              )
            ? 'Available'
            : 'Unavailable',
  } as PluginCard
}

/** The cards with what each installed plugin's manifest adds to them, and those manifests. */
export async function withDeclarations(
  cards: readonly PluginCard[],
  declarations: (id: string) => Promise<PluginManifest | undefined>,
) {
  const manifests = new Map<string, PluginManifest>()
  return {
    manifests,
    cards: await Promise.all(
      cards.map(async (card): Promise<PluginCard> => {
        const manifest = await declarations(card.id)
        if (manifest) manifests.set(card.id, manifest)
        const removal = manifest?.removal
        return {
          ...card,
          uninstallDeletesData: removal?.data === 'delete',
          ...(removal ? { uninstallNote: removal.note } : {}),
        }
      }),
    ),
  }
}
