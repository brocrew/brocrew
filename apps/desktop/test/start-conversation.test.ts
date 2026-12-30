import { expect, it, vi } from 'vitest'
import { startConversation } from '../src/renderer/src/lib/start-conversation'
import { createDraftBook, draftSlot, joiningTheBox } from '../src/renderer/src/lib/drafts'
import type { SessionStore } from '../src/renderer/src/lib/session-store'

const input = {
  provider: 'codex' as const,
  connectionId: 'codex:sign-in',
  model: 'picked-model',
  approvalMode: 'auto' as const,
}

it('returns a failed first message beside later typing and keeps its attachments', async () => {
  const drafts = createDraftBook()
  const slot = draftSlot('opened')
  const attachment = { path: '/fixture/note.txt', kind: 'file' as const, outsideCwd: false }
  const store = {
    create: vi.fn(async () => 'opened'),
    keepUntilShown: () => () => {},
    isLive: () => true,
    send: vi.fn(async () => {
      drafts.write(slot, 'Later typing')
      return false
    }),
    get: () => ({ error: 'Not sent.' }),
  } as unknown as SessionStore
  const opened = vi.fn()
  const picked = vi.fn()
  const accepted = await startConversation(store, input, 'First message', [attachment], {
    door: 'front-door',
    approvalChosen: true,
    saveApproval: vi.fn(),
    lists: { picked },
    opened,
    restore(id, text, paths) {
      drafts.write(draftSlot(id), joiningTheBox(drafts.read(draftSlot(id)), text))
      drafts.paths.handing(draftSlot(id)).stage(paths)
    },
  })
  expect(accepted).toBe(true)
  expect(opened).toHaveBeenCalledExactlyOnceWith('opened')
  expect(picked).toHaveBeenCalledExactlyOnceWith({
    provider: input.provider,
    connectionId: input.connectionId,
    model: input.model,
    effort: null,
  })
  expect(store.create).toHaveBeenCalledWith(input, 'front-door', undefined)
  expect(drafts.read(slot)).toBe('Later typing\n\nFirst message')
  expect(drafts.paths.handing(slot).staged).toEqual([attachment])
})

it('says of the first message of a start by the assistant who passed it on', async () => {
  const send = vi.fn(async () => true)
  const store = {
    create: vi.fn(async () => 'opened'),
    keepUntilShown: () => () => {},
    isLive: () => true,
    send,
    get: () => null,
  } as unknown as SessionStore
  const passedOn = { ...input, passedOnBy: 'sess_assistant' } as const
  const picked = vi.fn()
  // Where the window keeps the person's own pick, it does so in `lists`.
  const hooks = {
    door: 'sheet' as const,
    approvalChosen: true,
    saveApproval: vi.fn(),
    opened: vi.fn(),
    restore: vi.fn(),
    lists: { picked },
  }
  expect(await startConversation(store, passedOn, 'First message', [], hooks)).toBe(true)
  expect(store.create).toHaveBeenCalledWith(passedOn, 'sheet', undefined)
  expect(send).toHaveBeenCalledWith(
    'opened',
    'First message',
    'now',
    [],
    undefined,
    'sess_assistant',
  )
  expect(picked, 'its choice is not the person’s next one').not.toHaveBeenCalled()
})

it('saves the first approval choice before showing or sending, and undoes a refused save', async () => {
  const store = {
    create: vi.fn(async () => 'opened'),
    keepUntilShown: () => () => {},
    isLive: () => true,
    close: vi.fn(async () => true),
    noteLaunchFailure: vi.fn(),
    send: vi.fn(),
  } as unknown as SessionStore
  const opened = vi.fn()
  const picked = vi.fn()
  const save = vi.fn(async () => 'Could not save the choice. Try again.')
  expect(
    await startConversation(store, input, 'First message', [], {
      door: 'front-door',
      approvalChosen: false,
      saveApproval: save,
      lists: { picked },
      opened,
      restore: vi.fn(),
    }),
  ).toBe(false)
  expect(save).toHaveBeenCalledExactlyOnceWith('auto')
  expect(store.close).toHaveBeenCalledExactlyOnceWith('opened')
  expect(opened).not.toHaveBeenCalled()
  expect(picked).not.toHaveBeenCalled()
  expect(store.send).not.toHaveBeenCalled()
})
