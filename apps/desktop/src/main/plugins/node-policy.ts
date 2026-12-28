import { verifiedPluginDigest, type VerifiedPluginPackage } from './package-verifier'
import { PluginHostError } from './node-host-files'

export function pluginNodePolicy(pkg: VerifiedPluginPackage) {
  if (!verifiedPluginDigest(pkg) || !pkg.compatibility.host) throw new PluginHostError('package')
  const manifest = pkg.manifest
  if (!manifest.server) throw new PluginHostError('package')
  return { env: manifest.id.toUpperCase().replaceAll('-', '_'), ...manifest.server }
}
