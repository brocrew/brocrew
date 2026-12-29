import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { strictPluginJson } from '../strict-json'
import { PluginTarget, PluginAuthors, parsePluginCatalogue } from '../package-schema'
import { PLUGIN_LIMITS, pluginSha256 } from '../package-digests'
import {
  immutableFile,
  privateChild,
  publishPrivateDirectory,
  sourceBytes,
  verifyImmutableFile,
} from '../node-host-files'
import { PluginSupervisorError } from '../supervisor/protocol'
import { readLocalRelease } from './local'
import { downloadPluginBytes, PLUGIN_LIST_URL, PluginDownloadError } from './download'
import { PluginListError } from './list-error'

const text = (maximum: number) =>
  z
    .string()
    .min(1)
    .max(maximum)
    .regex(/^[^\p{Cc}\p{Cs}\u2028\u2029]+$/u)
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const coreVersion = z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/)
const RepoList = z.strictObject({
  format: z.literal(1),
  entries: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
        name: text(128),
        description: text(240),
        version: text(80),
        minAppVersion: coreVersion,
        sourceCommit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
        targets: z
          .array(
            PluginTarget.extend({
              url: z.string().max(2048),
              sha256: sha,
              bytes: z.number().int().min(1).max(PLUGIN_LIMITS.archiveBytes),
              compression: z.enum(['tar', 'tar.gz']),
              manifestSha256: sha,
            }),
          )
          .min(1)
          .max(6),
      }),
    )
    .max(PLUGIN_LIMITS.catalogueEntries),
})
const RepoListV2 = RepoList.extend({
  format: z.literal(2),
  entries: z
    .array(
      RepoList.shape.entries.element.extend({
        authors: PluginAuthors.optional(),
        legacy: z.literal(true).optional(),
      }),
    )
    .max(PLUGIN_LIMITS.catalogueEntries),
})
const fail = (): never => {
  throw new PluginSupervisorError('unavailable')
}
function compatible(actual: string, minimum: string): boolean {
  const match = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-[0-9A-Za-z.-]+)?$/.exec(actual)
  if (!match) return fail()
  const current = match.slice(1).map(Number),
    required = minimum.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (current[i] !== required[i]) return current[i]! > required[i]!
  return true
}
export function parseRepoPluginList(input: Uint8Array, target: PluginTarget, appVersion: string) {
  const list = z
    .union([RepoList, RepoListV2])
    .parse(strictPluginJson(input, PLUGIN_LIMITS.catalogueBytes))
  if (new Set(list.entries.map((entry) => entry.id)).size !== list.entries.length) return fail()
  for (const entry of list.entries) {
    if (new Set(entry.targets.map((one) => one.os + '/' + one.cpu)).size !== entry.targets.length)
      return fail()
  }
  const releases = list.entries.flatMap((entry) => {
    const selected = entry.targets.find((one) => one.os === target.os && one.cpu === target.cpu)
    if (!selected || !compatible(appVersion, entry.minAppVersion)) return []
    return [
      {
        ...('authors' in entry && entry.authors ? { authors: entry.authors } : {}),
        ...('legacy' in entry && entry.legacy ? { legacy: true as const } : {}),
        id: entry.id,
        version: entry.version,
        sourceCommit: entry.sourceCommit,
        description: entry.description,
        platforms: [{ os: selected.os, cpu: selected.cpu }],
        archive: {
          url: selected.url,
          size: selected.bytes,
          sha256: selected.sha256,
          compression: selected.compression,
        },
        manifestSha256: selected.manifestSha256,
      },
    ]
  })
  const bytes = Buffer.from(JSON.stringify({ format: list.format, entries: releases }))
  return {
    format: list.format,
    entries: list.entries,
    releases: parsePluginCatalogue(bytes),
    bytes,
    sha256: pluginSha256(bytes),
  }
}
/** The endpoint is app-owned and fixed. Local inputs come only from trusted app launch code. */
export async function loadRepoPluginList(options: {
  root: string
  target: PluginTarget
  appVersion: string
  signal?: AbortSignal
  fixtureSource?: string
  devSource?: string
}) {
  if (options.devSource && options.fixtureSource) return fail()
  const input = options.devSource
    ? await readLocalRelease(options.devSource, ['catalogue.json'], PLUGIN_LIMITS.catalogueBytes)
    : options.fixtureSource
      ? await readLocalRelease(
          options.fixtureSource,
          ['catalogue.json'],
          PLUGIN_LIMITS.catalogueBytes,
        )
      : await downloadPluginBytes({
          url: PLUGIN_LIST_URL,
          maximum: PLUGIN_LIMITS.catalogueBytes,
          signal: options.signal,
        }).catch((error: unknown) => {
          throw new PluginListError(
            error instanceof PluginDownloadError && error.status === 404
              ? 'not-published'
              : 'fetch-error',
          )
        })
  // Private build only: a folder in this plugin root may stand in for some entries of the list.
  let parsed = parseRepoPluginList(input, options.target, options.appVersion)
  if (!options.devSource && !options.fixtureSource)
    try {
      const list = await withPrivate(options.root, input)
      parsed = parseRepoPluginList(list, options.target, options.appVersion)
    } catch (error) {
      // A folder that cannot be read or is wrong stands in for nothing: the public list stays.
      console.warn('The private plugin folder is not used.', error)
    }
  // The kept list is the public one, so nothing of the folder outlives it.
  await keep(options.root, 'repo-lists', input)
  return {
    ...parsed,
    saved: false,
    catalogue: await keep(options.root, 'repo-catalogues', parsed.bytes),
  }
}
/**
 * The public list, with the plugins named in `<root>/private-plugins/catalogue.json` taken from
 * that folder instead. Every other plugin, and everything else about them, stays as it is.
 */
