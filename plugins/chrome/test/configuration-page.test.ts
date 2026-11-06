import { chromeSettingsScreen } from './helpers/settings-screen'
import { expect, it } from 'vitest'
function screen() {
  const view = chromeSettingsScreen()
  return { ...view, reply: view.rawReply }
}

const settle = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}
it('Configure page unwraps the generic result and sends explicit named MCP actions', async () => {
  const view = screen()
  expect(view.packets[0]).toEqual({
    channel: 'brocrew-plugin-tools:v1',
    requestId: '1',
    method: 'callTool',
    params: { tool: 'configuration_snapshot', arguments: {} },
  })
  view.reply({
    status: 'result',
    result: {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            configRevision: 0,
            profiles: [{ name: 'fern', enabled: true, open: true }],
            tabs: [],
          }),
        },
      ],
    },
  })
  await settle()
  const row = view.nodes.get('#profiles')!.children[0]
  expect(row.dataset.profile).toBe('fern')
  row.children[0].children[2].children[1].listeners.get('click')!({})
  expect(view.packets.at(-1)).toMatchObject({
    method: 'callTool',
    params: { tool: 'configure_profile', arguments: { action: 'open-window', profile: 'fern' } },
  })
})
it.each([
  { status: 'disabled' },
  { status: 'transport-error', message: 'fictional transport failure' },
  { status: 'protocol-error', error: { code: -1, message: 'fictional protocol failure' } },
  {
    status: 'result',
    result: { isError: true, content: [{ type: 'text', text: 'fictional package refusal' }] },
  },
])('Configure page preserves failure for generic reply %j', async (result) => {
  const view = screen()
  view.reply(result)
  await settle()
  expect(view.nodes.get('#profiles')!.children).toHaveLength(0)
  expect(view.nodes.get('#status')!.textContent).toBe('Plugin unavailable. Try again.')
})
