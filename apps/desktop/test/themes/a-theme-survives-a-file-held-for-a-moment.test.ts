import { lstat, mkdir, readdir, readFile, rename, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_READ_FILES, type ThemeReadFiles } from '../../src/main/themes/files'
import { ACTIVE_THEME_FILE, writeActiveTheme } from '../../src/main/themes/state'
import { themeProblem } from '../../src/main/themes/words'
import { childTheme, RED_PNG } from './host-fixtures'
import {
  setUp,
  cleanUp,
  fixture,
  held,
  heldFor,
  intoLibrary,
  outOfLibrary,
  theRollback,
  theChoice,
  anOriginal,
  noLeftovers,
} from './a-theme-held-for-a-moment.fixture'

// The themes' own retries skip their pauses here (an atomic write still waits);
// `recovery/files.test.ts` proves the schedule.
vi.mock('@brobot2/runtime/atomic-write', async (original) =>
  (await import('./without-pauses')).withoutPauses(await original()),
)

beforeEach(setUp)
afterEach(cleanUp)

describe('saving a theme while a file is held for a moment', () => {
  it.each(['EPERM', 'EBUSY', 'EACCES'])(
    'a new theme moved into the library through one %s is saved',
    async (code) => {
      const into = heldFor(1, code, intoLibrary('fresh'))
      const store = fixture.store({
        problem: themeProblem,
        files: { rename: (from, to) => into.rename(from, to) },
      })
      await store.start()
      expect(await store.save({ theme: childTheme('fresh', 'Fresh') })).toMatchObject({
        outcome: 'ok',
        id: 'fresh',
      })
      expect(into.refusalsLeft()).toBe(0)
      expect(store.raw('fresh')?.name).toBe('Fresh')
      await noLeftovers()
    },
  )

  it('a replacement whose old folder is held once while it is set aside is saved', async () => {
    await anOriginal()
    const aside = heldFor(1, 'EBUSY', outOfLibrary('mine'))
    const store = fixture.store({
      problem: themeProblem,
      files: { rename: (from, to) => aside.rename(from, to) },
    })
    await store.start()
    expect(
      await store.save({ theme: childTheme('mine', 'Replacement'), replace: true }),
    ).toMatchObject({ outcome: 'ok' })
    expect(aside.refusalsLeft()).toBe(0)
    expect(store.raw('mine')?.name).toBe('Replacement')
    await noLeftovers()
  })

  it('a replacement held once on its way into the library is saved', async () => {
    await anOriginal()
    const into = heldFor(1, 'EPERM', intoLibrary('mine'))
    const store = fixture.store({
      problem: themeProblem,
      files: { rename: (from, to) => into.rename(from, to) },
    })
    await store.start()
    expect(
      await store.save({ theme: childTheme('mine', 'Replacement'), replace: true }),
    ).toMatchObject({ outcome: 'ok' })
    expect(into.refusalsLeft()).toBe(0)
    expect(store.raw('mine')?.name).toBe('Replacement')
    await noLeftovers()
  })

  it('a replacement that is never let into the library is refused, and the original stays whole', async () => {
    const original = await anOriginal()
    const never = heldFor(Number.POSITIVE_INFINITY, 'EPERM', intoLibrary('mine'))
    const store = fixture.store({
      problem: themeProblem,
      files: { rename: (from, to) => never.rename(from, to) },
    })
    await store.start()
    expect(await store.save({ theme: childTheme('mine', 'Replacement'), replace: true })).toEqual({
      outcome: 'refused',
      rail: 'theme-invalid',
      problems: [{ at: 'theme.json', says: 'The theme could not be saved.' }],
    })
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(await readFile(join(fixture.library, 'mine', 'assets/red.png'))).toEqual(RED_PNG)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
    expect((await store.refresh()).active).toBe('mine')
    await noLeftovers()
  })

  it('when the put-back is held too, it waits and the original comes back whole', async () => {
    const original = await anOriginal()
    const never = heldFor(Number.POSITIVE_INFINITY, 'EPERM', intoLibrary('mine'))
    const back = heldFor(2, 'EBUSY', theRollback('mine'))
    const store = fixture.store({
      problem: themeProblem,
      files: {
        rename: async (from, to) => {
          if (never.refuses(String(from), String(to))) throw held('EPERM')
          if (back.refuses(String(from), String(to))) throw held('EBUSY')
          await rename(from, to)
        },
      },
    })
    await store.start()
    expect(
      await store.save({ theme: childTheme('mine', 'Replacement'), replace: true }),
    ).toMatchObject({ outcome: 'refused', rail: 'theme-invalid' })
    expect(back.refusalsLeft()).toBe(0)
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
    expect(store.raw('mine')?.name).toBe('Original')
    await noLeftovers()
  })
})

