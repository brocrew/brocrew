import {
  PLUGIN_ROOT_MARKER,
  pluginSlotRoot,
  selectsDefaultPlugins,
  type PluginStorageLayout,
} from './root-layout'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { isInside } from '@brobot2/shared/paths'
import { realPath } from './private-files'
import { isSocketFile } from './local-endpoint'
import { pluginSocketsPlaceable } from './socket-path'
import { refuse } from './supervisor/protocol'

const Slot = z.string().regex(/^[a-z][a-z0-9]{0,5}$/)
const Marker = z.strictObject({ format: z.literal(1), slot: Slot })
const Pins = z.strictObject({
  format: z.literal(1),
  selections: z
    .array(z.strictObject({ workspace: z.string().min(1).max(4096), slot: Slot }))
    .max(256),
})
const missing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'
const identity = (path: string) => (process.platform === 'win32' ? path.toLowerCase() : path)

/** Read only a bounded, unchanged regular file. Selection never creates or repairs configuration. */
function readRootSelectionBytes(
  path: string,
  limit: number,
  expectedLinks: 1 | 2 = 1,
): Buffer | undefined {
  let before
  try {
    before = lstatSync(path, { bigint: true })
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== BigInt(expectedLinks) ||
    before.size > BigInt(limit)
  )
    refuse()
  if (identity(realPath(dirname(path))) !== identity(dirname(path))) refuse()
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = fstatSync(fd, { bigint: true })
    if (opened.dev !== before.dev || opened.ino !== before.ino) refuse()
    const bytes = Buffer.alloc(limit + 1)
    let size = 0
    while (size < bytes.length) {
      const count = readSync(fd, bytes, size, bytes.length - size, null)
      if (!count) break
      size += count
    }
    const after = lstatSync(path, { bigint: true }),
      final = fstatSync(fd, { bigint: true })
    if (
      size > limit ||
      after.isSymbolicLink() ||
      after.nlink !== BigInt(expectedLinks) ||
      final.nlink !== BigInt(expectedLinks) ||
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      final.size !== before.size ||
      final.mtimeNs !== before.mtimeNs ||
      final.ctimeNs !== before.ctimeNs ||
      after.size !== final.size ||
      after.mtimeNs !== final.mtimeNs ||
      after.ctimeNs !== final.ctimeNs
    )
      refuse()
    return bytes.subarray(0, size)
  } finally {
    closeSync(fd)
  }
}

function record(path: string, limit: number): unknown | undefined {
  const bytes = readRootSelectionBytes(path, limit)
  return bytes === undefined ? undefined : JSON.parse(bytes.toString('utf8'))
}

/** The effective workspace selects a root only with two matching, independently kept records. */
export function workspacePluginRoot(options: {
  appData: string
  workspaceRoot: string
  defaultRoot: string
}): string {
  try {
    if (!isAbsolute(options.workspaceRoot)) refuse()
    const workspace = realpathSync.native(options.workspaceRoot)
    if (!lstatSync(workspace).isDirectory()) refuse()
    const parent = join(realPath(options.appData), '@brobot2')
    const markerValue = record(join(workspace, PLUGIN_ROOT_MARKER), 1024)
    const pinValue = record(join(parent, 'plugin-root-pins.json'), 64 * 1024)
    const pins = validatedRootPins(pinValue)
    const pin = pins.selections.find((entry) => identity(entry.workspace) === identity(workspace))
    if (selectsDefaultPlugins(markerValue !== undefined, pin !== undefined))
      return options.defaultRoot
    const marker = Marker.parse(markerValue)
    if (!pin || pin.slot !== marker.slot) refuse()
    return plannedPluginRoot(parent, workspace, pins.selections, marker.slot)
  } catch {
    refuse()
  }
}

/** Validate the exact root the reader would select, including a proposed offline enrollment. */
function plannedPluginRoot(
  parent: string,
  workspace: string,
  selections: Array<{ workspace: string; slot: string }>,
  slot: string,
): string {
  if (identity(realPath(parent)) !== identity(parent)) refuse()
  const root = pluginSlotRoot(parent, slot)
  if (isInside(workspace, root) || selections.some((entry) => isInside(entry.workspace, root)))
    refuse()
  if (isSocketFile() && !pluginSocketsPlaceable(root)) refuse()
  try {
    const stat = lstatSync(root)
    if (stat.isSymbolicLink() || !stat.isDirectory()) refuse()
  } catch (error) {
    if (!missing(error)) throw error
  }
  return root
}

/** Validate the complete pin map even when a partial target selection cannot be read. */
function validatedRootPins(value: unknown) {
  const pins = value === undefined ? { format: 1 as const, selections: [] } : Pins.parse(value)
  const folders = new Set<string>(),
    slots = new Set<string>()
  for (const entry of pins.selections) {
    if (
      !isAbsolute(entry.workspace) ||
      resolve(entry.workspace) !== entry.workspace ||
      folders.has(identity(entry.workspace)) ||
      slots.has(entry.slot)
    )
      refuse()
    folders.add(identity(entry.workspace))
    slots.add(entry.slot)
  }
  return pins
}

/** A bounded configuration snapshot; inactive trees are inspected only by the budgeted worker. */
export function pluginStorageLayout(
  appData: string,
  workspaceRoot: string,
  defaultRoot: string,
): PluginStorageLayout {
  const parent = join(realPath(appData), '@brobot2')
  const workspace = realPath(workspaceRoot)
  const pins = validatedRootPins(record(join(parent, 'plugin-root-pins.json'), 64 * 1024))
  return {
    marker: PLUGIN_ROOT_MARKER,
    defaultRoot,
    selections: pins.selections
      .filter((entry) => identity(entry.workspace) !== identity(workspace))
      .map((entry) => ({ workspace: entry.workspace, root: pluginSlotRoot(parent, entry.slot) })),
  }
}
