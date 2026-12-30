import type { NativeImage } from 'electron'
import type { Rgba } from '../shared/themes/colour'
import {
  defaultDockLabelColours,
  defaultDockLabelName,
  dockLabelBand,
  dockLabelInk,
  dockLabelName,
  isDockLabelColour,
  type DockLabel,
  type DockLabelChange,
  type DockLabelColour,
  type DockLabelWorkspace,
} from '../shared/dock-label'
import { lstat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { readThemeFile, type ThemeFileRead } from './themes/files'
import { bitmapRedIndex } from './themes/picture-samples'
import { themeDirectory, writeWorkspaceFile } from './themes/state'
import { WORKSPACE_FILE } from './data-folder'
import { ownNameIn, workspaceNameOf, workspacesIn } from './workspaces'
import { samePath } from './same-folder'

/**
 * The workspace's short name on a band over the app icon. index.ts shows it with `setIcon`
 * alone, so the Dock's count badge and bounce stay untouched.
 */

export const DOCK_LABEL_FILE = 'dock-label.json'

/** What the file says; anything it doesn't say plainly is the default. */
interface Saved {
  readonly on?: boolean
  readonly name?: string
  readonly colour?: DockLabelColour
}

/**
 * Undefined for a missing, unreadable, non-regular, oversized or non-JSON file, or a folder
 * that can't be resolved. Opened non-blocking so a pipe can't stall the read. Also used by
 * transcript-retention.
 */
export async function readSmallJson(
  folder: string,
  name: string,
  maximum: number,
): Promise<unknown> {
  const read = await readSmallFile(folder, name, maximum)
  return read?.ok ? jsonIn(read.bytes) : undefined
}

/** The bounded read itself, or `null` when the folder could not be resolved. */
async function readSmallFile(
  folder: string,
  name: string,
  maximum: number,
): Promise<ThemeFileRead | null> {
  const root = await themeDirectory(folder)
  return root ? readThemeFile(root, name, maximum) : null
}

function jsonIn(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown
  } catch {
    return undefined
  }
}

export const DOCK_LABEL_FILE_BYTES = 4096

export async function readDockLabelFile(folder: string): Promise<Saved> {
  return savedFrom(await readSmallJson(folder, DOCK_LABEL_FILE, DOCK_LABEL_FILE_BYTES))
}

/**
 * A read the system refused (such as permissions), or a state folder that can't be resolved,
 * fails the save, so that file is not replaced unread. A missing, oversized, non-regular or
 * malformed file starts from empty.
 */
async function dockLabelToKeep(folder: string): Promise<Saved> {
  const read = await readSmallFile(folder, DOCK_LABEL_FILE, DOCK_LABEL_FILE_BYTES)
  if (read === null) throw new Error('unavailable workspace state folder')
  if (!read.ok && 'refused' in read && read.refused !== undefined) throw read.refused
  return read.ok ? savedFrom(jsonIn(read.bytes)) : {}
}

function savedFrom(said: unknown): Saved {
  if (typeof said !== 'object' || said === null || Array.isArray(said)) return {}
  const fields = said as Record<string, unknown>
  const name = typeof fields.name === 'string' ? dockLabelName(fields.name) : ''
  return {
    ...(typeof fields.on === 'boolean' ? { on: fields.on } : {}),
    ...(name ? { name } : {}),
    ...(isDockLabelColour(fields.colour) ? { colour: fields.colour } : {}),
  }
}

export async function writeDockLabelFile(folder: string, saved: Saved): Promise<void> {
  await writeWorkspaceFile(folder, DOCK_LABEL_FILE, `${JSON.stringify(saved, null, 2)}\n`)
}

/** The label a workspace shows: what its file says, else what its name gives. */
export function dockLabelOf(
  saved: Saved,
  workspaceName: string,
  startingColour?: DockLabelColour,
): DockLabel {
  const name = defaultDockLabelName(workspaceName)
  const colour = startingColour ?? defaultDockLabelColours([{ key: '', name }]).get('')!
  return {
    on: saved.on ?? true,
    name: saved.name ?? name,
    colour: saved.colour ?? colour,
    defaults: { name, colour },
  }
}

/** A change applied to what the file says; a name that shows nothing goes back to the default. */
function changedDockLabel(saved: Saved, change: DockLabelChange): Saved {
  const next: { on?: boolean; name?: string; colour?: DockLabelColour } = { ...saved }
  if (change.on !== undefined) next.on = change.on
  if (change.name !== undefined) {
    const name = change.name === null ? '' : dockLabelName(change.name)
    if (name) next.name = name
    else delete next.name
  }
  if (change.colour !== undefined) {
    if (change.colour === null) delete next.colour
    else next.colour = change.colour
  }
  return next
}