describe('choosing a theme while its file is held for a moment', () => {
  it('a choice held once is written', async () => {
    await writeActiveTheme(fixture.userData, 'classic')
    const once = heldFor(1, 'EPERM', theChoice)
    await writeActiveTheme(fixture.userData, 'defined', {
      rename: (from, to) => once.rename(from, to),
    })
    expect(once.refusalsLeft()).toBe(0)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE), 'utf8')).toBe(
      '{"theme":"defined"}\n',
    )
  })

  it('a choice never let through is refused, and the earlier choice stays', async () => {
    await anOriginal()
    const never = heldFor(Number.POSITIVE_INFINITY, 'EBUSY', theChoice)
    const store = fixture.store({
      problem: themeProblem,
      files: { rename: (from, to) => never.rename(from, to) },
    })
    await store.start()
    expect(await store.set('classic')).toEqual({
      outcome: 'refused',
      rail: 'theme-invalid',
      problems: [{ at: ACTIVE_THEME_FILE, says: 'The theme choice could not be saved.' }],
    })
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE), 'utf8')).toBe(
      '{"theme":"mine"}\n',
    )
    expect(store.snapshot().active).toBe('mine')
    const entries = await readdir(fixture.userData)
    expect(entries.filter((name) => name.startsWith(`${ACTIVE_THEME_FILE}.`))).toEqual([])
  })

  it('a store choice held once goes through', async () => {
    await anOriginal()
    const once = heldFor(1, 'EACCES', theChoice)
    const store = fixture.store({
      problem: themeProblem,
      files: { rename: (from, to) => once.rename(from, to) },
    })
    await store.start()
    expect(await store.set('classic')).toMatchObject({ outcome: 'ok', active: 'classic' })
    expect(once.refusalsLeft()).toBe(0)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE), 'utf8')).toBe(
      '{"theme":"classic"}\n',
    )
  })
})

