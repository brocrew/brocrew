import { posix, sep } from 'node:path'
import { SkillRelease } from '../../shared/skills-catalogue'
import { PLUGIN_LIMITS, verifyPluginDigest, pluginSha256 } from './package-digests'
import { archiveFileExecutable, readPluginArchive } from './package-archive'
import {
  parsePluginCatalogue,
  parsePluginManifest,
  PluginTarget,
  type PluginApiRange,
  type AnyPluginManifest,
  normalizePluginManifest,
  type NormalizedPluginManifest,
  type PluginRelease,
} from './package-schema'
import { PLUGIN_FRAMEWORK_FEATURES } from './hooks/definitions'
import { refusePlugin } from './verification-error'

export interface PluginApiSupport {
  readonly major: number
  readonly minor: number
  readonly features: readonly string[]
}
export interface PluginVerifierOptions {
  readonly target: PluginTarget
  readonly appVersion?: string
  readonly apiSupport?: {
    readonly host: PluginApiSupport
    readonly tools: PluginApiSupport
    readonly ui: PluginApiSupport
  }
}
const packages = new WeakMap<object, string>()
export function verifiedPluginDigest(value: unknown): string | undefined {
  return value !== null && typeof value === 'object' ? packages.get(value) : undefined
}
export interface VerifiedPluginPackage<M extends AnyPluginManifest = AnyPluginManifest> {
  readonly manifest: Readonly<M>
  readonly contract: Readonly<NormalizedPluginManifest>
  readonly compatibility: Readonly<{ host: boolean; tools: boolean; ui: boolean }>
  readonly filePaths: readonly string[]
  /** Optional for older adapters; real verified archives retain their tar execute bits. */
  isExecutable?(path: string): boolean
  /** Copies keep callers from changing the bytes retained behind a verified result. */
  readFile(path: string): Uint8Array | undefined
}
export interface VerifiedPluginCatalogue {
  readonly format: 1 | 2 | 3
  readonly entries: readonly Readonly<PluginRelease>[]
  verifyPackage(id: string, version: string, downloaded: Uint8Array): VerifiedPluginPackage
}

export interface PluginPackageIntegrity {
  sha256: string
  bytes: number
  compression?: 'tar' | 'tar.gz'
}
export interface DirectPluginVerifierOptions {
  target: PluginTarget
  appVersion: string
  apiSupport?: PluginVerifierOptions['apiSupport']
}

/** A selected package's digest checks intact bytes, not its author's trust or identity. */
export function verifyPluginPackage(
  input: Uint8Array,
  expected: PluginPackageIntegrity,
  options: DirectPluginVerifierOptions,
): VerifiedPluginPackage {
  const target = PluginTarget.safeParse(options.target)
  if (!target.success) refusePlugin('target')
  const archive = Buffer.from(input)
  verifyPluginDigest(
    archive,
    { size: expected.bytes, sha256: expected.sha256 },
    Number.MAX_SAFE_INTEGER,
  )
  const files = readPluginArchive(
    archive,
    archive[0] === 0x1f && archive[1] === 0x8b ? 'tar.gz' : 'tar',
    true,
  )
  const manifestBytes = files.get('plugin.json')
  if (!manifestBytes) refusePlugin('invalid')
  const manifest = parsePluginManifest(manifestBytes)
  return verifiedContents(
    files,
    manifest,
    target.data,
    options.apiSupport ?? defaultSupport(),
    expected.sha256,
    options.appVersion,
  )
}

function checkAppVersion(manifest: AnyPluginManifest, appVersion: string | undefined): void {
  if (manifest.format === 3 && manifest.minAppVersion) {
    const actual = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(appVersion ?? '')
    if (!actual) refusePlugin('target')
    const current = actual.slice(1).map(Number)
    const minimum = manifest.minAppVersion.split('.').map(Number)
    let meets = true
    for (let i = 0; i < 3; i++) {
      if (current[i] === minimum[i]) continue
      meets = current[i]! > minimum[i]!
      break
    }
    if (!meets) refusePlugin('target')
  }
}

function defaultSupport() {
  const api = { major: 1, minor: 0, features: [] as string[] }
  return { host: { ...api, features: [...PLUGIN_FRAMEWORK_FEATURES] }, tools: api, ui: api }
}

