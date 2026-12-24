import type { Provider } from '@brobot2/shared'
import { legacySharedSkillProvider } from '../providers/index'
import { assertSkillPathsAreReal } from './skill-paths'
import { flushSkillTree } from './flush-skill-tree'
import { createHash, randomUUID } from 'node:crypto'
import { basename, join, resolve } from 'node:path'
import {
  errorCode,
  nodeFs,
  pathExists as exists,
  retrying,
  syncFolder,
  writeAtomically,
  type RecoveryFs,
  type RetryOptions,
} from '../recovery/files'
import { ordinarySkillTree } from './ordinary-tree'
import { HOME_FOLDER, providerHomesRoot } from '../profiles'
import { OFF_SKILLS_DIRNAME, SHARED_SKILLS_DIRNAME, SKILLS_CONVERSION_FILE } from './shared-paths'
import { RECENT_ACTIVITY_LINES, type SkillImportNotice } from '../../shared/recent-activity'

export interface SavedPersonalSkill {
  id: string
  name: string
  body: string
}
interface Receipt {
  source: string
  target: string | null
  stage: string | null
  done: boolean
  name?: string
  keptBoth?: SkillImportNotice
  retained?: boolean
  quarantine?: string
}
interface Conversion {
  version: 1
  catalogueDone: boolean
  receipts: Receipt[]
}
const failure = (path = 'skills conversion record') =>
  new Error(`${path}: invalid skill path or conversion data`)
const segment = (name: string) =>
  name !== '' && name !== '.' && name !== '..' && !/[\\/\0]/.test(name)
const folderName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'skill'
const lanes = new Map<string, Promise<unknown>>()
async function serialized<T>(root: string, run: () => Promise<T>): Promise<T> {
  const prior = lanes.get(root) ?? Promise.resolve()
  const next = prior.catch(() => undefined).then(run)
  lanes.set(root, next)
  try {
    return await next
  } finally {
    if (lanes.get(root) === next) lanes.delete(root)
  }
}

/**
 * For an agent's start or turn: one try at an old skill, since the next one tries again. The app's
 * start waits out a file another program holds briefly.
 */
const ONE_TRY: RetryOptions = { delays: [] }

/** What cannot be moved stays where it is and holds back nothing else. */
const leftAt = (path: string) => (error: unknown) =>
  console.warn(`${path}: ${String(error)}; trying again at the next start.`)

async function privateDir(path: string, fs: RecoveryFs): Promise<void> {
  await fs.mkdir(path, { recursive: true, mode: 0o700 })
  if (!(await fs.stat(path)).isDirectory()) throw new Error(`${path}: not a directory`)
}

/** Where a profile's folder for one provider is. */
export type ProviderHomePath = (provider: Provider, profileId: string) => string

