import { verifiedPluginDigest, type VerifiedPluginPackage } from './package-verifier'
import { PluginHostError } from './node-host-files'

export function pluginNodePolicy(pkg: VerifiedPluginPackage) {
  if (!verifiedPluginDigest(pkg) || !pkg.compatibility.host) throw new PluginHostError('package')
  const { id, server } = pkg.manifest
  if (!server) throw new PluginHostError('package')
  return { env: id.toUpperCase().replaceAll('-', '_'), ...server }
}
