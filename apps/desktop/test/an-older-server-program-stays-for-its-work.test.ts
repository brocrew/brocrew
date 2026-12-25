import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { staysForItsWork } from '../src/main/remote-server/older-program'

/** After an update an older program on a server is replaced, and with it goes what it still keeps. */

const SECOND = 1000
const MB = 1024 * 1024

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

let servers = 0
/** An older program with something for so many conversations, and the checks that find it. */
function olderProgram(conversations: number) {
  const connection = `fictional-server-${++servers}`
  const lacking = new Set(Array.from({ length: conversations }, (_, n) => `conversation-${n}`))
  let arrived = 0
  let refused = false
  let end = () => {}
  const takeIn = vi.fn(() => {
    refused = false
    return { done: new Promise<void>((over) => (end = over)), lacking, refused: () => refused }
  })
  return {
    takeIn,
    arrives: (bytes: number) => void (arrived += bytes),
    isMet: () => void lacking.delete([...lacking][0]!),
    linkIsLost: () => end(),
    refuses: () => {
      refused = true
      end()
    },
    allIsOver: () => end(),
    /** One check, which waits up to 30 seconds while `meanwhile` happens; whether the program stays. */
    check: async (meanwhile = () => {}) => {
      const from = Date.now()
      const stays = staysForItsWork(connection, takeIn, () => arrived)
      meanwhile()
      await vi.advanceTimersByTimeAsync(0)
      let over = false
      void stays.then(() => (over = true))
      await vi.advanceTimersByTimeAsync(0)
      if (!over) await vi.advanceTimersByTimeAsync(30 * SECOND)
      return { stays: await stays, waited: Math.round((Date.now() - from) / SECOND) }
    },
  }
}

it('is replaced at once when all it kept is here', async () => {
  const program = olderProgram(2)
  const all = () => {
    program.isMet()
    program.isMet()
    program.allIsOver()
  }
  expect(await program.check(all)).toEqual({ stays: false, waited: 0 })
})

it('is replaced after three times 30 seconds in which nothing arrived, and the log says so', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const program = olderProgram(2)
  // How conversations stand is answered; what is kept for them never comes.
  program.arrives(300)
  expect(await program.check()).toEqual({ stays: true, waited: 30 })
  await vi.advanceTimersByTimeAsync(30 * SECOND)
  expect((await program.check()).stays).toBe(true)
  expect(warned).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(30 * SECOND)
  expect((await program.check()).stays).toBe(false)
  expect(warned).toHaveBeenCalledWith(expect.stringContaining('something there: 2.'))
})

it('stays however often the link is lost', async () => {
  const program = olderProgram(1)
  for (let i = 0; i < 6; i += 1)
    expect(await program.check(program.linkIsLost)).toEqual({ stays: true, waited: 0 })
  expect(program.takeIn).toHaveBeenCalledTimes(6)
})

it('stays when the line falls silent before it is known to be lost, however often', async () => {
  const program = olderProgram(1)
  for (let i = 0; i < 6; i += 1) {
    expect(await program.check()).toEqual({ stays: true, waited: 30 })
    await vi.advanceTimersByTimeAsync(20 * SECOND)
    program.linkIsLost()
    await vi.advanceTimersByTimeAsync(0)
  }
})

it('counts from the beginning once a part arrived, also when the link is lost after that', async () => {
  const program = olderProgram(1)
  for (let i = 0; i < 2; i += 1) {
    expect((await program.check()).stays).toBe(true)
    await vi.advanceTimersByTimeAsync(30 * SECOND)
  }
  program.arrives(MB)
  expect((await program.check()).stays).toBe(true)
  program.linkIsLost()
  await vi.advanceTimersByTimeAsync(0)
  for (let i = 0; i < 2; i += 1) {
    expect((await program.check()).stays).toBe(true)
    await vi.advanceTimersByTimeAsync(30 * SECOND)
  }
})

it('is replaced after it refused three times', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const program = olderProgram(1)
  expect((await program.check(program.refuses)).stays).toBe(true)
  expect((await program.check(program.refuses)).stays).toBe(true)
  expect((await program.check(program.refuses)).stays).toBe(false)
})

it('stays while a long answer arrives, and only the first check waits for it', async () => {
  const program = olderProgram(1)
  const part = () => program.arrives(MB)
  expect(await program.check(part)).toEqual({ stays: true, waited: 30 })
  for (let seconds = 0; seconds < 200; seconds += 10) {
    await vi.advanceTimersByTimeAsync(10 * SECOND)
    part()
    expect(await program.check()).toEqual({ stays: true, waited: 0 })
  }
  expect(program.takeIn).toHaveBeenCalledOnce()
  program.isMet()
  program.allIsOver()
  expect((await program.check()).stays).toBe(false)
})