describe('a theme a save set aside and could not put back', () => {
  const setAside = async (): Promise<string[]> =>
    (await readdir(fixture.library)).filter((name) => /^\.theme-mine\..*\.previous$/.test(name))

  /** A save where both the move in and the move back are refused every time they are tried. */
  async function bothRefused() {
    const original = await anOriginal()
    const into = heldFor(Number.POSITIVE_INFINITY, 'EPERM', intoLibrary('mine'))
    const back = heldFor(Number.POSITIVE_INFINITY, 'EBUSY', theRollback('mine'))
    const store = fixture.store({
      problem: themeProblem,
      files: {
        rename: async (from, to) => {
          if (into.refuses(String(from), String(to))) throw held('EPERM')
          if (back.refuses(String(from), String(to))) throw held('EBUSY')
          await rename(from, to)
        },
      },
    })
    await store.start()
    const saved = await store.save({ theme: childTheme('mine', 'Replacement'), replace: true })
    await store.close()
    return { original, saved }
  }

  it('when both moves are refused to the end, the save fails and the copy is kept', async () => {
    const { original, saved } = await bothRefused()
    expect(saved).toEqual({
      outcome: 'refused',
      rail: 'theme-invalid',
      problems: [{ at: 'theme.json', says: 'The theme could not be saved.' }],
    })
    const kept = await setAside()
    expect(kept).toHaveLength(1)
    expect(await readFile(join(fixture.library, kept[0]!, 'theme.json'))).toEqual(original.theme)
    expect(await readFile(join(fixture.library, kept[0]!, 'assets/red.png'))).toEqual(RED_PNG)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
  })

  it('at the next start it is put back, listed, and still the workspace’s theme', async () => {
    const { original } = await bothRefused()
    const store = fixture.store({ problem: themeProblem })
    await store.start()
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(store.snapshot().themes).toContainEqual(
      expect.objectContaining({ id: 'mine', name: 'Original', status: 'ok' }),
    )
    expect(store.snapshot().active).toBe('mine')
    expect(await setAside()).toEqual([])
  })

  it('while it still can’t be put back, it is listed as unavailable, never missing', async () => {
    const { original } = await bothRefused()
    const stuck = heldFor(Number.POSITIVE_INFINITY, 'EPERM', theRollback('mine'))
    const store = fixture.store({
      problem: themeProblem,
      files: { rename: (from, to) => stuck.rename(from, to) },
    })
    await store.start()
    expect(store.snapshot().themes).toContainEqual({
      id: 'mine',
      name: 'mine',
      source: 'mine',
      status: 'refused',
      problems: [{ at: 'theme.json', says: 'The file could not be read.' }],
      reason: 'The file could not be read.',
    })
    expect(store.snapshot().active).not.toBe('mine')
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
    expect(await setAside()).toHaveLength(1)
    await store.close()
    const later = fixture.store({ problem: themeProblem })
    await later.start()
    expect(later.snapshot().active).toBe('mine')
  })

  it('a copy left beside a theme folder that exists leaves that folder alone, and is kept', async () => {
    await anOriginal()
    const stale = join(fixture.library, '.theme-mine.00000000-0000-4000-8000-000000000000.previous')
    await mkdir(stale)
    await writeFile(join(stale, 'theme.json'), JSON.stringify(childTheme('mine', 'Stale')))
    const store = fixture.store({ problem: themeProblem })
    await store.start()
    expect(store.raw('mine')?.name).toBe('Original')
    expect(await readFile(join(stale, 'theme.json'), 'utf8')).toContain('"Stale"')
  })

  it('a broken copy is left on disk as it is: not shown, not applied, not removed', async () => {
    await writeActiveTheme(fixture.userData, 'mine')
    const broken = join(
      fixture.library,
      '.theme-mine.00000000-0000-4000-8000-000000000001.previous',
    )
    await mkdir(broken, { recursive: true })
    await writeFile(join(broken, 'theme.json'), '{ not json')
    const store = fixture.store({ problem: themeProblem })
    await store.start()
    expect(store.snapshot().themes.map((row) => row.id)).not.toContain('mine')
    expect(store.snapshot().active).not.toBe('mine')
    expect(await readFile(join(broken, 'theme.json'), 'utf8')).toBe('{ not json')
    expect((await readdir(fixture.library)).includes('mine')).toBe(false)
  })

  it('a partial copy beside a complete older one: the complete one is put back', async () => {
    const { original } = await bothRefused()
    const partial = join(
      fixture.library,
      '.theme-mine.00000000-0000-4000-8000-000000000002.previous',
    )
    await mkdir(partial)
    const store = fixture.store({ problem: themeProblem })
    await store.start()
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(store.snapshot().active).toBe('mine')
    expect((await readdir(partial)).length).toBe(0)
  })
})

