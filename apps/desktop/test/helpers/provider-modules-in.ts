import { idleOpencode } from './idle-opencode'
import { createProviderModules, type ProviderModuleInputs } from '../../src/main/providers'
import { homePathsForProvider } from '../../src/main/connections/homes'

const noProgram = (): never => {
  throw new Error('This test starts no program')
}

/** The product's providers over a scratch data folder, with the stand-ins a test names. */
export function providerModulesIn(
  userData: string,
  seams: {
    claude?: ProviderModuleInputs['claude']['home']
    codex?: ProviderModuleInputs['codex']['home']
    claudeProgram?: () => string
    codexCommand?: () => string
  } = {},
) {
  const command = seams.codexCommand ?? noProgram
  return createProviderModules((provider) => homePathsForProvider(userData, provider), {
    claude: {
      runtime: { program: seams.claudeProgram ?? noProgram },
      home: seams.claude ?? {},
      auth: {},
    },
    codex: { runtime: { command }, home: seams.codex ?? {}, auth: { command } },
    opencode: idleOpencode,
  })
}