/**
 * Half the 1024 px icon's tile geometry (824 px tile, 185 px radius). 512 px is the largest a
 * Retina Dock shows.
 */
export const DOCK_ICON_SIZE = 512
const TILE_AT = 50
const TILE_SIZE = 412
const TILE_RADIUS = 92.5

/** The band: the bottom 30% of the tile, its corners the tile's own. */
export const DOCK_LABEL_BAND_TOP = TILE_AT + TILE_SIZE - Math.round(TILE_SIZE * 0.3)
/** The widest the text may be: clear of the tile's rounded corners beside it. */
const TEXT_ROOM = 320
const SPACING = 4

/**
 * `dock-letters.png`: these letters side by side on a clear ground, one to a cell, in the app's
 * own font (Inter, bold) with capitals 66 px high.
 */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const CELL_WIDTH = 96
const LETTERS_WIDTH = LETTERS.length * CELL_WIDTH
const LETTERS_HEIGHT = 88
const CAP_TOP = 10
const CAP_HEIGHT = 66

/** How much of a pixel lies inside the tile's rounded edge. */
function insideTile(x: number, y: number): number {
  const half = TILE_SIZE / 2
  const qx = Math.abs(x - (TILE_AT + half)) - (half - TILE_RADIUS)
  const qy = Math.abs(y - (TILE_AT + half)) - (half - TILE_RADIUS)
  const beyond =
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - TILE_RADIUS
  return Math.min(1, Math.max(0, 0.5 - beyond))
}

/** The app's icon at 512 px and the letters, as bitmaps with red at `red`. */
interface DockLabelPictures {
  readonly icon: Buffer
  readonly letters: Buffer
  readonly red: 0 | 2
}

/**
 * A copy of `icon` with the band and `name` over it, the name as large as fits. Bitmaps are 32-bit
 * premultiplied, with red at `red`. Nothing above the band changes, so the corner where the Dock
 * draws its badge stays exact.
 */
function paintDockLabel(
  { icon, letters, red }: DockLabelPictures,
  name: string,
  colour: DockLabelColour,
): Buffer {
  const out = Buffer.from(icon)
  const blend = (x: number, y: number, top: Rgba, k: number): void => {
    const at = (y * DOCK_ICON_SIZE + x) * 4
    out[at + red] = Math.round(top.r * k + out[at + red]! * (1 - k))
    out[at + 1] = Math.round(top.g * k + out[at + 1]! * (1 - k))
    out[at + 2 - red] = Math.round(top.b * k + out[at + 2 - red]! * (1 - k))
    out[at + 3] = Math.round(255 * k + out[at + 3]! * (1 - k))
  }
  const band = dockLabelBand(colour)
  const bottom = TILE_AT + TILE_SIZE
  for (let y = DOCK_LABEL_BAND_TOP; y < bottom; y++)
    for (let x = TILE_AT; x < TILE_AT + TILE_SIZE; x++)
      blend(x, y, band, insideTile(x + 0.5, y + 0.5))

  const alpha = (x: number, y: number): number => letters[(y * LETTERS_WIDTH + x) * 4 + 3]! / 255
  const inked = (x: number): boolean => {
    for (let y = 0; y < LETTERS_HEIGHT; y++) if (alpha(x, y) > 0) return true
    return false
  }
  const shapes = [...name].map((letter) => {
    let left = LETTERS.indexOf(letter) * CELL_WIDTH
    let right = left + CELL_WIDTH
    while (left < right && !inked(left)) left++
    while (right > left && !inked(right - 1)) right--
    return { left, width: right - left }
  })
  const width = shapes.reduce((sum, shape) => sum + shape.width + SPACING, -SPACING)
  const scale = Math.min(1, TEXT_ROOM / width)
  // A little above the band's middle: its bottom corners are rounded.
  const top = (DOCK_LABEL_BAND_TOP + bottom - CAP_HEIGHT * scale) / 2 - 3 - CAP_TOP * scale
  const ink = dockLabelInk(band)
  let start = (DOCK_ICON_SIZE - width * scale) / 2
  for (const shape of shapes) {
    const end = start + shape.width * scale
    for (let y = Math.ceil(top); y < top + (LETTERS_HEIGHT - 1) * scale - 1; y++)
      for (let x = Math.floor(start); x < end; x++) {
        // The letter's ink here, between its four nearest pixels.
        const u = shape.left + (x + 0.5 - start) / scale - 0.5
        const v = (y + 0.5 - top) / scale - 0.5
        const [cx, cy] = [Math.floor(u), Math.floor(v)]
        const [dx, dy] = [u - cx, v - cy]
        const upper = alpha(cx, cy) * (1 - dx) + alpha(cx + 1, cy) * dx
        const lower = alpha(cx, cy + 1) * (1 - dx) + alpha(cx + 1, cy + 1) * dx
        blend(x, y, ink, upper * (1 - dy) + lower * dy)
      }
    start = end + SPACING * scale
  }
  return out
}

