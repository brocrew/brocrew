import { expect, it } from 'vitest'
import { REFUSALS } from '../src/refusals.js'
import { createSettingsStore } from '../src/settings.js'
import { INES, ROWING } from './fakes.js'
import { adminToken, boot } from './package-fixture.js'

it('uses the same workspace permissions for Configure, tools and subscriptions', async () => {
  const { client, config, url } = await boot({ read: true, writable: [ROWING.jid] })
  const first = '675a7b52-16b7-4ad1-9143-055bec14e36f'
  const second = '6928004d-769c-41f0-ac0f-9d992967a99f'
  const call = (workspace: string, name: string, args: Record<string, unknown>) =>
    client.callTool({
      name,
      arguments: args,
      _meta: { 'brocrew/conversation': { workspace, conversation: 'one', label: workspace } },
    })
  const configure = async (workspace?: string, payload?: Record<string, unknown>) => {
    const response = await fetch(url + '/v1/configuration', {
      method: payload ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${adminToken}`,
        ...(workspace ? { 'x-brocrew-workspace': workspace } : {}),
        ...(payload ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload ? { body: JSON.stringify({ payload, configRevision: 0 }) } : {}),
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  for (const workspace of [first, second]) {
    expect((await call(workspace, 'subscribe_group', { group: ROWING.jid })).isError).toBeFalsy()
  }
  await configure(first, { action: 'set-read', enabled: false })
  await configure(first, { action: 'set-group-write', group: ROWING.jid, enabled: false })
  const group = (canWrite: boolean, watching: string[]) =>
    expect.arrayContaining([expect.objectContaining({ jid: ROWING.jid, canWrite, watching })])
  expect(await configure(first)).toMatchObject({ read: false, groups: group(false, []) })
  expect(await configure(second)).toMatchObject({ read: true, groups: group(true, [second]) })
  expect(await configure()).toMatchObject({ read: true, groups: group(true, [second]) })

  const read = (workspace: string) => call(workspace, 'read_messages', { chat: INES })
  expect((await read(first)).content).toEqual([
    { type: 'text', text: `Error: ${REFUSALS['read-off']}` },
  ])
  expect((await read(second)).isError).toBeFalsy()
  const send = (workspace: string) =>
    call(workspace, 'send_to_group', { group: ROWING.jid, text: 'Fictional message' })
  expect((await send(first)).content).toEqual([
    { type: 'text', text: `Error: ${REFUSALS['cannot-write']}` },
  ])
  expect((await send(second)).isError).toBeFalsy()

  await configure(second, { action: 'set-read', enabled: true })
  await configure(undefined, { action: 'set-group-write', group: ROWING.jid, enabled: false })
  expect(await configure()).toMatchObject({ groups: group(false, [second]) })
  expect(await configure(second)).toMatchObject({ groups: group(true, [second]) })
  const reopened = createSettingsStore(config.home)
  expect(reopened.get(first)).toMatchObject({ read: false, writable: [] })
  expect(reopened.get(second)).toMatchObject({ read: true, writable: [ROWING.jid] })
  expect(reopened.subscriptions()).toEqual([expect.objectContaining({ workspace: second })])
})
