import { expect, it } from 'vitest'
import { McpCallsInFlight } from '../src/codex/external-mcp'

it('says which call an approval is for only where one call can be it', () => {
  const calls = new McpCallsInFlight()
  const start = (id: string) =>
    calls.note('item/started', {
      item: { type: 'mcpToolCall', id, server: 'shop', tool: 'order' },
    })

  start('first')
  expect(calls.claim('shop', 'order')).toEqual({ tool: 'order', callId: 'first' })

  start('second')
  start('third')
  expect(calls.claim('shop', 'order')).toEqual({ tool: 'order' })
})