async function withPrivate(root: string, input: Uint8Array): Promise<Uint8Array> {
  const folder = join(root, 'private-plugins')
  const file = join(folder, 'catalogue.json')
  const own = existsSync(file)
    ? (await sourceBytes(file, PLUGIN_LIMITS.catalogueBytes)).toString('utf8')
    : undefined
  if (own === undefined) return input
  type Entry = { id: string; targets: Array<{ url: string; sha256: string }> }
  const theirs = JSON.parse(Buffer.from(input).toString('utf8')) as { entries: Entry[] }
  const mine = (JSON.parse(own) as { entries: Entry[] }).entries.map((entry) => ({
    ...entry,
    targets: entry.targets.map((target) => ({
      ...target,
      // A name no server has: the download reads the file instead, and checks it as any other.
      url:
        'https://private.invalid' +
        pathToFileURL(join(folder, 'archives', target.sha256 + '.tar')).pathname,
    })),
  }))
  const ids = new Set(mine.map((entry) => entry.id))
  const entries = [...theirs.entries.filter((entry) => !ids.has(entry.id)), ...mine]
  return Buffer.from(JSON.stringify({ format: 2, entries }))
}
async function keep(root: string, folder: string, bytes: Uint8Array): Promise<string> {
  const kept = await publishPrivateDirectory(
    await privateChild(root, folder),
    pluginSha256(bytes),
    async (stage) => immutableFile(join(stage, 'catalogue.json'), bytes),
    async (directory) => verifyImmutableFile(join(directory, 'catalogue.json'), bytes),
  )
  return join(kept, 'catalogue.json')
}
/**
 * For a start without a network: the names and descriptions of the last list, and nothing to
 * install. Installed plugins run from their own verified packages, and a release withdrawn since
 * cannot come back. Versions up to 0.2.89 kept an older, shorter list beside the full one: format 1.
 */
export async function savedRepoPluginList(options: Parameters<typeof loadRepoPluginList>[0]) {
  const lists = join(options.root, 'repo-lists')
  const kept = await Promise.all(
    (await readdir(lists)).map(async (name) => ({
      file: join(lists, name, 'catalogue.json'),
      at: (await stat(join(lists, name))).mtimeMs,
    })),
  )
  for (const { file } of kept.sort((a, b) => b.at - a.at)) {
    // One left half saved, or by a newer version, does not stand in the way of the one before it.
    const saved = await sourceBytes(file, PLUGIN_LIMITS.catalogueBytes)
      .then((bytes) => parseRepoPluginList(bytes, options.target, options.appVersion))
      .catch(() => undefined)
    if (saved?.format !== 2) continue
    const bytes = Buffer.from(JSON.stringify({ format: 2, entries: [] }))
    return {
      ...saved,
      saved: true,
      releases: [],
      bytes,
      sha256: pluginSha256(bytes),
      catalogue: await keep(options.root, 'repo-catalogues', bytes),
    }
  }
  return fail()
}
