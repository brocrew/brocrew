import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pollFolder } from '../src/main/folder-poll'

let root: string
const stops: (() => void)[] = []
const watch = (...args: Parameters<typeof pollFolder>): (() => void) => {
  const stop = pollFolder(...args)
  stops.push(stop)
  return stop
}
const quick = { everyMs: 20 }
const settle = () => new Promise((done) => setTimeout(done, 120))

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fictional-poll-'))
})
afterEach(async () => {
  for (const stop of stops.splice(0)) stop()
  await rm(root, { recursive: true, force: true })
})

describe('a polled folder says when its contents change', () => {
  it('says nothing for what was already there, then says it for an addition, an edit and a removal', async () => {
    await writeFile(join(root, 'old.txt'), 'x')
    const changed = vi.fn()
    watch(root, false, changed, quick)
    await settle()
    expect(changed).not.toHaveBeenCalled()
    await writeFile(join(root, 'new.txt'), 'x')
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    const edit = await open(join(root, 'new.txt'), 'w')
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
    await edit.writeFile('a longer line')
    await edit.close()
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(3))
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
    await rm(join(root, 'new.txt'))
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(3))
  })

  it('looks into sub-folders only when asked to', async () => {
    await mkdir(join(root, 'inner'))
    const shallow = vi.fn()
    const deep = vi.fn()
    watch(root, false, shallow, quick)
    watch(root, true, deep, quick)
    await settle()
    await writeFile(join(root, 'inner', 'file.txt'), 'x')
    await vi.waitFor(() => expect(deep).toHaveBeenCalled())
    await settle()
    expect(shallow).not.toHaveBeenCalled()
  })

  it('looks only at the names it is given', async () => {
    await mkdir(join(root, 'skills'))
    const changed = vi.fn()
    watch(root, false, changed, { ...quick, only: ['skills', 'skills-off'] })
    await settle()
    await writeFile(join(root, 'brobot2.sqlite'), 'x')
    await settle()
    expect(changed).not.toHaveBeenCalled()
    await mkdir(join(root, 'skills-off'))
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  })

  it('says it when a folder that was missing appears, and when one goes away', async () => {
    const folder = join(root, 'later')
    const changed = vi.fn()
    watch(folder, false, changed, quick)
    await settle()
    await mkdir(folder)
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    await rm(folder, { recursive: true })
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
  })

  it('says nothing once stopped', async () => {
    const changed = vi.fn()
    const stop = watch(root, false, changed, quick)
    await settle()
    stop()
    await writeFile(join(root, 'after.txt'), 'x')
    await settle()
    expect(changed).not.toHaveBeenCalled()
  })
})
