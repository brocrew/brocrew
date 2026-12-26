import { PluginSupervisorError } from '../supervisor/protocol'
import { PluginVerificationError } from '../verification-error'
import {
  PluginDownloadError,
  downloadPluginBytes,
  pluginDownloadFailure,
} from '../catalogue/download'
import { PluginListError } from '../catalogue/list-error'
import { newerVersion } from '../../newer-version'
import { PLUGIN_LIMITS, pluginSha256 } from '../package-digests'
import { createRepoAwarePluginVerifier } from '../package-verifier'
import type { PluginRelease } from '../package-schema'
import type { Consent } from '../state/format'
import { z } from 'zod'
import { downloadPluginArchive } from './download'
import { refuse } from './refusals'
import type { AdmittedCatalogues } from './admitted-catalogues'
import type { PluginPackageVault } from './vault'
import type {
  LifecycleOptions,
  LifecycleWorkspace,
  ControllerWorkspace as Workspace,
  Installation,
  PluginArchiveTransfer,
  PreparedPluginMutation,
} from './types'

export const idSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)

/** The three things the preparation asks of the controller that owns the running plugins. */
interface PreparationPeers {
  current(id: string): Installation | undefined
  workspace(handle: LifecycleWorkspace): Workspace
  withPlugin<T>(id: string, work: () => Promise<T>): Promise<T>
}

/**
 * Which package a mutation is for and whether the catalogue allows it: the catalogue's identity,
 * the policy it implies (prepared mutations required or not, and its revision), the proof a
 * prepared mutation carries, and the lock a mutation runs under. It owns that policy; the options,
 * vault and admitted catalogues are the controller's, shared by reference.
 */
