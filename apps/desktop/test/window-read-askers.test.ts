import { expect, it } from 'vitest'
import { askingAs, noteWindowAsk, windowAsksSays } from '../src/main/window-read-askers'

// Card 1516: the ten-minute health line says who asked for each listing, routes and incidents
// answer and how it was answered, so the next log counts the callers behind the worker's reads.

it('names the asker across awaits, most worker reads first, and starts again once said', async () => {
  expect(windowAsksSays()).toBeNull()
  await askingAs('listResumable', async () => {
    noteWindowAsk('listing', 'read')
    await Promise.resolve()
    noteWindowAsk('listing', 'kept')
  })
  await askingAs('personsQueue', async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    noteWindowAsk('incidents', 'read')
    noteWindowAsk('incidents', 'read')
    noteWindowAsk('incidents', 'joined')
  })
  noteWindowAsk('routes', 'kept')
  expect(windowAsksSays()).toBe(
    'window answers by asker: incidents by personsQueue: read 2, joined 1, kept 0; ' +
      'listing by listResumable: read 1, joined 0, kept 1; ' +
      'routes by other: read 0, joined 0, kept 1',
  )
  expect(windowAsksSays()).toBeNull()
})
