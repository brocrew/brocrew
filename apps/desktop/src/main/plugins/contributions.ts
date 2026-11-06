import type { VerifiedPluginPackage } from './package-verifier'
import { hookSupport } from './hooks/definitions'

export function pluginContributions(pkg: VerifiedPluginPackage) {
  const manifest = pkg.manifest
  const contract = pkg.contract
  return Object.freeze({
    executor: contract.runtime,
    runtime: contract.runtime,
    mcp: contract.mcp,
    tools: pkg.compatibility.tools ? contract.tools : null,
    configuration: pkg.compatibility.ui ? (contract.settings ?? null) : null,
    settings: pkg.compatibility.ui ? (contract.settings ?? null) : null,
    cleanup: manifest.format === 3 ? (manifest.lifecycle.beforeRemove ?? null) : null,
    hooks: Object.freeze(
      manifest.format === 3
        ? (manifest.hooks ?? []).map((hook) =>
            Object.freeze({ ...hook, supported: false as const }),
          )
        : (manifest.hooks ?? []).map(hookSupport),
    ),
  })
}