function verifiedContents(
  files: ReadonlyMap<string, Buffer>,
  manifest: AnyPluginManifest,
  target: PluginTarget,
  support: NonNullable<PluginVerifierOptions['apiSupport']>,
  digest: string,
  appVersion?: string,
): VerifiedPluginPackage {
  if (!manifest.platforms.some((value) => value.os === target.os && value.cpu === target.cpu))
    refusePlugin('target')
  checkAppVersion(manifest, appVersion)
  const filePath = (path: string) =>
    manifest.format === 3 ? posix.normalize(sep === '\\' ? path.replaceAll('\\', '/') : path) : path
  const lookup = (path: string) => files.get(filePath(path))
  const inventory = new Set(['plugin.json', ...manifest.files.map((entry) => filePath(entry.path))])
  if (
    manifest.format === 3
      ? files.size !== inventory.size || [...files.keys()].some((path) => !inventory.has(path))
      : files.size !== manifest.files.length + 1
  )
    refusePlugin('digest')
  for (const entry of manifest.files) {
    const body = lookup(entry.path)
    if (!body) refusePlugin('digest')
    const size = 'bytes' in entry ? entry.bytes : entry.size
    verifyPluginDigest(
      body,
      { size, sha256: entry.sha256 },
      manifest.format === 3 ? Number.MAX_SAFE_INTEGER : PLUGIN_LIMITS.expandedBytes,
    )
  }
  if (manifest.format !== 3)
    for (const skill of manifest.skills) {
      const body = files.get(skill.path)
      if (!body) refusePlugin('invalid')
      const parsed = SkillRelease.safeParse({
        ...skill,
        body: decoded(body),
        bytes: body.length,
        sha256: manifest.files.find((value) => value.path === skill.path)?.sha256,
      })
      if (
        !parsed.success ||
        [parsed.data.body, parsed.data.description, parsed.data.reminder].some((text) =>
          text.includes('\0'),
        )
      )
        refusePlugin('invalid')
      const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/
        .exec(parsed.data.body)?.[1]
        ?.split(/\r?\n/)
        .filter((line) => line !== '')
      if (
        front?.length !== 2 ||
        !front.includes(`name: ${skill.name}`) ||
        !front.includes(`description: ${skill.description}`)
      )
        refusePlugin('invalid')
    }
  const host = manifest.format === 3 || compatible(manifest.hostApi, support.host)
  const result: VerifiedPluginPackage = Object.freeze({
    manifest: freeze(manifest),
    contract: freeze(normalizePluginManifest(manifest)),
    compatibility: Object.freeze({
      host,
      tools: host && (manifest.format === 3 || compatible(manifest.toolApi, support.tools)),
      ui: host && (manifest.format === 3 || compatible(manifest.uiApi, support.ui)),
    }),
    filePaths: Object.freeze([...files.keys()]),
    isExecutable(path: string) {
      return archiveFileExecutable(files, filePath(path))
    },
    readFile(path: string) {
      const body = lookup(path)
      return body === undefined ? undefined : Uint8Array.from(body)
    },
  })
  packages.set(result, digest)
  return result
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
function compatible(range: PluginApiRange | null, support: PluginApiSupport): boolean {
  return (
    range !== null &&
    range.major === support.major &&
    range.minMinor <= support.minor &&
    range.maxMinor >= support.minor &&
    range.requiredFeatures.every((feature) => support.features.includes(feature))
  )
}
function decoded(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return refusePlugin('invalid')
  }
}
/** Verify catalogue structure and each selected package's bytes. */
export function createRepoAwarePluginVerifier(options: PluginVerifierOptions) {
  const target = PluginTarget.safeParse(options.target)
  if (!target.success) refusePlugin('target')
  const defaultApi = { major: 1, minor: 0, features: [] as string[] }
  const support = structuredClone(
    options.apiSupport ?? {
      host: { ...defaultApi, features: [...PLUGIN_FRAMEWORK_FEATURES] },
      tools: defaultApi,
      ui: defaultApi,
    },
  )
  return Object.freeze({
    verifyCatalogue(input: Uint8Array): VerifiedPluginCatalogue {
      const bytes = Buffer.from(input)
      const entries = freeze(parsePluginCatalogue(bytes))
      const format = (JSON.parse(bytes.toString('utf8')) as { format: 1 | 2 | 3 }).format
      return Object.freeze({
        format,
        entries,
        verifyPackage(id: string, version: string, input: Uint8Array): VerifiedPluginPackage {
          const release = entries.find((value) => value.id === id && value.version === version)
          if (!release) refusePlugin('invalid')
          if (
            !release.platforms.some(
              (value) => value.os === target.data.os && value.cpu === target.data.cpu,
            )
          )
            refusePlugin('target')
          const pkg = verifyPluginPackage(
            input,
            {
              sha256: release.archive.sha256,
              bytes: release.archive.size,
              compression: release.archive.compression,
            },
            {
              target: target.data,
              appVersion: options.appVersion ?? '',
              apiSupport: support,
            },
          )
          if (
            pkg.manifest.id !== id ||
            pkg.manifest.version !== version ||
            pluginSha256(pkg.readFile('plugin.json')!) !== release.manifestSha256
          )
            refusePlugin('digest')
          return pkg
        },
      })
    },
  })
}
