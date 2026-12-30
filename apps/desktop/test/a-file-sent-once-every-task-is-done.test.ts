import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { SendReceipt } from '../src/shared/tool-outcome'
import { textOfTheKeptFile } from './lib/kept-file-named'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { anOutboundWorld } from './helpers/an-outbound-world'

let world: AServiceWorld
beforeEach(() => {
  world = aServiceWorld()
})
afterEach(async () => world.cleanUp())

function send(host: RuntimeHost, sender: string, name: ToolName, args: Record<string, unknown>) {
  const tool = agentToolsFor(host, sender).tools.find((one) => one.name === name)
  if (tool === undefined) throw new Error(`Missing tool ${name}`)
  return tool.call(args)
}

it('keeps a file and the full text on the last task once every task is done', async () => {
  const { host, target } = await anOutboundWorld(world)
  const task = await world.gives(host, target, 'outbound-sender')
  if (!task.ok) throw new Error(task.refusal.reason)
  const sender = task.owner
  await send(host, sender, 'reply_to_parent', {
    piece: task.label,
    outcome: 'done',
    summary: 'Booked.',
  })
  expect(world.store.openPiecesOf(sender)).toHaveLength(0)
  const attachment = join(world.folder, 'later.md')
  writeFileSync(attachment, '# Later\nA fictional file.\n')
  const text = 'One more thing about the room. '.repeat(85)
  const sent = await send(host, sender, 'message_agent', {
    agent: target,
    text,
    resources: [attachment],
  })
  const receipt = sent.structured?.receipt as SendReceipt
  expect(receipt.recorded).toMatchObject({ kind: 'message', taskLabel: null })
  const read = agentToolsFor(host, target).tools.find((one) => one.name === 'read_document')
  if (read === undefined) throw new Error('The document tool is missing.')
  const bodies: string[] = []
  for (const item of receipt.attachments) {
    if (!('resource' in item)) throw new Error('The file is named by a path on this computer.')
    bodies.push(textOfTheKeptFile((await read.call({ resource: item.resource })).text))
  }
  expect(bodies[0]).toContain('A fictional file.')
  expect(bodies[1]).toContain(text.trimEnd())
  const kept = world.store.resourcesOf(task.piece).map((file) => file.name)
  expect(kept).toEqual(expect.arrayContaining(['later.md', 'text.txt']))
})
