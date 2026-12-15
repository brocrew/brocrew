import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertListenerRunsOn, attachedLaneApp } from '../lib/attached-lane-app.mjs'

/**
 * Step 82 can drive an app that is already open, but only a test app on the lane: its data folder
 * is inside the lane's test root, it holds the database the step reads, and the port is neither the
 * shared one nor the person's own. Anything else is refused before the step touches it.
 */

let roots = []
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
  roots = []
})

function aLane() {
  const lane = mkdtempSync(join(tmpdir(), 'lane-'))
  const outside = mkdtempSync(join(tmpdir(), 'real-'))
  roots.push(lane, outside)
  const folder = join(lane, 'w1', 'data-smoke82', 'db')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'brobot2.sqlite'), '')
  return { lane, outside, folder }
}

describe('attaching step 82 to a lane app', () => {
  it('takes a data folder inside the lane that holds its database, and names the lane as the owner', () => {
    const { lane, folder } = aLane()
    const app = attachedLaneApp({ port: 9447, userDataDir: folder, laneRoot: lane })
    expect(app.attached).toBe(true)
    expect(app.userDataDir).toBe(realpathSync(folder))
    expect(app.ownerRoot).toBe(lane)
    // The app is the lane's: the run never stops it.
    expect(() => app.stop()).not.toThrow()
  })

  it.each([9222, 9444])('refuses port %i, which is not a lane app’s', (port) => {
    const { lane, folder } = aLane()
    expect(() => attachedLaneApp({ port, userDataDir: folder, laneRoot: lane })).toThrow(/CDP port/)
  })

  it('refuses a data folder outside the lane', () => {
    const { lane, outside } = aLane()
    writeFileSync(join(outside, 'brobot2.sqlite'), '')
    expect(() => attachedLaneApp({ port: 9447, userDataDir: outside, laneRoot: lane })).toThrow(
      /outside the lane/,
    )
  })

  it('refuses the lane folder itself, and a folder that only looks inside it by name', () => {
    const { lane } = aLane()
    expect(() => attachedLaneApp({ port: 9447, userDataDir: lane, laneRoot: lane })).toThrow(
      /outside the lane/,
    )
    // A sibling that really exists and holds a database, whose name starts with the lane's.
    const sibling = `${lane}-other`
    mkdirSync(sibling)
    roots.push(sibling)
    writeFileSync(join(sibling, 'brobot2.sqlite'), '')
    expect(() => attachedLaneApp({ port: 9447, userDataDir: sibling, laneRoot: lane })).toThrow(
      /outside the lane/,
    )
  })

  it('refuses a link inside the lane that leads out of it', () => {
    const { lane, outside } = aLane()
    writeFileSync(join(outside, 'brobot2.sqlite'), '')
    const link = join(lane, 'link')
    symlinkSync(outside, link)
    expect(() => attachedLaneApp({ port: 9447, userDataDir: link, laneRoot: lane })).toThrow(
      /outside the lane/,
    )
  })

  it('refuses a folder with no database, and no folder at all', () => {
    const { lane } = aLane()
    const empty = join(lane, 'empty')
    mkdirSync(empty)
    expect(() => attachedLaneApp({ port: 9447, userDataDir: empty, laneRoot: lane })).toThrow(
      /brobot2\.sqlite/,
    )
    expect(() => attachedLaneApp({ port: 9447, userDataDir: '', laneRoot: lane })).toThrow(
      /BROBOT_ATTACH_USER_DATA/,
    )
  })
})

describe('the app on the port runs on the folder step 82 was told', () => {
  const app = (folder) => ({ userDataDir: folder })

  it('accepts an app started on that folder, however its other arguments read', () => {
    const { folder } = aLane()
    const args = `/Lane/BroCrew.app/Contents/MacOS/BroCrew --remote-debugging-port=9447 --user-data-dir=${folder} --other`
    expect(() => assertListenerRunsOn(app(realpathSync(folder)), 41, () => args)).not.toThrow()
  })

  it('refuses an app on another folder, even another lane folder', () => {
    const { lane, folder } = aLane()
    const other = join(lane, 'w1', 'data-other', 'db')
    mkdirSync(other, { recursive: true })
    expect(() =>
      assertListenerRunsOn(app(realpathSync(folder)), 41, () => `BroCrew --user-data-dir=${other}`),
    ).toThrow(/not on/)
  })

  it('refuses an app that names no data folder or one that cannot be read', () => {
    const { folder } = aLane()
    expect(() => assertListenerRunsOn(app(folder), 41, () => 'BroCrew --flag')).toThrow(
      /--user-data-dir/,
    )
    expect(() => assertListenerRunsOn(app(folder), 41, () => '')).toThrow(/--user-data-dir/)
    expect(() =>
      assertListenerRunsOn(app(folder), 41, () => 'BroCrew --user-data-dir=/no/such/folder'),
    ).toThrow(/cannot be read/)
  })
})