describe('a set-aside copy the system won’t let the app read or look beside', () => {
  const setAside = async (): Promise<string[]> =>
    (await readdir(fixture.library)).filter((name) => /^\.theme-mine\..*\.previous$/.test(name))

  /** Leaves "mine" set aside only, as a save whose moves were both refused to the end does. */
  async function onlyTheCopy() {
    const original = await anOriginal()
    const copy = join(fixture.library, '.theme-mine.00000000-0000-4000-8000-000000000003.previous')
    await rename(join(fixture.library, 'mine'), copy)
    return { original, copy }
  }

  /** Reads that the system refuses with `code` whenever the path matches. */
  const refusedReads = (code: string, matches: (path: string) => boolean): ThemeReadFiles => ({
    ...THEME_READ_FILES,
    open: async (path, flags) => {
      if (matches(path)) throw held(code)
      return THEME_READ_FILES.open(path, flags)
    },
  })

  const unavailable = {
    id: 'mine',
    name: 'mine',
    source: 'mine',
    status: 'refused',
    problems: [{ at: 'theme.json', says: 'The file could not be read.' }],
    reason: 'The file could not be read.',
  }

  it.each([
    [
      'its theme.json',
      (path: string) =>
        path.replaceAll('\\', '/').endsWith('/theme.json') && path.includes('.previous'),
    ],
    [
      'a picture in it',
      (path: string) =>
        path.replaceAll('\\', '/').endsWith('/red.png') && path.includes('.previous'),
    ],
  ])(
    'a complete copy whose %s stays unreadable is listed as unavailable, then put back once it reads',
    async (_, matches) => {
      const { original, copy } = await onlyTheCopy()
      const store = fixture.store({
        problem: themeProblem,
        loader: { sample: () => true, readFiles: refusedReads('EPERM', matches) },
      })
      await store.start()
      expect(store.snapshot().themes).toContainEqual(unavailable)
      expect(store.snapshot().active).not.toBe('mine')
      expect((await readdir(fixture.library)).includes('mine')).toBe(false)
      expect(await readFile(join(copy, 'theme.json'))).toEqual(original.theme)
      expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
      await store.close()

      const later = fixture.store({ problem: themeProblem })
      await later.start()
      expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
      expect(later.snapshot().active).toBe('mine')
      expect(await setAside()).toEqual([])
    },
  )

  it('a copy whose read is refused once is put back', async () => {
    const { original } = await onlyTheCopy()
    let refusals = 1
    const store = fixture.store({
      problem: themeProblem,
      loader: {
        sample: () => true,
        readFiles: refusedReads(
          'EBUSY',
          (path) =>
            path.replaceAll('\\', '/').endsWith('/theme.json') &&
            path.includes('.previous') &&
            refusals-- > 0,
        ),
      },
    })
    await store.start()
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(store.snapshot().active).toBe('mine')
  })

  it.each(['EACCES', 'EBUSY'])(
    'when looking at the theme’s folder is refused with %s, nothing is moved and both stay',
    async (code) => {
      const { copy, original } = await onlyTheCopy()
      const moves: string[] = []
      const store = fixture.store({
        problem: themeProblem,
        files: {
          rename: async (from, to) => {
            moves.push(`${String(from)} -> ${String(to)}`)
            await rename(from, to)
          },
          lstat: async (path) => {
            if (path === join(fixture.library, 'mine')) throw held(code)
            return lstat(path)
          },
        },
      })
      await store.start()
      expect(moves.filter((move) => move.includes('.previous'))).toEqual([])
      expect((await readdir(fixture.library)).includes('mine')).toBe(false)
      expect(await readFile(join(copy, 'theme.json'))).toEqual(original.theme)
      expect(await readFile(join(copy, 'assets/red.png'))).toEqual(RED_PNG)
      expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
      expect(store.snapshot().themes).toContainEqual(unavailable)
    },
  )

  it('a look at the theme’s folder refused once is tried again, and the copy is put back', async () => {
    const { original } = await onlyTheCopy()
    let refusals = 1
    const store = fixture.store({
      problem: themeProblem,
      files: {
        rename,
        lstat: async (path) => {
          if (path === join(fixture.library, 'mine') && refusals-- > 0) throw held('EBUSY')
          return lstat(path)
        },
      },
    })
    await store.start()
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(store.snapshot().active).toBe('mine')
  })

  it('an unreadable newest copy holds its place: an older complete one is not put back past it', async () => {
    const { original, copy } = await onlyTheCopy()
    const older = join(fixture.library, '.theme-mine.00000000-0000-4000-8000-000000000005.previous')
    await mkdir(older)
    await writeFile(join(older, 'theme.json'), JSON.stringify(childTheme('mine', 'Older')))
    const past = new Date(Date.now() - 60_000)
    await utimes(older, past, past)
    const store = fixture.store({
      problem: themeProblem,
      loader: {
        sample: () => true,
        readFiles: refusedReads(
          'EPERM',
          (path) => path.startsWith(copy) || path.includes('000000000003'),
        ),
      },
    })
    await store.start()
    expect(store.snapshot().themes).toContainEqual(unavailable)
    expect((await readdir(fixture.library)).includes('mine')).toBe(false)
    expect(await readFile(join(older, 'theme.json'), 'utf8')).toContain('"Older"')
    expect(await readFile(join(copy, 'theme.json'))).toEqual(original.theme)
  })

  it('when looking at a folder that is there is refused, the folder and the copy both stay', async () => {
    await anOriginal()
    const copy = join(fixture.library, '.theme-mine.00000000-0000-4000-8000-000000000004.previous')
    await mkdir(copy)
    await writeFile(join(copy, 'theme.json'), JSON.stringify(childTheme('mine', 'Stale')))
    const store = fixture.store({
      problem: themeProblem,
      files: {
        rename,
        lstat: async (path) => {
          if (path === join(fixture.library, 'mine')) throw held('EACCES')
          return lstat(path)
        },
      },
    })
    await store.start()
    expect(store.raw('mine')?.name).toBe('Original')
    expect(await readFile(join(copy, 'theme.json'), 'utf8')).toContain('"Stale"')
  })
})

