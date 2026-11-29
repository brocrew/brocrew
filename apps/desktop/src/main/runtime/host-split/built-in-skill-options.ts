import type { ProviderRuntimeContext } from '@brobot2/runtime'
import type { PreparedBuiltInSkills } from '../../skills/prepare-built-in-skills'

export function builtInSkillOptions(
  prepared: PreparedBuiltInSkills | undefined,
  deps: Pick<ProviderRuntimeContext, 'beforeSkillDiscovery'>,
): Pick<ProviderRuntimeContext, 'builtInSkills' | 'sharedSkillsRoot' | 'beforeSkillDiscovery'> {
  if (!prepared) return {}
  return {
    builtInSkills: prepared.context,
    ...(prepared.sharedRoot
      ? {
          sharedSkillsRoot: prepared.sharedRoot,
          beforeSkillDiscovery: deps.beforeSkillDiscovery,
        }
      : {}),
  }
}
