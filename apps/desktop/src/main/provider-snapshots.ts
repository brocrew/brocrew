import { ipcMain } from './app-ipc'
import { providerSchema, SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import {
  PROVIDER_SNAPSHOTS_CHANNELS,
  sizeOf,
  type KeptPart,
  type ProviderSnapshot,
  type ProviderSnapshotFile,
  type SnapshotAnswer,
  type SnapshotCatalogue,
  type SnapshotPart,
} from '../shared/provider-snapshots'
import { providerKnowledge } from './providers/index'

/**
 * Read from the bundled captures (?raw JSON imports); no provider program is started.
 */

/** Getters, so a platform's capture is decoded only when read. */
function lazyFilesFor(platform: NodeJS.Platform): Readonly<Record<Provider, ProviderSnapshotFile>> {
  const files = {} as Record<Provider, ProviderSnapshotFile>
  for (const provider of SUPPORTED_PROVIDERS) {
    Object.defineProperty(files, provider, {
      enumerable: true,
      get: () => providerKnowledge[provider].snapshot.fileFor(platform),
    })
  }
  return files
}
export const SNAPSHOT_FILES_BY_PLATFORM = {
  linux: lazyFilesFor('linux'),
  macos: lazyFilesFor('darwin'),
}

/**
 * Every platform other than Linux shows the macOS capture.
 */
export function capturedOnFor(platform: NodeJS.Platform): 'linux' | 'macos' {
  return platform === 'linux' ? 'linux' : 'macos'
}

export function snapshotFilesFor(
  platform: NodeJS.Platform,
): Readonly<Record<Provider, ProviderSnapshotFile>> {
  return SNAPSHOT_FILES_BY_PLATFORM[capturedOnFor(platform)]
}

export const SNAPSHOT_FILES = snapshotFilesFor(process.platform)

/** A part with tools takes its text from its tools' texts joined. */
function partOf(kept: KeptPart, texts: Readonly<Record<string, string>>): SnapshotPart {
  const tools = kept.tools?.map((tool) => {
    const text = texts[tool.text] ?? ''
    return { name: tool.name, text, chars: sizeOf(text).chars }
  })
  const text =
    tools === undefined ? (texts[kept.text] ?? '') : tools.map((tool) => tool.text).join('\n')
  return {
    id: kept.id,
    title: kept.title,
    where: kept.where,
    when: kept.when,
    text,
    ...sizeOf(text),
    ...(tools === undefined ? {} : { tools }),
    ...(kept.varies === undefined ? {} : { varies: kept.varies }),
  }
}

/**
 * An uncaptured model answers not found with the captured list, never another model's parts.
 */
export function snapshotFor(
  provider: Provider,
  model: string | null,
  files: Readonly<Record<Provider, ProviderSnapshotFile>> = SNAPSHOT_FILES,
): SnapshotAnswer {
  const file = files[provider]
  const asked = model ?? file.defaultModel
  const models = Object.keys(file.models)
  const bare =
    asked === null ? null : (providerKnowledge[provider].snapshot.modelForLookup?.(asked) ?? asked)
  const entries = Object.entries(file.models)
  const entry =
    bare === null
      ? undefined
      : (entries.find(([id]) => id === asked) ??
        entries.find(([id]) => id === bare) ??
        entries.find(([, one]) => one.alsoCalled.includes(bare)))
  if (entry === undefined) {
    return {
      found: false,
      why:
        asked === null
          ? `No model was named, and ${file.label} names no default.`
          : `${asked} was not captured ${file.label}.`,
      models,
    }
  }
  const [id, one] = entry
  const parts = one.parts.map((kept) => partOf(kept, file.texts))
  // What is in front of the model before it asks for anything: a tool loaded on demand is
  // not.
  const whole = sizeOf(
    parts
      .filter((part) => part.when !== 'when-loaded')
      .map((part) => part.text)
      .join('\n'),
  )
  const snapshot: ProviderSnapshot = {
    provider,
    version: file.version,
    label: file.label,
    model: id,
    shape: one.shape,
    notes: file.notes,
    parts,
    ...whole,
  }
  return { found: true, snapshot }
}

export function snapshotCatalogue(
  files: Readonly<Record<Provider, ProviderSnapshotFile>> = SNAPSHOT_FILES,
): SnapshotCatalogue[] {
  return SUPPORTED_PROVIDERS.map((provider) => {
    const file = files[provider]
    return {
      provider,
      version: file.version,
      label: file.label,
      defaultModel: file.defaultModel,
      notes: file.notes,
      models: Object.entries(file.models).map(([model, one]) => ({
        model,
        shape: one.shape,
        alsoCalled: one.alsoCalled,
      })),
    }
  })
}

export function startProviderSnapshots(): void {
  ipcMain.handle(PROVIDER_SNAPSHOTS_CHANNELS.list, (): SnapshotCatalogue[] => snapshotCatalogue())
  ipcMain.handle(
    PROVIDER_SNAPSHOTS_CHANNELS.forModel,
    (_event, provider: unknown, model: unknown): SnapshotAnswer => {
      const parsed = providerSchema.safeParse(provider)
      if (!parsed.success) {
        return {
          found: false,
          why: `A provider is ${providerSchema.options.join(' or ')}.`,
          models: [],
        }
      }
      return snapshotFor(parsed.data, typeof model === 'string' && model !== '' ? model : null)
    },
  )
}