describe('a set-aside copy the system won’t let the app look at', () => {
  const COPY = '.theme-mine.00000000-0000-4000-8000-000000000006.previous'
  const unavailable = {
    id: 'mine',
    name: 'mine',
    source: 'mine',
    status: 'refused',
    problems: [{ at: 'theme.json', says: 'The file could not be read.' }],
    reason: 'The file could not be read.',
  }

  /** A store whose look at a path ending in `name` is refused with `code` every time. */
  const lookRefused = (name: string, code: string) =>
    fixture.store({
      problem: themeProblem,
      files: {
        rename: async (from, to) => {
          if (String(from).endsWith(name))
            throw new Error('a copy that was never looked at was moved')
          await rename(from, to)
        },
        lstat: async (path) => {
          if (path.endsWith(name)) throw held(code)
          return lstat(path)
        },
      },
    })

  it('a copy that can’t be looked at keeps its theme listed, moves nothing, and is put back later', async () => {
    const original = await anOriginal()
    const copy = join(fixture.library, COPY)
    await rename(join(fixture.library, 'mine'), copy)
    const store = lookRefused(COPY, 'EPERM')
    await store.start()
    expect(store.snapshot().themes).toContainEqual(unavailable)
    expect(store.snapshot().active).not.toBe('mine')
    expect((await readdir(fixture.library)).includes('mine')).toBe(false)
    expect(await readFile(join(copy, 'theme.json'))).toEqual(original.theme)
    expect(await readFile(join(copy, 'assets/red.png'))).toEqual(RED_PNG)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
    await store.close()

    const later = fixture.store({ problem: themeProblem })
    await later.start()
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(later.snapshot().active).toBe('mine')
  })

  it('an older complete copy is not put back past a newer one that can’t be looked at', async () => {
    const original = await anOriginal()
    const newer = join(fixture.library, COPY)
    await rename(join(fixture.library, 'mine'), newer)
    const older = join(fixture.library, '.theme-mine.00000000-0000-4000-8000-000000000007.previous')
    await mkdir(older)
    await writeFile(join(older, 'theme.json'), JSON.stringify(childTheme('mine', 'Older')))
    const past = new Date(Date.now() - 60_000)
    await utimes(older, past, past)
    const store = lookRefused(COPY, 'EBUSY')
    await store.start()
    expect(store.snapshot().themes).toContainEqual(unavailable)
    expect((await readdir(fixture.library)).includes('mine')).toBe(false)
    expect(await readFile(join(older, 'theme.json'), 'utf8')).toContain('"Older"')
    expect(await readFile(join(newer, 'theme.json'))).toEqual(original.theme)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
  })
})
