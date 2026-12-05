import { lstat, mkdir, readdir, readFile, rename, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_READ_FILES, type ThemeReadFiles } from '../../src/main/themes/files'
import { ACTIVE_THEME_FILE, writeActiveTheme } from '../../src/main/themes/state'
import { themeProblem } from '../../src/main/themes/words'
import { DEFINED } from './fixtures'
import { childTheme, putTheme, RED_PNG } from './host-fixtures'
import { setUp, cleanUp, fixture, held, anOriginal } from './a-theme-held-for-a-moment.fixture'

/**
 * The theme list and every look on the way to it wait out a hold, an unknown stays listed, a theme
 * built on a built-in the app cannot read right now is said so, and a low-contrast saved theme read
 * while the system refuses it. The shared fixture is `a-theme-held-for-a-moment.fixture.ts`.
 */

// The themes' own retries skip their pauses here (an atomic write still waits);
// `recovery/files.test.ts` proves the schedule.
vi.mock('@brobot2/runtime/atomic-write', async (original) =>
  (await import('./without-pauses')).withoutPauses(await original()),
)

beforeEach(setUp)
afterEach(cleanUp)

describe('every look and listing on the way to the list waits out a hold, and an unknown stays listed', () => {
  const unavailable = (id: string, source: 'mine' | 'built-in') => ({
    id,
    name: id,
    source,
    status: 'refused',
    problems: [{ at: 'theme.json', says: 'The file could not be read.' }],
    reason: 'The file could not be read.',
  })

  /** A store whose look at `path` and listing of `listed` are refused while `refusing()` holds. */
  function holding(options: {
    look?: string
    listed?: string
    readFiles?: ThemeReadFiles
    refusing?: () => boolean
  }) {
    const refusing = options.refusing ?? (() => true)
    return fixture.store({
      problem: themeProblem,
      loader: {
        sample: () => true,
        ...(options.readFiles ? { readFiles: options.readFiles } : {}),
      },
      files: {
        rename,
        lstat: async (path) => {
          if (path === options.look && refusing()) throw held('EPERM')
          return lstat(path)
        },
        readdir: async (path) => {
          if (path === options.listed && refusing()) throw held('EBUSY')
          return readdir(path)
        },
      },
    })
  }

  it('a library folder that can’t be looked at keeps the chosen theme listed, and it comes back later', async () => {
    const original = await anOriginal()
    const store = holding({ look: fixture.library })
    await store.start()
    expect(store.snapshot().themes).toContainEqual(unavailable('mine', 'mine'))
    expect(store.snapshot().active).not.toBe('mine')
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
    await store.close()
    const later = fixture.store({ problem: themeProblem })
    await later.start()
    expect(later.snapshot().active).toBe('mine')
  })

  it('a library that can’t be listed keeps every theme known from the last load listed', async () => {
    const original = await anOriginal()
    await fixture.store({ problem: themeProblem }).save({ theme: childTheme('other', 'Other') })
    let refusing = false
    const store = holding({ listed: fixture.library, refusing: () => refusing })
    await store.start()
    expect(store.snapshot().active).toBe('mine')
    refusing = true
    const listed = await store.refresh()
    expect(listed.themes).toContainEqual(unavailable('mine', 'mine'))
    expect(listed.themes).toContainEqual(unavailable('other', 'mine'))
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
    refusing = false
    const back = await store.refresh()
    expect(back.active).toBe('mine')
    expect(back.themes).toContainEqual(expect.objectContaining({ id: 'other', status: 'ok' }))
  })

  it.each([
    ['looked at', { look: 'builtIns' }],
    ['listed', { listed: 'builtIns' }],
  ] as const)(
    'a built-in folder that can’t be %s keeps the chosen built-in listed',
    async (_, which) => {
      await writeActiveTheme(fixture.userData, 'defined')
      const where = fixture.builtIns
      const store = holding('look' in which ? { look: where } : { listed: where })
      await store.start()
      expect(store.snapshot().themes).toContainEqual(unavailable('defined', 'built-in'))
      expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE), 'utf8')).toBe(
        '{"theme":"defined"}\n',
      )
    },
  )

  it('a choice that can’t be read shows the default with the fallback words, and is kept for later', async () => {
    const original = await anOriginal()
    const choice = refusedReadsAt(join(fixture.userData, ACTIVE_THEME_FILE))
    const store = holding({ readFiles: choice })
    await store.start()
    expect(store.snapshot().active).not.toBe('mine')
    expect(store.snapshot().reason).toBe(
      "This theme is missing or can't be used, so the default look is shown.",
    )
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
    await store.close()
    const later = fixture.store({ problem: themeProblem })
    await later.start()
    expect(later.snapshot().active).toBe('mine')
  })

  it('a choice that can’t be read after it was read keeps the one read before', async () => {
    await anOriginal()
    let refusing = false
    const store = holding({
      readFiles: {
        ...THEME_READ_FILES,
        open: async (path, flags) => {
          if (refusing && path.endsWith(ACTIVE_THEME_FILE)) throw held('EACCES')
          return THEME_READ_FILES.open(path, flags)
        },
      },
    })
    await store.start()
    refusing = true
    expect((await store.refresh()).active).toBe('mine')
  })

  it('a theme whose read is refused once is listed as it is', async () => {
    await anOriginal()
    let refusals = 1
    const store = holding({
      readFiles: {
        ...THEME_READ_FILES,
        open: async (path, flags) => {
          if (path.replaceAll('\\', '/').endsWith('/mine/theme.json') && refusals-- > 0)
            throw held('EBUSY')
          return THEME_READ_FILES.open(path, flags)
        },
      },
    })
    await store.start()
    expect(store.snapshot().themes).toContainEqual(
      expect.objectContaining({ id: 'mine', status: 'ok' }),
    )
    expect(store.snapshot().active).toBe('mine')
  })

  it('a save whose old history can’t be listed fails and leaves the theme and its history whole', async () => {
    const original = await anOriginal()
    const first = fixture.store({ problem: themeProblem })
    await first.start()
    expect(await first.save({ theme: childTheme('mine', 'Second'), replace: true })).toMatchObject({
      outcome: 'ok',
    })
    const second = await readFile(join(fixture.library, 'mine', 'theme.json'))
    const history = await readdir(join(fixture.library, 'mine', '.history'))
    const store = holding({ listed: join(fixture.library, 'mine', '.history') })
    await store.start()
    expect(await store.save({ theme: childTheme('mine', 'Third'), replace: true })).toEqual({
      outcome: 'refused',
      rail: 'theme-invalid',
      problems: [{ at: 'theme.json', says: 'The theme could not be saved.' }],
    })
    expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(second)
    expect(await readdir(join(fixture.library, 'mine', '.history'))).toEqual(history)
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)
  })
})

