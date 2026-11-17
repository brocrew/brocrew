import { describe, expect, it, vi } from 'vitest'
import { installNewSkillView, type BuiltInSkillView, type NewSkillViewStorage } from '../src/main/skills/skill-view'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const view: BuiltInSkillView = {
  provider: 'claude', digest: 'fictional-digest', discoveryRoot: 'skills',
  skills: [], files: new Map([['skills/fern/SKILL.md', 'Fictional instructions.']]),
}
function storage() {
  const root = '/fictional/skill-view'
  const operations: string[] = []
  const value: NewSkillViewStorage = {
    reserve: vi.fn(async () => { operations.push('reserve'); return root }),
    createDirectory: vi.fn(async (_root, path) => { operations.push('directory:' + path) }),
    createFile: vi.fn(async (_root, path) => { operations.push('file:' + path) }),
  }
  return { value, operations }
}

describe('skill view installation joins asynchronous currentness', () => {
  it('starts the reservation synchronously for an existing synchronous reading', async () => {
    const f = storage()
    const installing = installNewSkillView(f.value, view, () => true)
    expect(f.operations).toEqual(['reserve'])
    await installing
    expect(f.operations).toContain('file:skills/fern/SKILL.md')
  })

  it('performs no filesystem effects until the initial currentness read accepts the launch', async () => {
    const f = storage()
    const current = deferred<boolean>()
    const checking = deferred<void>()
    const installing = installNewSkillView(f.value, view, () => {
      checking.resolve()
      return current.promise
    })
    await checking.promise
    try { expect(f.operations).toEqual([]) }
    finally { current.resolve(true) }
    expect(await installing).toEqual({ root: '/fictional/skill-view', discoveryPath: '/fictional/skill-view/skills' })
    expect(f.operations).toContain('file:skills/fern/SKILL.md')
  })

  it('rejects a resolved false reading before reserving or writing a view', async () => {
    const f = storage()
    await expect(installNewSkillView(f.value, view, async () => false)).rejects.toThrow('no longer current')
    expect(f.operations).toEqual([])
  })

  it('preserves a failed currentness read and performs no filesystem effects', async () => {
    const f = storage()
    const failure = new Error('fictional skill catalogue read failed')
    await expect(installNewSkillView(f.value, view, () => Promise.reject(failure))).rejects.toBe(failure)
    expect(f.operations).toEqual([])
  })

  it('stops after an accepted reservation if the launch loses currentness while it waits', async () => {
    const f = storage()
    let current = true
    f.value.reserve = vi.fn(async () => { current = false; f.operations.push('reserve'); return '/fictional/skill-view' })
    await expect(installNewSkillView(f.value, view, async () => current)).rejects.toThrow('no longer current')
    expect(f.operations).toEqual(['reserve'])
  })

  it('stops creating the view when a directory acknowledgment overtakes the launch', async () => {
    const f = storage()
    let current = true
    f.value.createDirectory = vi.fn(async (_root, path) => {
      current = false
      f.operations.push('directory:' + path)
    })
    await expect(installNewSkillView(f.value, view, async () => current)).rejects.toThrow('no longer current')
    expect(f.operations).toEqual(['reserve', 'directory:skills'])
    expect(f.value.createFile).not.toHaveBeenCalled()
  })
})