/** How long a paint waits: at launch the real name and colour usually answer sooner. */
const SETTLE_MS = 25

/** The parts of `nativeImage` the label uses. */
export interface DockLabelImages {
  createFromPath(path: string): NativeImage
  createFromBuffer(bytes: Buffer): NativeImage
  createFromBitmap(
    bitmap: Buffer,
    options: { width: number; height: number; scaleFactor?: number },
  ): NativeImage
}

export interface DockLabelOptions {
  /** The workspace's data folder, where `dock-label.json` lives. */
  readonly folder: string
  /**
   * The workspace's name, as its chooser shows it, or how to read it. Until a read answers, the
   * folder's own name stands, and the label is painted again when it does.
   */
  readonly workspaceName: string | (() => Promise<string>)
  /**
   * The colour this workspace starts with, worked out among all the known workspaces; read again
   * after every change. Until it answers, or when it can't be worked out, the plain hash of the
   * name stands.
   */
  readonly startingColour?: () => Promise<DockLabelColour>
  /** The app's own icon at 1024 px (`icon-1024.png`). */
  readonly iconPath: string
  /** The label's letters (`dock-letters.png`). */
  readonly lettersPath: string
  readonly images: DockLabelImages
  /**
   * The Dock: how an image is shown in it and how the app's own icon comes back. Absent for a
   * launch kept out of the Dock, whose label is kept but never painted.
   */
  readonly dock?: {
    readonly show: (image: NativeImage) => void
    readonly restore: () => void
  }
}

export interface DockLabelHost {
  /** The label as the window shows it, once the saved settings are read. */
  read(): Promise<DockLabel>
  /**
   * Saves a change and shows it in the Dock; answers the label as it now is. Changes are saved one
   * at a time, in order. Rejects when the settings can't be saved, leaving the label as it was.
   */
  set(change: DockLabelChange): Promise<DockLabel>
  /** Stops: a paint that waits shows nothing. */
  stop(): void
  /** Settles once the latest paint has shown, been given up, or failed. */
  idle(): Promise<void>
}

/**
 * Shows the workspace's label in the Dock now and after every change; turning it off gives the
 * app's own icon back. A paint shows the label as it is when its wait ends. A failure leaves the
 * icon as it is.
 */
export function startDockLabel(options: DockLabelOptions): DockLabelHost {
  let saved: Saved = {}
  let starting: DockLabelColour | undefined
  let stopped = false
  let shown: string | null = null
  let work: Promise<void> = Promise.resolve()
  let pictures: DockLabelPictures | null | undefined

  const startingNow = async (): Promise<DockLabelColour | undefined> => {
    try {
      return await options.startingColour?.()
    } catch {
      return undefined
    }
  }
  // The name and the starting colour may wait on a slow or odd folder. The label is painted at once
  // with stand-ins for them, and painted again whenever either answers, however late. Reads can
  // answer out of order; only the newest one asked sets the name or the colour.
  let workspaceName =
    typeof options.workspaceName === 'string' ? options.workspaceName : basename(options.folder)
  const askName = options.workspaceName
  let nameRead = 0
  const readName = async (): Promise<void> => {
    if (typeof askName === 'string') return
    const mine = ++nameRead
    const name = await askName().catch(() => workspaceName)
    if (mine !== nameRead || name === workspaceName) return
    workspaceName = name
    schedule()
  }
  let startingRead = 0
  const readStarting = (): void => {
    const mine = ++startingRead
    void startingNow().then((colour) => {
      if (mine !== startingRead || colour === starting) return
      starting = colour
      schedule()
    })
  }
  // The saved settings are read away from the main path.
  const loaded = (async (): Promise<void> => {
    saved = await readDockLabelFile(options.folder).catch(() => ({}))
  })()
  const labelNow = (): DockLabel => dockLabelOf(saved, workspaceName, starting)

  const readPictures = (): DockLabelPictures | null => {
    const source = options.images.createFromPath(options.iconPath)
    const sheet = options.images.createFromPath(options.lettersPath)
    const red = bitmapRedIndex(options.images)
    if (source.isEmpty() || sheet.isEmpty() || red === null) return null
    const icon = source
      .resize({ width: DOCK_ICON_SIZE, height: DOCK_ICON_SIZE, quality: 'best' })
      .toBitmap({ scaleFactor: 1 })
    const letters = sheet.toBitmap({ scaleFactor: 1 })
    if (icon.length !== DOCK_ICON_SIZE * DOCK_ICON_SIZE * 4) return null
    if (letters.length !== LETTERS_WIDTH * LETTERS_HEIGHT * 4) return null
    return { icon, letters, red }
  }

  const paint = async (): Promise<void> => {
    const dock = options.dock
    if (!dock) return
    await loaded
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
    if (stopped) return
    const label = labelNow()
    const key = label.on ? `${label.name}:${label.colour}` : 'off'
    if (key === shown) return
    if (!label.on) {
      if (shown !== null) dock.restore()
      shown = key
      return
    }
    if (pictures === undefined) pictures = readPictures()
    if (!pictures) return
    const painted = paintDockLabel(pictures, label.name, label.colour)
    // 512 pixels at twice the scale: the 256-point icon a Retina Dock shows at its largest.
    const image = options.images.createFromBitmap(painted, {
      width: DOCK_ICON_SIZE,
      height: DOCK_ICON_SIZE,
      scaleFactor: 2,
    })
    if (image.isEmpty()) return
    dock.show(image)
    shown = key
  }

  const schedule = (): void => {
    if (stopped) return
    work = paint().catch((error: unknown) => {
      console.warn('BroCrew could not put its label on the Dock icon:', error)
    })
  }

  schedule()
  void readName()
  readStarting()
  let writes: Promise<unknown> = loaded
  return {
    read: async () => {
      await loaded
      return labelNow()
    },
    set: (change) => {
      const run = writes.then(async () => {
        const next = changedDockLabel(await dockLabelToKeep(options.folder), change)
        await writeDockLabelFile(options.folder, next)
        saved = next
        // Clearing the label's own name hands it back to the workspace's, so a rename since the last
        // read shows with this change: the save answers once that read has.
        if (change.name !== undefined && next.name === undefined) await readName()
        schedule()
        readStarting()
        return labelNow()
      })
      writes = run.catch(() => undefined)
      return run
    },
    stop: () => {
      stopped = true
    },
    // A read that answers while a paint is under way starts a newer one, which is waited for too.
    idle: async () => {
      let waited: Promise<void>
      do {
        waited = work
        await waited
      } while (waited !== work)
    },
  }
}