describe('a theme built on a built-in the app can’t read right now', () => {
  const COPY = '.theme-mine.00000000-0000-4000-8000-000000000008.previous'
  const OLDER = '.theme-mine.00000000-0000-4000-8000-000000000009.previous'
  const unreadable = 'The file could not be read.'
  const unavailable = (id: string, source: 'mine' | 'built-in', at = 'theme.json') => ({
    id,
    name: id,
    source,
    status: 'refused',
    problems: [{ at, says: unreadable }],
    reason: unreadable,
  })
  /** A theme of its own that extends nothing, so no built-in decides whether it can be used. */
  const standalone = (name: string) => ({ ...DEFINED, id: 'mine', name })

  type Refusal = 'looked at' | 'listed' | 'read'
  const REFUSALS: readonly Refusal[] = ['looked at', 'listed', 'read']

  function refusingBuiltIn(
    refusal: Refusal,
    refusing: () => boolean,
    moves: string[] = [],
    builtInIds: readonly string[] = ['defined'],
  ) {
    return fixture.store({
      problem: themeProblem,
      builtInIds,
      loader: {
        sample: () => true,
        readFiles: {
          ...THEME_READ_FILES,
          open: async (path, flags) => {
            if (
              refusal === 'read' &&
              path.startsWith(join(fixture.builtIns, 'defined')) &&
              refusing()
            )
              throw held('EPERM')
            return THEME_READ_FILES.open(path, flags)
          },
        },
      },
      files: {
        rename: async (from, to) => {
          moves.push(`${String(from)} -> ${String(to)}`)
          await rename(from, to)
        },
        lstat: async (path) => {
          if (refusal === 'looked at' && path === fixture.builtIns && refusing())
            throw held('EACCES')
          return lstat(path)
        },
        readdir: async (path) => {
          if (refusal === 'listed' && path === fixture.builtIns && refusing()) throw held('EBUSY')
          return readdir(path)
        },
      },
    })
  }

  /** An older complete copy of "mine" that extends nothing, a minute older than the newest. */
  async function anOlderStandaloneCopy(): Promise<string> {
    const older = join(fixture.library, OLDER)
    await mkdir(older)
    await writeFile(join(older, 'theme.json'), JSON.stringify(standalone('Older')))
    const past = new Date(Date.now() - 60_000)
    await utimes(older, past, past)
    return older
  }

  const cases = REFUSALS.flatMap((refusal) =>
    (['a fresh', 'a previously good'] as const).map((when) => [refusal, when] as const),
  )

  it.each(cases)(
    'a newest copy on a built-in that can’t be %s (%s store) is listed, holds its place, and is put back later',
    async (refusal, when) => {
      const original = await anOriginal()
      let refusing = false
      const moves: string[] = []
      const store = refusingBuiltIn(refusal, () => refusing, moves)
      if (when === 'a previously good') {
        expect((await store.start()).active).toBe('mine')
        expect(store.raw('defined')?.name).toBe('Defined')
      }
      const newer = join(fixture.library, COPY)
      await rename(join(fixture.library, 'mine'), newer)
      const older = await anOlderStandaloneCopy()
      refusing = true
      const seen = when === 'a fresh' ? await store.start() : await store.refresh()
      expect(seen.themes).toContainEqual(unavailable('mine', 'mine'))
      expect(seen.themes).toContainEqual(unavailable('defined', 'built-in'))
      expect(seen.active).not.toBe('mine')
      expect(store.raw('mine')).toBeNull()
      expect(moves.filter((move) => move.includes('.previous'))).toEqual([])
      expect((await readdir(fixture.library)).includes('mine')).toBe(false)
      expect(await readFile(join(newer, 'theme.json'))).toEqual(original.theme)
      expect(await readFile(join(newer, 'assets/red.png'))).toEqual(RED_PNG)
      expect(await readFile(join(older, 'theme.json'), 'utf8')).toContain('"Older"')
      expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)

      refusing = false
      const back = await store.refresh()
      expect(back.active).toBe('mine')
      expect(store.raw('mine')?.name).toBe('Original')
      expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
      expect(await readFile(join(older, 'theme.json'), 'utf8')).toContain('"Older"')
    },
  )

  it.each(REFUSALS)(
    'a newest copy that extends no built-in is put back and used while the built-in can’t be %s',
    async (refusal) => {
      await anOriginal()
      const copy = join(fixture.library, COPY)
      await rename(join(fixture.library, 'mine'), copy)
      await writeFile(join(copy, 'theme.json'), JSON.stringify(standalone('Standalone')))
      const store = refusingBuiltIn(refusal, () => true)
      const seen = await store.start()
      expect(seen.active).toBe('mine')
      expect(store.raw('mine')?.name).toBe('Standalone')
      expect(await readFile(join(fixture.library, 'mine', 'theme.json'), 'utf8')).toContain(
        '"Standalone"',
      )
    },
  )

  it.each(REFUSALS)(
    'a newest copy whose base is no built-in at all is still broken while the built-ins can’t be %s: the older one is put back',
    async (refusal) => {
      await anOriginal()
      const newer = join(fixture.library, COPY)
      await rename(join(fixture.library, 'mine'), newer)
      await writeFile(
        join(newer, 'theme.json'),
        JSON.stringify({ ...childTheme('mine', 'Nowhere'), extends: 'nowhere' }),
      )
      await anOlderStandaloneCopy()
      const store = refusingBuiltIn(refusal, () => true)
      const seen = await store.start()
      expect(seen.active).toBe('mine')
      expect(store.raw('mine')?.name).toBe('Older')
      expect(await readFile(join(newer, 'theme.json'), 'utf8')).toContain('"Nowhere"')
    },
  )

  it.each(cases)(
    'a person’s theme on a built-in that can’t be %s (%s store) stays listed, unused and whole, and comes back',
    async (refusal, when) => {
      const original = await anOriginal()
      await putTheme(fixture.library, 'solo', { ...standalone('Solo'), id: 'solo' })
      let refusing = when === 'a fresh'
      const store = refusingBuiltIn(refusal, () => refusing)
      if (when === 'a previously good') {
        expect((await store.start()).active).toBe('mine')
        refusing = true
      }
      const seen = when === 'a fresh' ? await store.start() : await store.refresh()
      expect(seen.themes).toContainEqual(unavailable('mine', 'mine', 'extends'))
      expect(seen.themes).toContainEqual(unavailable('defined', 'built-in'))
      expect(seen.themes).toContainEqual(expect.objectContaining({ id: 'solo', status: 'ok' }))
      expect(seen.active).not.toBe('mine')
      expect(store.raw('mine')).toBeNull()
      expect(await readFile(join(fixture.library, 'mine', 'theme.json'))).toEqual(original.theme)
      expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)

      refusing = false
      const back = await store.refresh()
      expect(back.active).toBe('mine')
      expect(store.raw('mine')?.name).toBe('Original')
    },
  )

  it('a built-in on a built-in that can’t be read is listed as unreadable, and loads later', async () => {
    await putTheme(fixture.builtIns, 'kid', childTheme('kid', 'Kid'))
    let refusing = true
    const store = refusingBuiltIn('read', () => refusing, [], ['defined', 'kid'])
    const seen = await store.start()
    expect(seen.themes).toContainEqual(unavailable('kid', 'built-in', 'extends'))
    expect(seen.themes).toContainEqual(unavailable('defined', 'built-in'))
    refusing = false
    await store.refresh()
    expect(store.raw('kid')?.name).toBe('Kid')
  })

  it('a theme saved on a built-in that can’t be read is refused as unreadable, and nothing is written', async () => {
    const store = refusingBuiltIn('read', () => true)
    await store.start()
    expect(await store.save({ theme: childTheme('fresh', 'Fresh') })).toEqual({
      outcome: 'refused',
      rail: 'theme-invalid',
      problems: [{ at: 'extends', says: unreadable }],
    })
    expect((await readdir(fixture.library)).filter((name) => name.includes('fresh'))).toEqual([])
  })

  describe('a base named with spaces around it, as validation reads it', () => {
    /** A person's theme on " defined ", which validation reads as "defined". */
    const padded = (name: string) => ({ ...childTheme('mine', name), extends: ' defined ' })

    it('loads on its base when the base reads', async () => {
      await putTheme(fixture.library, 'mine', padded('Padded'))
      const store = refusingBuiltIn('read', () => false)
      const seen = await store.start()
      expect(seen.themes).toContainEqual(expect.objectContaining({ id: 'mine', status: 'ok' }))
      expect(store.raw('mine')?.name).toBe('Padded')
    })

    it.each(REFUSALS)(
      'is unresolved while its base can’t be %s, and loads once it reads',
      async (refusal) => {
        await putTheme(fixture.library, 'mine', padded('Padded'))
        await writeActiveTheme(fixture.userData, 'mine')
        let refusing = true
        const store = refusingBuiltIn(refusal, () => refusing)
        const seen = await store.start()
        expect(seen.themes).toContainEqual(unavailable('mine', 'mine', 'extends'))
        expect(seen.active).not.toBe('mine')
        expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE), 'utf8')).toBe(
          '{"theme":"mine"}\n',
        )
        refusing = false
        expect((await store.refresh()).active).toBe('mine')
        expect(store.raw('mine')?.name).toBe('Padded')
      },
    )

    it.each(REFUSALS)(
      'as the newest copy, holds its place while its base can’t be %s, and is put back later',
      async (refusal) => {
        const original = await anOriginal()
        const newer = join(fixture.library, COPY)
        await rename(join(fixture.library, 'mine'), newer)
        await writeFile(join(newer, 'theme.json'), JSON.stringify(padded('Padded')))
        const older = await anOlderStandaloneCopy()
        let refusing = true
        const moves: string[] = []
        const store = refusingBuiltIn(refusal, () => refusing, moves)
        const seen = await store.start()
        expect(seen.themes).toContainEqual(unavailable('mine', 'mine'))
        expect(store.raw('mine')).toBeNull()
        expect(moves.filter((move) => move.includes('.previous'))).toEqual([])
        expect(await readFile(join(newer, 'theme.json'), 'utf8')).toContain('"Padded"')
        expect(await readFile(join(older, 'theme.json'), 'utf8')).toContain('"Older"')
        expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(original.active)

        refusing = false
        const back = await store.refresh()
        expect(back.active).toBe('mine')
        expect(store.raw('mine')?.name).toBe('Padded')
        expect(await readFile(join(older, 'theme.json'), 'utf8')).toContain('"Older"')
      },
    )

    it.each([
      ['an invisible control character', ' defined\u0007'],
      ['nothing but spaces', '   '],
      ['an unknown name', ' nowhere '],
    ])(
      'a base with %s is still broken while the base can’t be read: the older copy is put back',
      async (_, base) => {
        await anOriginal()
        const newer = join(fixture.library, COPY)
        await rename(join(fixture.library, 'mine'), newer)
        await writeFile(
          join(newer, 'theme.json'),
          JSON.stringify({ ...childTheme('mine', 'Malformed'), extends: base }),
        )
        await anOlderStandaloneCopy()
        const store = refusingBuiltIn('read', () => true)
        const seen = await store.start()
        expect(seen.active).toBe('mine')
        expect(store.raw('mine')?.name).toBe('Older')
        expect(await readFile(join(newer, 'theme.json'), 'utf8')).toContain('"Malformed"')
      },
    )
  })
})

