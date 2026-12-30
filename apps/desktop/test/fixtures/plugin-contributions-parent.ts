import type { VerifiedPluginPackage } from '../../src/main/plugins/package-verifier'

/** What the older controllers beside this file ask of a register that has gone since. */
export const pluginContributions = (pkg: VerifiedPluginPackage) => ({
  tools: pkg.manifest.server !== null && pkg.compatibility.tools,
})
const ignored = (...asked: unknown[]) => asked
export const createContributionRegistry = () => ({
  register: ignored,
  revoke: ignored,
  detach: ignored,
})
