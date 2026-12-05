import { describe, expect, it } from 'vitest'
import { giveRequestSchema } from '../src/main/runtime/give-request'

const request = {
  profile: 'fictional-mapmaker',
  title: 'Draw the island',
  brief: 'Draw a map of the fictional island.',
  definition_of_done: 'The map names the harbor.',
  to: 'new',
  conversation_title: 'Island map',
  provider: 'codex',
}

describe('giving work with a connection', () => {
  it('keeps the connection named for the new conversation', () => {
    const named = { ...request, connectionId: 'fictional-harbor' }
    expect(giveRequestSchema.safeParse(named)).toEqual({ success: true, data: named })
  })

  it('continues to accept a give without a named connection', () => {
    expect(giveRequestSchema.safeParse(request)).toEqual({ success: true, data: request })
  })
})