describe('a low-contrast saved theme read while the system refuses it', () => {
  /** A theme of a person's own whose only fault is text too faint for today's check. */
  const faint = (name: string) => ({
    ...DEFINED,
    id: 'mine',
    name,
    content: { ...DEFINED.content, ink: '#c8c8c8' },
  })
  const COPY = '.theme-mine.00000000-0000-4000-8000-00000000000a.previous'
  const OLDER = '.theme-mine.00000000-0000-4000-8000-00000000000b.previous'
  const unavailable = {
    id: 'mine',
    name: 'mine',
    source: 'mine',
    status: 'refused',
    problems: [{ at: 'theme.json', says: 'The file could not be read.' }],
    reason: 'The file could not be read.',
  }

  /** A store whose reads of `mine`'s theme.json, or of its copies', are refused while `refusing()`. */
  const refusingMine = (refusing: () => boolean) =>
    fixture.store({
      problem: themeProblem,
      loader: {
        sample: () => true,
        readFiles: {
          ...THEME_READ_FILES,
          open: async (path, flags) => {
            if (
              /\/(mine|\.theme-mine\.[^/]*\.previous)\/theme\.json$/.test(
                path.replaceAll('\\', '/'),
              ) &&
              refusing()
            )
              throw held('EPERM')
            return THEME_READ_FILES.open(path, flags)
          },
        },
      },
      files: {
        rename: async (from, to) => {
          if (refusing() && String(from).includes('.previous'))
            throw new Error('a copy was moved while its read was refused')
          await rename(from, to)
        },
      },
    })

  const noted = (snapshot: { themes: readonly { id: string; problems?: readonly unknown[] }[] }) =>
    snapshot.themes.find((theme) => theme.id === 'mine')

  it('is unavailable while its read is refused, and loads once it reads', async () => {
    await putTheme(fixture.library, 'mine', faint('Faint'))
    await writeActiveTheme(fixture.userData, 'mine')
    const choice = await readFile(join(fixture.userData, ACTIVE_THEME_FILE))
    let refusing = true
    const store = refusingMine(() => refusing)
    const seen = await store.start()
    expect(seen.themes).toContainEqual(unavailable)
    expect(seen.active).not.toBe('mine')
    expect(await readFile(join(fixture.userData, ACTIVE_THEME_FILE))).toEqual(choice)

    refusing = false
    const back = await store.refresh()
    expect(back.active).toBe('mine')
    const mine = noted(back)
    expect(mine).toMatchObject({ status: 'ok', name: 'Faint' })
    expect(mine?.problems).toBeUndefined()
  })

  it('a read refused once loads, not as unavailable', async () => {
    await putTheme(fixture.library, 'mine', faint('Faint'))
    let refusals = 1
    const store = refusingMine(() => refusals-- > 0)
    const seen = await store.start()
    expect(noted(seen)).toMatchObject({ status: 'ok', name: 'Faint' })
    expect(noted(seen)?.problems).toBeUndefined()
  })

  it('a low-contrast set-aside copy is put back, not passed over', async () => {
    const newer = join(fixture.library, COPY)
    await putTheme(fixture.library, COPY, faint('Faint'))
    const older = join(fixture.library, OLDER)
    await putTheme(fixture.library, OLDER, { ...DEFINED, id: 'mine', name: 'Older' })
    const past = new Date(Date.now() - 60_000)
    await utimes(older, past, past)
    let refusing = true
    const store = refusingMine(() => refusing)
    const seen = await store.start()
    expect(seen.themes).toContainEqual(unavailable)
    expect((await readdir(fixture.library)).includes('mine')).toBe(false)
    expect(await readFile(join(newer, 'theme.json'), 'utf8')).toContain('"Faint"')

    refusing = false
    const back = await store.refresh()
    expect(noted(back)).toMatchObject({ status: 'ok', name: 'Faint' })
    expect(noted(back)?.problems).toBeUndefined()
    expect(await readFile(join(older, 'theme.json'), 'utf8')).toContain('"Older"')
  })
})

function refusedReadsAt(at: string): ThemeReadFiles {
  return {
    ...THEME_READ_FILES,
    open: async (path, flags) => {
      if (path === at) throw held('EPERM')
      return THEME_READ_FILES.open(path, flags)
    },
  }
}
