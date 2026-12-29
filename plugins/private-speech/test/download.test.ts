import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { downloadServer, plugin } from './fixture.js'

const kept = (home: string) =>
  fs.existsSync(path.join(home, 'engines'))
    ? fs.readdirSync(path.join(home, 'engines'), { recursive: true }).map(String).sort()
    : []

it('has no tools for agents where it has no voices', async () => {
  const { engine } = await downloadServer()
  const one = await plugin({ engine, speaks: false })
  expect(await (await one.agent()).listTools()).toEqual({ tools: [] })
  expect(await one.view()).not.toHaveProperty('voices')
})

describe('the download', () => {
  it('starts only when the person presses, and stands whole at the end', async () => {
    const { engine, asked } = await downloadServer()
    const one = await plugin({ engine })
    expect((await one.view()).speech).toEqual({ state: 'none', total: 500_000 })
    expect(asked).toEqual([])
    await one.act('download')
    // A second press joins the first.
    await one.act('download')
    await one.until('ready')
    expect(asked.map(({ name }) => name)).toEqual(['model', 'sound'])
    expect(kept(one.folders.home)).toEqual([
      'made-up',
      path.join('made-up', 'model.gguf'),
      path.join('made-up', 'sound.gguf'),
    ])
  })

  it('keeps what arrived when the connection breaks, and goes on from there', async () => {
    const { engine, asked, faults } = await downloadServer()
    faults.breakAfter = 100_000
    const one = await plugin({ engine })
    await one.act('download')
    const broken = await one.until('stopped')
    expect(broken).toMatchObject({ lost: true, total: 500_000 })
    expect(broken.done).toBeGreaterThan(0)
    faults.breakAfter = undefined
    await one.act('download')
    await one.until('ready')
    expect(asked[1]).toEqual({ name: 'model', range: `bytes=${broken.done}-` })
  })

  it('counts a connection that brings nothing any more as lost', async () => {
    const { engine, faults } = await downloadServer()
    faults.hangAfter = 50_000
    const one = await plugin({ engine, silenceMs: 100 })
    await one.act('download')
    expect(await one.until('stopped')).toMatchObject({ lost: true })
  })

  it('stops when the person says so, and still knows how far it was after a restart', async () => {
    const { engine, faults } = await downloadServer()
    faults.hangAfter = 50_000
    const one = await plugin({ engine })
    await one.act('download')
    while (!(await one.view()).speech.done) await new Promise((resolve) => setTimeout(resolve, 10))
    await one.act('stop')
    const { done } = await one.until('stopped')
    expect((await one.view()).speech).toEqual({
      state: 'stopped',
      done,
      lost: false,
      total: 500_000,
    })
    expect(kept(one.folders.home)).toContain(path.join('made-up', 'model.gguf.part'))
  })

  it('starts afresh where the server cannot go on', async () => {
    const { engine, faults } = await downloadServer()
    faults.breakAfter = 100_000
    const one = await plugin({ engine })
    await one.act('download')
    await one.until('stopped')
    Object.assign(faults, { breakAfter: undefined, ignoreRange: true })
    await one.act('download')
    await one.until('ready')
  })

  it('never keeps or uses a damaged file', async () => {
    const { engine, faults } = await downloadServer()
    faults.spoil = true
    const one = await plugin({ engine })
    await one.act('download')
    expect(await one.until('damaged')).toEqual({ state: 'damaged', done: 0, total: 500_000 })
    expect(kept(one.folders.home)).toEqual(['made-up'])
    faults.spoil = false
    await one.act('download')
    await one.until('ready')
  })

  it('asks for room before it begins', async () => {
    const { engine, asked } = await downloadServer()
    let free = 1000
    const one = await plugin({ engine, freeBytes: () => free })
    await one.act('download')
    expect(await one.until('no-room')).toEqual({ state: 'no-room', missing: 4e8, total: 500_000 })
    expect(asked).toEqual([])
    free = 1e12
    await one.act('download')
    await one.until('ready')
  })

  it('deletes everything, a half download too', async () => {
    const { engine, faults } = await downloadServer()
    faults.breakAfter = 100_000
    const one = await plugin({ engine })
    await one.act('download')
    await one.until('stopped')
    await one.act('delete')
    expect((await one.view()).speech.state).toBe('none')
    expect(kept(one.folders.home)).toEqual([])
  })
})