export interface KnownWorkspace {
  readonly path: string
  readonly name: string
}

/**
 * Workspaces are sorted by path so the same set gets the same starting colours every launch.
 * Each one's chosen colour is read from its folder.
 */
export async function startingColourAmong(
  here: KnownWorkspace,
  others: readonly KnownWorkspace[],
  read: (folder: string) => Promise<Saved> = readDockLabelFile,
): Promise<DockLabelColour> {
  const all = [here, ...others.filter((one) => one.path !== here.path)]
  const ordered = [...all].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const entries: DockLabelWorkspace[] = await Promise.all(
    ordered.map(async (one) => {
      const chosen = (await read(one.path).catch(() => ({}) as Saved)).colour
      return {
        key: one.path,
        name: defaultDockLabelName(one.name),
        ...(chosen ? { chosen } : {}),
      }
    }),
  )
  return defaultDockLabelColours(entries).get(here.path)!
}

export const WORKSPACE_LIST_BYTES = 256 * 1024
const WORKSPACE_NAME_BYTES = 4096

/**
 * `workspaceNameOf` with workspace.json read through `readSmallJson` (regular file, at most
 * 4 KB, non-blocking).
 */
export function carefulWorkspaceName(folder: string, isDefault: boolean): Promise<string> {
  return workspaceNameOf(folder, isDefault, true, async (one) =>
    ownNameIn(await readSmallJson(one, WORKSPACE_FILE, WORKSPACE_NAME_BYTES)),
  )
}

/**
 * How this workspace's starting colour is worked out among every workspace the list names. The
 * list is read carefully ({@link readSmallJson}, at most {@link WORKSPACE_LIST_BYTES}); one that
 * can't be read that way rejects, so the plain hash of the name stands. A missing list, or a list
 * folder that can't be resolved, names no other workspace.
 */
export function startingColourFromList(options: {
  readonly here: string
  readonly listFile: string
  readonly defaultFolder: string
}): () => Promise<DockLabelColour> {
  const { here, listFile, defaultFolder } = options
  const nameOf = (folder: string): Promise<string> =>
    carefulWorkspaceName(folder, samePath(folder, defaultFolder))
  return () =>
    (async (): Promise<DockLabelColour> => {
      const folder = dirname(listFile)
      const said = (await themeDirectory(folder))
        ? await readSmallJson(folder, basename(listFile), WORKSPACE_LIST_BYTES)
        : null
      if (said === undefined && (await listFileIsThere(listFile)))
        throw new Error('the workspace list could not be read')
      const listed = workspacesIn(said ?? {})
        .map((one) => one.path)
        .filter((path) => !samePath(path, here))
      const [self, ...others] = await Promise.all(
        [here, ...listed].map(async (path) => ({ path, name: await nameOf(path) })),
      )
      return startingColourAmong(self!, others)
    })()
}

/** Whether something is at `path` (a link or anything else counts), asked without following it. */
async function listFileIsThere(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}
