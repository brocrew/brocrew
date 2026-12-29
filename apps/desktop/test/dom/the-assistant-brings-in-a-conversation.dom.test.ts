import { expect, it, vi } from 'vitest'
import type {
  ImportedFromHome,
  LibraryEntry,
  LibraryPage,
  LibraryQuery,
} from '../../src/shared/runtime-ipc'
import { askedScreen, change, refused, withDoors } from './asked-screen.fixture'
import { entry, page } from './library-filter-fixture'

const FERN = '11111111-2222-4333-8444-555555555555'
const outside = (over: Partial<LibraryEntry>) =>
  entry({ recordId: null, readable: false, providerSessionId: FERN, title: 'Fern', ...over })

const doors = {
  listLibrary: vi.fn<(query?: LibraryQuery) => Promise<LibraryPage>>(async () => page()),
  importUserHomeSession: vi.fn(async (): Promise<ImportedFromHome> => ({
    outcome: 'imported',
    sessionId: 'sess_fern',
    readable: true,
    note: 'A fictional note.',
  })),
}
withDoors(doors)

const finds = (...entries: LibraryEntry[]) =>
  doors.listLibrary.mockImplementation(async (query) =>
    query?.filters?.notImported ? page({ entries, matched: entries.length }) : page(),
  )

it('brings in the one conversation outside BroCrew that fits', async () => {
  await askedScreen()
  finds(outside({ provider: 'codex' }))
  await expect(change('bring-in-conversation', { target: 'fern' })).resolves.toEqual({
    done: true,
    says: 'A fictional note. Its id here is sess_fern.',
  })
  expect(doors.listLibrary).toHaveBeenCalledWith(
    expect.objectContaining({ query: 'fern', filters: { notImported: true } }),
  )
  expect(doors.importUserHomeSession.mock.calls).toEqual([
    [{ provider: 'codex', providerSessionId: FERN }],
  ])
})

it('picks none where several fit, and takes the one the person means by its id', async () => {
  await askedScreen()
  finds(
    outside({ cwd: '/fictional/garden' }),
    outside({ providerSessionId: 'other', title: 'Ferns' }),
  )
  const answer = await change('bring-in-conversation', { target: 'fern' })
  expect(answer).toEqual(refused('2 fit, so none was brought in.'))
  expect(answer.says).toContain(`/fictional/garden`)
  expect(answer.says).toContain(`id ${FERN}`)
  expect(doors.importUserHomeSession).not.toHaveBeenCalled()

  await expect(change('bring-in-conversation', { target: FERN })).resolves.toEqual(
    refused('which provider'),
  )
  await expect(
    change('bring-in-conversation', { target: FERN, provider: 'claude' }),
  ).resolves.toMatchObject({ done: true })
  expect(doors.importUserHomeSession.mock.calls).toEqual([
    [{ provider: 'claude', providerSessionId: FERN }],
  ])
})

it('says why nothing was brought in', async () => {
  await askedScreen()
  finds()
  await expect(change('bring-in-conversation', { target: 'fern' })).resolves.toEqual(
    refused('No conversation outside BroCrew fits fern.'),
  )
  finds(outside({}))
  doors.importUserHomeSession.mockResolvedValueOnce({
    outcome: 'still-writing',
    sessionId: null,
    readable: false,
    note: 'a fictional reason',
  })
  await expect(change('bring-in-conversation', { target: 'fern' })).resolves.toEqual(
    refused('a fictional reason'),
  )
})