export class MutationPreparation {
  private preparedMutationPolicy?: Readonly<{ revision: number; required: boolean }>
  private get catalogueRevision(): number {
    return this.preparedMutationPolicy?.revision ?? 0
  }
  constructor(
    private readonly options: LifecycleOptions,
    private readonly vault: PluginPackageVault,
    private readonly admittedCatalogues: AdmittedCatalogues,
    private readonly peers: PreparationPeers,
  ) {}
  /**
   * The catalogue the controller opened with: verified completely before its provenance is
   * retained, its policy at revision 0, and the catalogue ids it admits.
   */
  initialize(): void {
    const catalogue = this.catalogue()
    this.preparedMutationPolicy = Object.freeze({
      revision: 0,
      required:
        catalogue.format === 2 || catalogue.entries.some((entry) => entry.authors !== undefined),
    })
    this.admittedCatalogues.retain(
      this.options.catalogue.bytes,
      catalogue.entries.map((one) => one.id),
    )
  }
  catalogueIdentity(): string {
    return pluginSha256(this.options.catalogue.bytes)
  }
  /** An unknown digest is incompatible. */
  legacyCatalogueIds(digest: string): readonly string[] {
    const ids = this.admittedCatalogues.get(digest)
    if (!ids) throw new PluginSupervisorError('incompatible')
    return ids
  }
  async refreshCatalogue(expectedDigest: string): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(expectedDigest) || !this.options.refreshCatalogue) return refuse()
    await this.mutationFence(async () => {
      const next = await this.options.refreshCatalogue!()
      if (
        next.repoCatalogueSha256 !== undefined &&
        pluginSha256(next.catalogue.bytes) !== next.repoCatalogueSha256
      )
        return refuse()
      const verified = createRepoAwarePluginVerifier({
        target: this.options.target,
      }).verifyCatalogue(next.catalogue.bytes)
      if (pluginSha256(next.catalogue.bytes) !== expectedDigest) {
        if (this.requiresPreparedMutations()) throw new PluginSupervisorError('source-mismatch')
        return refuse()
      }
      this.admittedCatalogues.retain(
        next.catalogue.bytes,
        verified.entries.map((one) => one.id),
      )
      this.preparedMutationPolicy = Object.freeze({
        revision: this.catalogueRevision + 1,
        required:
          verified.format === 2 || verified.entries.some((entry) => entry.authors !== undefined),
      })
      this.options.catalogue = next.catalogue
      this.options.repoCatalogueSha256 = next.repoCatalogueSha256
      this.options.names = next.names
    })
  }
  catalogue() {
    if (
      this.options.repoCatalogueSha256 !== undefined &&
      pluginSha256(this.options.catalogue.bytes) !== this.options.repoCatalogueSha256
    )
      return refuse()
    return createRepoAwarePluginVerifier({
      target: this.options.target,
    }).verifyCatalogue(this.options.catalogue.bytes)
  }
  async mutationPackage(id: string, transfer?: PluginArchiveTransfer) {
    const proof = this.options.catalogue,
      catalogue = this.catalogue()
    const release = catalogue.entries.find((entry) => entry.id === id)
    if (!release) throw new PluginSupervisorError('policy-refused')
    let bytes: Uint8Array | undefined
    const checked = await this.vault
      .load(release, catalogue)
      .catch(async () => {
        bytes = await (
          this.options.download ??
          ((entry, signal, onProgress) =>
            downloadPluginBytes({
              url: entry.archive.url,
              maximum: PLUGIN_LIMITS.archiveBytes,
              size: entry.archive.size,
              sha256: entry.archive.sha256,
              signal,
              onProgress,
            }))
        )(release, transfer?.signal ?? new AbortController().signal, (receivedBytes) =>
          transfer?.onProgress({
            phase: 'downloading',
            receivedBytes,
            totalBytes: release.archive.size,
          }),
        )
        transfer?.signal.throwIfAborted()
        transfer?.onProgress({
          phase: 'checking',
          receivedBytes: bytes.length,
          totalBytes: release.archive.size,
        })
        return catalogue.verifyPackage(id, release.version, bytes)
      })
      .catch((error) => {
        if (error instanceof PluginVerificationError || error instanceof PluginDownloadError)
          throw new PluginSupervisorError(pluginDownloadFailure(error), { cause: error })
        throw error
      })
    if (this.options.catalogue !== proof || checked.manifest.format !== 2)
      throw new PluginSupervisorError('policy-refused')
    return { proof, release, checked, bytes }
  }
  mutationPreflight(id: string, operationId: string, transfer?: PluginArchiveTransfer) {
    if (!idSchema.safeParse(id).success || !z.uuid().safeParse(operationId).success) return refuse()
    return this.requiresPreparedMutations() ? this.mutationPackage(id, transfer) : undefined
  }
  /**
   * When prepared mutations are required and `work` wrote nothing, a known refusal is rethrown as a
   * PluginSupervisorError after the lock is released.
   */
  async mutationFence<T>(work: () => Promise<T>, id?: string): Promise<T> {
    const locked = () =>
      this.options.state.withExclusive(async () => {
        if (!this.requiresPreparedMutations()) return { ok: true, value: await work() } as const
        const before = this.options.state.inspect()
        try {
          return { ok: true, value: await work() } as const
        } catch (error) {
          const after = this.options.state.inspect()
          if (after.sequence !== before.sequence || after.pending !== null) throw error
          if (
            error instanceof PluginSupervisorError &&
            ['policy-refused', 'source-mismatch', 'network', 'incompatible'].includes(error.code)
          )
            return { ok: false, error } as const
          if (
            error instanceof PluginVerificationError ||
            error instanceof PluginDownloadError ||
            error instanceof PluginListError
          )
            return {
              ok: false,
              error: new PluginSupervisorError(
                (error instanceof PluginDownloadError && error.kind === 'transport') ||
                  (error instanceof PluginListError && error.state === 'fetch-error')
                  ? 'network'
                  : 'policy-refused',
              ),
            } as const
          throw error
        }
      })
    const outcome = await (id === undefined ? locked() : this.peers.withPlugin(id, locked))
    if (!outcome.ok) throw outcome.error
    return outcome.value
  }
  /** Read-only capability advertisement: never joins or reads the state fence. */
  preparedMutationFeature(): boolean {
    if (!this.preparedMutationPolicy) throw new PluginSupervisorError('incompatible')
    return this.preparedMutationPolicy.required
  }
  requiresPreparedMutations(): boolean {
    const catalogue = this.catalogue()
    const required =
      catalogue.format === 2 || catalogue.entries.some((entry) => entry.authors !== undefined)
    if (!this.preparedMutationPolicy || this.preparedMutationPolicy.required !== required)
      throw new PluginSupervisorError('source-mismatch')
    return required
  }
  mutationCatalogueDigest(): string {
    return pluginSha256(this.options.catalogue.bytes)
  }
  requireMutationSource(digest: string): void {
    if (!this.requiresPreparedMutations()) throw new PluginSupervisorError('incompatible')
    if (digest !== this.mutationCatalogueDigest())
      throw new PluginSupervisorError('source-mismatch')
  }
  requirePreparation(
    id: string,
    action: 'install' | 'update',
    prepared: PreparedPluginMutation | undefined,
  ): void {
    if (!this.requiresPreparedMutations()) {
      if (prepared) throw new PluginSupervisorError('incompatible')
      return
    }
    if (!prepared || typeof prepared !== 'object') throw new PluginSupervisorError('policy-refused')
    this.requireMutationSource(prepared.catalogueDigest)
    const { sequence } = this.options.state.readWorkspaceAdmission()
    if (
      prepared.action !== action ||
      prepared.pluginId !== id ||
      prepared.sequence !== sequence ||
      prepared.catalogueRevision !== this.catalogueRevision ||
      prepared.installId !== (this.peers.current(id)?.installId ?? null) ||
      prepared.releaseDigest !== this.catalogue().entries.find((e) => e.id === id)?.archive.sha256
    )
      throw new PluginSupervisorError('policy-refused')
  }
  async prepareMutation(
    handle: LifecycleWorkspace,
    action: 'install' | 'update',
    id: string,
    releaseDigest: string,
    catalogueDigest: string,
    transfer?: PluginArchiveTransfer,
  ): Promise<PreparedPluginMutation> {
    this.peers.workspace(handle)
    this.requireMutationSource(catalogueDigest)
    if (this.catalogue().entries.find((e) => e.id === id)?.archive.sha256 !== releaseDigest)
      throw new PluginSupervisorError('policy-refused')
    const checked = await this.mutationPackage(id, transfer)
    if (checked.release.archive.sha256 !== releaseDigest)
      throw new PluginSupervisorError('policy-refused')
    return this.mutationFence(async () => {
      transfer?.signal.throwIfAborted()
      this.requireMutationSource(catalogueDigest)
      if (this.options.catalogue !== checked.proof)
        throw new PluginSupervisorError('policy-refused')
      const current = this.peers.current(id)
      if (
        (action === 'install' && current) ||
        (action === 'update' &&
          (!current || !newerVersion(checked.release.version, current.release.version)))
      )
        throw new PluginSupervisorError('policy-refused')
      return this.prepared(action, id, releaseDigest, catalogueDigest, current?.installId ?? null)
    })
  }
  /** The proof a mutation carries into its fence: the release, catalogue and state it was made for. */
  prepared(
    action: 'install' | 'update',
    pluginId: string,
    releaseDigest: string,
    catalogueDigest: string,
    installId: string | null,
  ): PreparedPluginMutation {
    const { sequence } = this.options.state.readWorkspaceAdmission()
    const { catalogueRevision } = this
    return Object.freeze({
      action,
      pluginId,
      releaseDigest,
      catalogueDigest,
      sequence,
      catalogueRevision,
      installId,
    })
  }
  /** The installed plugin and its newer listed release, if there is one for this computer. */
  newerRelease(id: string) {
    if (!this.requiresPreparedMutations()) return
    const before = this.peers.current(id),
      release = this.catalogue().entries.find((one) => one.id === id)
    if (!before || !release || release.legacy || !this.runsHere(release)) return
    if (newerVersion(release.version, before.release.version)) return { before, release }
  }
  runsHere(release: Readonly<PluginRelease>): boolean {
    const { os, cpu } = this.options.target
    return release.platforms.some((one) => one.os === os && one.cpu === cpu)
  }
  /** The preflight's package, or else the release downloaded and verified now. */
  async packageFor(
    catalogue: ReturnType<MutationPreparation['catalogue']>,
    release: Readonly<PluginRelease>,
    preflight: Awaited<ReturnType<MutationPreparation['mutationPackage']>> | undefined,
  ) {
    const bytes = preflight
      ? preflight.bytes
      : await (this.options.download ?? downloadPluginArchive)(
          release,
          new AbortController().signal,
        )
    const checked =
      preflight?.checked ?? catalogue.verifyPackage(release.id, release.version, bytes!)
    return { bytes, checked }
  }
  prepareOperation(operationId: string, consent: Omit<Consent, 'at'>) {
    const at = (this.options.now ?? Date.now)()
    return this.options.state.prepare({
      operationId,
      snapshot: null,
      consent: { ...consent, at },
    })
  }
  descriptor(install: Installation) {
    return {
      id: install.pluginId,
      version: install.release.version,
      manifestSha256: install.release.manifestSha256,
      archive: { sha256: install.release.archiveSha256 },
    }
  }
}
