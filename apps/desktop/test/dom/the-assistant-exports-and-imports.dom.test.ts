import { runtime } from './runtime-screen-fixture'
import { expect, it, vi } from 'vitest'
import { noOwnerLink } from '../../src/shared/link-resolution'
import type { ExportAsked, ExportedSession, ImportedBundle } from '../../src/shared/runtime-ipc'
import { askedScreen, change, refused, withDoors } from './asked-screen.fixture'
import { page } from './library-filter-fixture'

const FILE = '/fictional/fern.brobot-session.json'
const RESTORED: Extract<ImportedBundle, { ok: true }> = {
  ok: true,
  sessionId: 'sess_fern',
  already: false,
  provider: 'claude',
  cwd: '/fictional/garden',
  events: 17,
}
const doors = {
  listLibrary: vi.fn(async () => page()),
  exportSession: vi.fn(
    async ({ sessionId, exportKind }: ExportAsked): Promise<ExportedSession> => ({
      kind: exportKind,
      path: `/fictional/${sessionId}.${exportKind}`,
      frames: 3,
      ledgerEntries: 5,
      resumable: false,
      note: 'A fictional note.',
    }),
  ),
  importBundleFile: vi.fn(async (): Promise<ImportedBundle> => RESTORED),
}

withDoors(doors)

it.each([
  ['export-conversation', 'bundle'],
  ['export-provider-file', 'native'],
] as const)('%s writes a file, and names the one that was written', async (kind, exportKind) => {
  await askedScreen()
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title: 'Fern',
    status: null,
    opens: { sessionId: 'sess_fern' },
  })
  await expect(change(kind, { target: 'W1.2' })).resolves.toEqual({
    done: true,
    says: `Fern is exported to /fictional/sess_fern.${exportKind}\nA fictional note.`,
  })
  expect(doors.exportSession.mock.calls).toEqual([[{ sessionId: 'sess_fern', exportKind }]])

  doors.exportSession.mockRejectedValueOnce(new Error('a fictional reason'))
  await expect(change(kind, { target: 'W1.2' })).resolves.toEqual({
    done: false,
    says: 'a fictional reason',
  })
})

it('exports nothing for an agent, or for what is not there', async () => {
  await askedScreen()
  runtime.resolveLink.mockResolvedValueOnce({
    state: 'available',
    kind: 'agent',
    title: 'Editor',
    status: null,
    opens: { identityId: 'agent:editor' },
  })
  await expect(change('export-conversation', { target: 'Editor' })).resolves.toEqual(
    refused('is an agent'),
  )
  runtime.resolveLink.mockResolvedValueOnce(noOwnerLink())
  await expect(change('export-conversation', { target: 'W9.9' })).resolves.toEqual(
    refused('Nothing is called W9.9.'),
  )
  expect(doors.exportSession).not.toHaveBeenCalled()
})

it('brings a file back, and All conversations reads again', async () => {
  const m = await askedScreen()
  m.q('rail-sessions').click()
  await expect.poll(() => m.all('library-restore').length).toBe(1)
  await expect.poll(() => doors.listLibrary.mock.calls.length).toBeGreaterThan(0)
  const before = doors.listLibrary.mock.calls.length
  await expect(change('import-conversation', { target: FILE })).resolves.toEqual({
    done: true,
    says: 'Restored 17 entries. Read only; can’t be resumed. Its id is sess_fern.',
  })
  expect(doors.importBundleFile.mock.calls).toEqual([[{ path: FILE }]])
  expect(doors.listLibrary.mock.calls.length).toBe(before + 1)
})

it('passes on why a file was not brought back, and never calls it done', async () => {
  const m = await askedScreen()
  m.q('rail-sessions').click()
  await expect.poll(() => doors.listLibrary.mock.calls.length).toBeGreaterThan(0)
  const before = doors.listLibrary.mock.calls.length
  doors.importBundleFile.mockResolvedValueOnce({ ok: false, reason: 'a fictional reason' })
  await expect(change('import-conversation', { target: FILE })).resolves.toEqual({
    done: false,
    says: 'a fictional reason',
  })
  expect(doors.listLibrary.mock.calls.length).toBe(before)
  doors.importBundleFile.mockResolvedValueOnce({ ...RESTORED, already: true })
  await expect(change('import-conversation', { target: FILE })).resolves.toEqual({
    done: false,
    says: 'You already have this conversation. Its id is sess_fern.',
  })
})
