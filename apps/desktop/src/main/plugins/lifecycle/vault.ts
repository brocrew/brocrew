import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { newerVersion } from '../../newer-version'
import { pathExists } from '../../recovery/files'
import { createRepoAwarePluginVerifier, type VerifiedPluginCatalogue } from '../package-verifier'
import type { PluginRelease, PluginTarget } from '../package-schema'
import { PLUGIN_LIMITS, pluginSha256 } from '../package-digests'
import {
  privateChild,
  immutableFile,
  verifyImmutableFile,
  sourceBytes,
  publishPrivateDirectory,
  removePrivateCode,
} from '../node-host-files'
import { PluginSupervisorError } from '../supervisor/protocol'
import { readJournal } from '../state/journal'

/** Immutable verified archive cache, distinct from mutable profiles/downloads. */
type VaultRelease = Pick<PluginRelease, 'id' | 'version' | 'manifestSha256'> & {
  archive: Pick<PluginRelease['archive'], 'sha256'>
}
type Retirement = { operationId: string; installId: string }
type PackageRetirement = Retirement & { removeCode(digest: string): Promise<void> }
export class PluginPackageVault {
  constructor(
    private readonly root: string,
    private readonly target: PluginTarget,
  ) {}
  private async checked(
    directory: string,
    release: Readonly<VaultRelease>,
    admitted?: VerifiedPluginCatalogue,
  ) {
    const catalogue = await sourceBytes(
      join(directory, 'catalogue.json'),
      PLUGIN_LIMITS.catalogueBytes,
    )
    const archive = await sourceBytes(join(directory, 'archive'), PLUGIN_LIMITS.archiveBytes)
    for (const [name, bytes] of [
      ['catalogue.json', catalogue],
      ['archive', archive],
    ] as const)
      await verifyImmutableFile(join(directory, name), bytes)
    const verified = createRepoAwarePluginVerifier({
      target: this.target,
    }).verifyCatalogue(catalogue)
    const entry = verified.entries.find(
      (one) => one.id === release.id && one.version === release.version,
    )
    if (
      !entry ||
      entry.archive.sha256 !== release.archive.sha256 ||
      entry.manifestSha256 !== release.manifestSha256
    )
      throw new PluginSupervisorError('unavailable')
    return (admitted ?? verified).verifyPackage(release.id, release.version, archive)
  }
  async stage(
    release: Readonly<PluginRelease>,
    archive: Uint8Array,
    catalogue: { bytes: Uint8Array },
  ) {
    const folder = await privateChild(this.root, 'package-vault')
    const kept = await publishPrivateDirectory(
      folder,
      release.archive.sha256,
      async (stage) => {
        await immutableFile(join(stage, 'archive'), archive)
        await immutableFile(join(stage, 'catalogue.json'), catalogue.bytes)
        // Retained for older-version readers; remove when those versions are no longer supported.
        await immutableFile(
          join(stage, 'catalogue.sha256'),
          Buffer.from(pluginSha256(catalogue.bytes)),
        )
      },
      async (directory) => {
        await this.checked(directory, release)
      },
    )
    return this.checked(kept, release)
  }
  async load(release: Readonly<VaultRelease>, admitted?: VerifiedPluginCatalogue) {
    const folder = await privateChild(this.root, 'package-vault', false)
    const directory = await privateChild(folder, release.archive.sha256, false)
    return this.checked(directory, release, admitted)
  }
  private async remove(
    release: Readonly<VaultRelease>,
    ownership: Retirement,
    beforeRetire?: () => Promise<void>,
  ): Promise<void> {
    const folder = await privateChild(this.root, 'package-vault')
    await removePrivateCode(folder, release.archive.sha256, {
      retirementId: `${ownership.operationId}-${ownership.installId}`,
      verifyPublished: async (directory) => {
        await this.checked(directory, release)
        await beforeRetire?.()
      },
    })
  }
  private async rollbackDigests(): Promise<ReadonlySet<string> | null> {
    const guard = 'state/lifecycle-guard'
    try {
      if (!(await pathExists(join(this.root, guard)))) return new Set()
      const { admitted, pending } = readJournal(await privateChild(this.root, guard, false))
      const kept = new Set([...admitted.values()].map((entry) => entry.release.archiveSha256))
      if (pending) kept.add(pending.next.release.archiveSha256)
      return kept
    } catch {
      // An unreadable rollback journal cannot prove that any archive is safe to remove.
      return null
    }
  }
  async retire(
    release: Readonly<VaultRelease>,
    action: 'install' | 'update' | 'uninstall',
    ownership: PackageRetirement,
  ): Promise<void> {
    const digest = release.archive.sha256
    // Uninstall and install recovery must clear even damaged unpacked code. Rollback needs the archive.
    if (action !== 'update') await ownership.removeCode(digest)
    const rollback = await this.rollbackDigests()
    if (!rollback) return
    if (action !== 'update' && !rollback.has(digest)) await this.remove(release, ownership)
    if (action !== 'install') await this.removeOlder(release, ownership, rollback).catch(() => {})
  }
  /** Under the mutation fence, remove previous versions proved by their own vault records. */
  private async removeOlder(
    release: Readonly<VaultRelease>,
    ownership: PackageRetirement,
    rollback: ReadonlySet<string>,
  ): Promise<void> {
    const folder = await privateChild(this.root, 'package-vault', false)
    const retirementId = `${ownership.operationId}-${ownership.installId}`
    const retiredPrefix = `.retired-${retirementId}-`
    const verifier = createRepoAwarePluginVerifier({ target: this.target })
    for (const name of await readdir(folder)) {
      try {
        if (name.startsWith(retiredPrefix)) {
          const digest = name.slice(retiredPrefix.length)
          if (!/^[a-f0-9]{64}$/.test(digest) || rollback.has(digest)) continue
          // A prior attempt at this operation already verified and moved this archive.
          await removePrivateCode(folder, digest, {
            retirementId,
            verifyPublished: async () => {
              throw new PluginSupervisorError('unavailable')
            },
          })
        } else if (
          /^[a-f0-9]{64}$/.test(name) &&
          name !== release.archive.sha256 &&
          !rollback.has(name)
        ) {
          const directory = await privateChild(folder, name, false)
          const catalogue = await sourceBytes(
            join(directory, 'catalogue.json'),
            PLUGIN_LIMITS.catalogueBytes,
          )
          const older = verifier
            .verifyCatalogue(catalogue)
            .entries.find(
              (entry) =>
                entry.id === release.id &&
                entry.archive.sha256 === name &&
                newerVersion(release.version, entry.version),
            )
          if (older) await this.remove(older, ownership, () => ownership.removeCode(name))
        }
      } catch {
        // An entry that cannot be verified or retired does not block the committed change.
      }
    }
  }
}
