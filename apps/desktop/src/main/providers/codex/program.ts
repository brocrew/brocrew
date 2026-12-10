import { accessSync, constants } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/**
 * Spawned by absolute path, not from PATH: a Finder-launched app has launchd's minimal PATH, and
 * the version must match the vendored protocol types (CODEX_PROTOCOL_VERSION). Packaged builds copy
 * the vendor tree to extraResources: a native binary cannot run from inside app.asar.
 */

export interface BundledCodex {
  /** The npm package the binary ships in — an alias for `@openai/codex@<version>-<platform>`. */
  readonly package: string
  /** The rust target triple naming the vendor subdirectory. */
  readonly triple: string
  readonly binary: string
}

/**
 * Keyed `<platform>/<arch>`; each row is pinned in package.json optionalDependencies and
 * copied by electron-builder.yml, and codex-binary.test.ts holds the three together.
 */
export const BUNDLED_CODEX: Readonly<Record<string, BundledCodex>> = {
  'darwin/arm64': {
    package: '@openai/codex-darwin-arm64',
    triple: 'aarch64-apple-darwin',
    binary: 'codex',
  },
  'win32/x64': {
    package: '@openai/codex-win32-x64',
    triple: 'x86_64-pc-windows-msvc',
    binary: 'codex.exe',
  },
}

/** The directory under `process.resourcesPath` the packaged build copies the vendor tree to. */
export const PACKAGED_CODEX_DIR = 'codex-vendor'

/** What the resolver needs to know about where it runs. Plain data and seams, no `electron` import, so the module loads under node. */
export interface CodexBinaryContext {
  isPackaged: boolean
  resourcesPath: string
  platform: NodeJS.Platform
  arch: string
  resolvePackageJson?: (specifier: string) => string
}

export class CodexUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CodexUnavailableError'
  }
}

/** The package is an optional dependency, which an install can skip without failing. */
const DEV_RESTORE_HINT =
  'Run pnpm install and check that optional dependencies were not skipped ' +
  '(they are how the platform binary arrives).'

function defaultResolvePackageJson(specifier: string): string {
  // `import.meta.url` survives both worlds this module runs in: vitest executes it as real ESM,
  // and the electron-vite CJS main bundle gets it transformed to a __filename-based URL.
  return createRequire(import.meta.url).resolve(specifier)
}

export function resolveCodexBinary(context: CodexBinaryContext): string {
  const bundled = BUNDLED_CODEX[`${context.platform}/${context.arch}`]
  if (bundled === undefined) {
    // "running as": under Rosetta an arm64 Mac runs this process as x64, and the binary must match.
    throw new CodexUnavailableError(
      `Codex isn't available — this build bundles Codex for macOS arm64 and Windows x64 only, ` +
        `and the app is running as ${context.platform}/${context.arch}.`,
    )
  }

  const binary = context.isPackaged
    ? join(context.resourcesPath, PACKAGED_CODEX_DIR, bundled.triple, 'bin', bundled.binary)
    : devBinaryPath(context, bundled)

  try {
    // On Windows `X_OK` is checked as `F_OK` — it exists — which is what Windows can say.
    accessSync(binary, constants.X_OK)
  } catch {
    throw new CodexUnavailableError(
      `Codex isn't available — the bundled Codex binary is missing or not executable at ` +
        `${binary}. ${context.isPackaged ? 'Reinstall BroCrew to restore it.' : DEV_RESTORE_HINT}`,
    )
  }
  return binary
}

export interface CodexProgram {
  readonly path: string
  readonly from: 'carried'
}

export function resolveCodexProgram(context: CodexBinaryContext): CodexProgram {
  return { path: resolveCodexBinary(context), from: 'carried' }
}

function devBinaryPath(context: CodexBinaryContext, bundled: BundledCodex): string {
  const resolve = context.resolvePackageJson ?? defaultResolvePackageJson
  let packageJson: string
  try {
    packageJson = resolve(`${bundled.package}/package.json`)
  } catch {
    throw new CodexUnavailableError(
      `Codex isn't available — the ${bundled.package} package is not installed. ` +
        DEV_RESTORE_HINT,
    )
  }
  return join(dirname(packageJson), 'vendor', bundled.triple, 'bin', bundled.binary)
}