/** Plain writable folders; receipts record imports and interrupted personal publications. */
export class SharedSkillLibrary {
  readonly active: string
  readonly off: string
  private readonly marker: string
  private activityCache?: { stamp: string; lines: readonly SkillImportNotice[] }
  constructor(
    readonly userData: string,
    private readonly providerHomePath: ProviderHomePath,
    private readonly fs: RecoveryFs = nodeFs,
    private readonly now = Date.now,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {
    this.active = join(userData, SHARED_SKILLS_DIRNAME)
    this.off = join(userData, OFF_SKILLS_DIRNAME)
    this.marker = join(userData, SKILLS_CONVERSION_FILE)
  }
  private async folders(): Promise<void> {
    for (const path of [this.active, this.off]) {
      await assertSkillPathsAreReal(this.userData, [path], this.fs)
      await privateDir(path, this.fs)
    }
  }
  async save(path: string, body: string | Uint8Array): Promise<void> {
    return serialized(resolve(this.userData), async () => {
      const parts = path.split('/')
      if (parts.length < 2 || parts.some((part) => !segment(part)) || parts[0]!.startsWith('.'))
        throw new Error(`${path}: invalid relative skill path`)
      await this.folders()
      let parent = this.active
      for (const part of parts.slice(0, -1)) {
        parent = join(parent, part)
        await assertSkillPathsAreReal(this.userData, [parent], this.fs)
        await privateDir(parent, this.fs)
      }
      const target = join(parent, parts.at(-1)!)
      await assertSkillPathsAreReal(this.userData, [target], this.fs)
      await writeAtomically(target, body, this.fs)
    })
  }
  async setEnabled(name: string, enabled: boolean): Promise<void> {
    return serialized(resolve(this.userData), async () => {
      if (!segment(name) || name.startsWith('.'))
        throw new Error(`${name}: invalid skill folder name`)
      await this.folders()
      const from = join(enabled ? this.off : this.active, name)
      const to = join(enabled ? this.active : this.off, name)
      await assertSkillPathsAreReal(this.userData, [from, to], this.fs)
      if (await exists(to, this.fs)) throw new Error(`${to}: already exists`)
      const stat = await this.fs.stat(from)
      if (!stat.isDirectory()) throw new Error(`${from}: not a directory`)
      await retrying(() => this.fs.rename(from, to))
      await syncFolder(this.active, this.fs, this.platform)
      await syncFolder(this.off, this.fs, this.platform)
    })
  }
  /** Try to hide retained originals whose shared copies are turned off; a turn goes on without. */
  async beforeOffer(): Promise<void> {
    return serialized(resolve(this.userData), async () => {
      await this.folders()
      await assertSkillPathsAreReal(this.userData, [this.marker], this.fs)
      await this.hideRetained(await this.readConversion(), ONE_TRY)
    }).catch((error: unknown) =>
      console.warn(`${this.marker}: skills that are off could not be hidden: ${String(error)}`),
    )
  }
  private async hideRetained(state: Conversion, retry: RetryOptions): Promise<void> {
    const commit = () => writeAtomically(this.marker, `${JSON.stringify(state)}\n`, this.fs)
    for (const receipt of state.receipts) {
      if (!receipt.retained) continue
      const parts = receipt.source.split('/')
      if (
        parts.length !== 4 ||
        parts[0] !== 'moved' ||
        !segment(parts[2]!) ||
        parts[2]!.startsWith('.')
      )
        throw failure(this.marker)
      // Derive the home from a managed profile id, never from a receipt-supplied path.
      const home = this.providerHomePath(legacySharedSkillProvider, parts[1]!)
      const original = join(home, 'skills', parts[2]!)
      if (!receipt.quarantine && !(await exists(join(this.off, receipt.target!), this.fs))) continue
      const parent = join(home, 'skills-retained')
      await assertSkillPathsAreReal(this.userData, [original, parent], this.fs)
      if (!receipt.quarantine) {
        receipt.quarantine = randomUUID()
        await commit()
      }
      const hidden = join(parent, receipt.quarantine)
      await assertSkillPathsAreReal(this.userData, [hidden], this.fs)
      if (!(await exists(hidden, this.fs)) && (await exists(original, this.fs))) {
        await privateDir(parent, this.fs)
        // Keep the original and retry next turn if this same-volume move fails.
        try {
          await this.fs.rename(original, hidden)
        } catch (error) {
          console.warn(`${original}: ${String(error)}; trying again next turn.`)
          continue
        }
        await syncFolder(join(home, 'skills'), this.fs, this.platform)
        await syncFolder(parent, this.fs, this.platform)
      }
      if (!(await exists(hidden, this.fs))) {
        receipt.retained = false
        await commit()
        continue
      }
      const targets = [join(this.active, receipt.target!), join(this.off, receipt.target!)]
      for (const target of targets) {
        await assertSkillPathsAreReal(this.userData, [target], this.fs)
        if (!(await exists(target, this.fs))) continue
        await flushSkillTree(target, this.fs, this.platform, this.userData)
        await retrying(() => this.fs.rm(hidden, { recursive: true }), retry)
        await syncFolder(parent, this.fs, this.platform)
        receipt.retained = false
        await commit()
        break
      }
    }
  }
  /**
   * Moves skills from old places into the shared folders. Only the app's start hands over `personal`,
   * the person's own old skills: without them, none is marked as moved.
   */
  async convert(personal?: () => Promise<readonly SavedPersonalSkill[]>): Promise<void> {
    return serialized(resolve(this.userData), async () => {
      await this.folders()
      await assertSkillPathsAreReal(this.userData, [this.marker], this.fs)
      const state = await this.readConversion()
      const retry = personal === undefined ? ONE_TRY : {}
      await this.hideRetained(state, retry).catch(leftAt(this.marker))
      const commit = () => writeAtomically(this.marker, `${JSON.stringify(state)}\n`, this.fs)
      const imports = join(this.off, '.imports')
      await assertSkillPathsAreReal(this.userData, [imports], this.fs)
      await privateDir(imports, this.fs)
      const available = async (preferred: string) => {
        const base = folderName(preferred)
        for (let n = 1; ; n++) {
          const name = n === 1 ? base : `${base}-${n}`
          if (
            !(await exists(join(this.active, name), this.fs)) &&
            !(await exists(join(this.off, name), this.fs))
          )
            return name
        }
      }
      const collision = (source: string, name: string, imported: string): SkillImportNotice => ({
        id: `skill-import:${createHash('sha256').update(source).digest('hex')}`,
        at: this.now(),
        name,
        existing: folderName(name),
        imported,
      })
      const publish = async (receipt: Receipt) => {
        if (receipt.done) return
        const stage = join(imports, receipt.stage!)
        if (await exists(stage, this.fs)) {
          await assertSkillPathsAreReal(this.userData, [stage], this.fs)
          const staged = await ordinarySkillTree(stage, this.fs)
          if (
            (await exists(join(this.active, receipt.target!), this.fs)) ||
            (await exists(join(this.off, receipt.target!), this.fs))
          ) {
            for (const root of [this.active, this.off]) {
              const target = join(root, receipt.target!)
              if (await exists(target, this.fs)) {
                const stat = await this.fs.stat(target)
                if (
                  stat.isDirectory() &&
                  (await ordinarySkillTree(target, this.fs)).sha256 === staged.sha256
                ) {
                  await retrying(() => this.fs.rm(stage, { recursive: true, force: true }))
                  await syncFolder(imports, this.fs)
                  receipt.done = true
                  await commit()
                  return
                }
              }
            }
            receipt.target = await available(receipt.name ?? receipt.target!)
            receipt.keptBoth = collision(
              receipt.source,
              receipt.name ?? receipt.target!,
              receipt.target,
            )
            await commit()
          }
          await assertSkillPathsAreReal(
            this.userData,
            [join(this.active, receipt.target!)],
            this.fs,
          )
          await retrying(() => this.fs.rename(stage, join(this.active, receipt.target!)))
          await syncFolder(imports, this.fs)
          await syncFolder(this.active, this.fs, this.platform)
        }
        // An absent stage was already renamed, even if its published folder was later deleted.
        receipt.done = true
        await commit()
      }
      for (const receipt of state.receipts) await publish(receipt)
      const importOne = async (
        source: string,
        preferred: string,
        make: (stage: string) => Promise<void>,
      ) => {
        if (state.receipts.some((receipt) => receipt.source === source)) return
        const stageName = randomUUID()
        const stage = join(imports, stageName)
        try {
          await make(stage)
          await syncFolder(imports, this.fs)
          const digest = (await ordinarySkillTree(stage, this.fs)).sha256
          let identical = false
          for (const root of [this.active, this.off]) {
            for (const name of (await this.fs.readdir(root)).sort()) {
              if (name.startsWith('.')) continue
              const candidate = join(root, name)
              const stat = await this.fs.stat(candidate)
              if (
                stat.isDirectory() &&
                (await ordinarySkillTree(candidate, this.fs)).sha256 === digest
              )
                identical = true
            }
          }
          const receipt: Receipt = {
            source,
            name: preferred,
            target: identical ? null : await available(preferred),
            stage: identical ? null : stageName,
            done: identical,
          }
          if (receipt.target !== null && receipt.target !== folderName(preferred))
            receipt.keptBoth = collision(source, preferred, receipt.target)
          state.receipts.push(receipt)
          await commit()
          if (identical) await retrying(() => this.fs.rm(stage, { recursive: true, force: true }))
          else await publish(receipt)
        } catch (error) {
          if (!state.receipts.some((receipt) => receipt.stage === stageName))
            await this.fs.rm(stage, { recursive: true, force: true })
          throw error
        }
      }
      if (!state.catalogueDone && personal !== undefined) {
        for (const skill of await personal()) {
          await importOne(`catalogue/${skill.id}`, skill.name, async (stage) => {
            await this.fs.mkdir(stage, { mode: 0o700 })
            await writeAtomically(join(stage, 'SKILL.md'), skill.body, this.fs)
          })
        }
        state.catalogueDone = true
        await commit()
      }
      const homes = join(providerHomesRoot(this.userData), HOME_FOLDER)
      await assertSkillPathsAreReal(this.userData, [homes], this.fs)
      if (!(await exists(homes, this.fs))) return
      const moveFrom = async (profile: string): Promise<void> => {
        if (!segment(profile)) return
        const profileStats = await this.fs.stat(join(homes, profile))
        if (!profileStats.isDirectory()) return
        const sourceRoot = join(homes, profile, legacySharedSkillProvider, 'skills')
        await assertSkillPathsAreReal(this.userData, [sourceRoot], this.fs)
        if (!(await exists(sourceRoot, this.fs))) return
        const moveOne = async (name: string): Promise<void> => {
          if (name.startsWith('.') || !segment(name)) return
          const source = join(sourceRoot, name)
          const stat = await this.fs.stat(source)
          if (!stat.isDirectory() || !(await exists(join(source, 'SKILL.md'), this.fs))) return
          const before = await ordinarySkillTree(source, this.fs)
          let target: string | undefined
          for (const root of [this.active, this.off]) {
            for (const existing of (await this.fs.readdir(root)).sort()) {
              if (existing.startsWith('.')) continue
              const candidate = join(root, existing)
              const stat = await this.fs.stat(candidate)
              if (
                stat.isDirectory() &&
                (await ordinarySkillTree(candidate, this.fs)).sha256 === before.sha256
              )
                target = candidate
            }
          }
          const identical = target !== undefined
          const chosen = target ? basename(target) : await available(name)
          target ??= join(this.active, chosen)
          await assertSkillPathsAreReal(this.userData, [source, target], this.fs)
          if (!identical) {
            const copy = async () => {
              const stage = join(imports, randomUUID())
              try {
                await ordinarySkillTree(source, this.fs, stage)
                await retrying(() => this.fs.rename(stage, target!))
              } finally {
                await this.fs.rm(stage, { recursive: true, force: true })
              }
            }
            if (this.platform === 'win32') await copy()
            else {
              await flushSkillTree(source, this.fs, this.platform, this.userData)
              try {
                await retrying(() => this.fs.rename(source, target!), retry)
              } catch (error) {
                if (errorCode(error) !== 'EXDEV') throw error
                await copy()
              }
            }
          }
          await flushSkillTree(target, this.fs, this.platform, this.userData)
          if (await exists(source, this.fs)) {
            await assertSkillPathsAreReal(this.userData, [source], this.fs)
            // Just copied: a removal cut short by a brief hold would leave a part to import again.
            await retrying(() => this.fs.rm(source, { recursive: true }), identical ? retry : {})
          }
          await syncFolder(sourceRoot, this.fs)
          for (const previous of state.receipts) {
            if (
              previous.source.startsWith(`moved/${profile}/${name}/`) &&
              previous.retained &&
              !previous.quarantine
            )
              previous.retained = false
          }
          const key = `moved/${profile}/${name}/${randomUUID()}`
          state.receipts.push({
            source: key,
            target: chosen,
            stage: null,
            done: true,
            ...(chosen !== folderName(name) && !identical
              ? { keptBoth: collision(key, name, chosen) }
              : {}),
          })
          await commit()
        }
        for (const name of (await this.fs.readdir(sourceRoot)).sort())
          await moveOne(name).catch(leftAt(join(sourceRoot, name)))
      }
      for (const profile of (await this.fs.readdir(homes)).sort())
        await moveFrom(profile).catch(leftAt(join(homes, profile)))
    })
  }
  async recentImports(from: number, to: number): Promise<readonly SkillImportNotice[]> {
    await assertSkillPathsAreReal(this.userData, [this.marker], this.fs)
    if (!(await exists(this.marker, this.fs))) return []
    const stat = await this.fs.stat(this.marker)
    const stamp = `${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.size}`
    if (this.activityCache?.stamp !== stamp) {
      const state = await this.readConversion()
      this.activityCache = {
        stamp,
        lines: state.receipts.flatMap((r) => (r.done && r.keptBoth ? [r.keptBoth] : [])),
      }
    }
    return this.activityCache.lines
      .filter((line) => line.at >= from && line.at < to)
      .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
      .slice(0, RECENT_ACTIVITY_LINES)
      .map((line) => ({ ...line }))
  }
  private async readConversion(): Promise<Conversion> {
    if (!(await exists(this.marker, this.fs)))
      return { version: 1, catalogueDone: false, receipts: [] }
    const value: unknown = JSON.parse(await this.fs.readFile(this.marker))
    const state = value as Conversion
    if (
      !state ||
      state.version !== 1 ||
      typeof state.catalogueDone !== 'boolean' ||
      !Array.isArray(state.receipts) ||
      state.receipts.some(
        (r) =>
          !r ||
          typeof r.source !== 'string' ||
          typeof r.done !== 'boolean' ||
          (r.retained !== undefined && typeof r.retained !== 'boolean') ||
          (r.quarantine !== undefined &&
            (typeof r.quarantine !== 'string' || !/^[0-9a-f-]{36}$/.test(r.quarantine))) ||
          (r.retained === true &&
            (!r.done || !r.source.startsWith('moved/') || r.target === null)) ||
          (r.name !== undefined && typeof r.name !== 'string') ||
          (r.keptBoth !== undefined &&
            (!r.keptBoth ||
              typeof r.keptBoth.id !== 'string' ||
              !Number.isFinite(r.keptBoth.at) ||
              typeof r.keptBoth.name !== 'string' ||
              typeof r.keptBoth.existing !== 'string' ||
              typeof r.keptBoth.imported !== 'string')) ||
          (r.target !== null &&
            (typeof r.target !== 'string' || !segment(r.target) || r.target.startsWith('.'))) ||
          (r.stage !== null && (typeof r.stage !== 'string' || !/^[0-9a-f-]{36}$/.test(r.stage))) ||
          (!r.done && (r.target === null || r.stage === null)),
      ) ||
      new Set(state.receipts.map((r) => r.source)).size !== state.receipts.length
    )
      throw failure(this.marker)
    return state
  }
}
