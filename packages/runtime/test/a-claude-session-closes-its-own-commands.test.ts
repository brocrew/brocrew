import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it, vi } from 'vitest'
import { has, init, startFake } from './fake-claude-query'

describe('asking Claude to stop its commands at close', () => {
  it.each([
    {
      platform: 'win32',
      reason: 'app-quit',
      foreground: 'named',
      expected: ['stopTask:live', 'stopTask:foreground'],
    },
    {
      platform: 'win32',
      reason: 'conversation-close',
      foreground: 'named',
      expected: ['stopTask:live', 'stopTask:foreground'],
    },
    { platform: 'win32', reason: 'app-quit', foreground: 'idle', expected: ['stopTask:live'] },
    {
      platform: 'win32',
      reason: 'conversation-close',
      foreground: 'early',
      expected: ['stopTask:live'],
    },
    { platform: 'win32', reason: undefined, foreground: 'named', expected: [] },
    { platform: 'darwin', reason: 'conversation-close', foreground: 'named', expected: [] },
    { platform: 'darwin', reason: 'app-quit', foreground: 'named', expected: [] },
  ] as const)(
    'stops the named commands before $platform $reason teardown (foreground: $foreground)',
    async ({ platform, reason, foreground, expected }) => {
      const { fq, handle, events, consumer } = await startFake()
      fq.emit(init('sess_1', '/tmp/x'))
      fq.emit({
        type: 'system',
        subtype: 'background_tasks_changed',
        tasks: [
          { task_id: 'live', task_type: 'local_bash', description: 'A running command' },
          { task_id: 'done', task_type: 'local_bash', description: 'A finished command' },
          { task_id: 'agent', task_type: 'local_agent', description: 'An agent task' },
        ],
        session_id: 'sess_1',
      } as unknown as SDKMessage)
      fq.emit({
        type: 'system',
        subtype: 'task_updated',
        task_id: 'done',
        patch: { status: 'completed' },
        session_id: 'sess_1',
      } as unknown as SDKMessage)
      await vi.waitFor(
        has(events, (event) => event.type === 'background_work' && event.ended?.id === 'done'),
      )
      if (foreground !== 'idle') {
        await handle.send('go')
        fq.emit({
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            content: [
              {
                type: 'tool_use',
                id: 'toolu_foreground',
                name: 'Bash',
                input: { command: 'node wait.js' },
              },
            ],
          },
        })
        if (foreground === 'named') {
          fq.emit({
            type: 'system',
            subtype: 'task_started',
            task_id: 'foreground',
            tool_use_id: 'toolu_foreground',
            task_type: 'local_bash',
            is_backgrounded: false,
            session_id: 'sess_1',
          })
        }
        await vi.waitFor(
          has(events, (event) => event.type === 'tool_call' && event.id === 'toolu_foreground'),
        )
      }
      expect(fq.calls).toEqual([])
      const stop = fq.stopTask.bind(fq)
      const close = fq.close.bind(fq)
      const order: string[] = []
      vi.spyOn(fq, 'stopTask').mockImplementation(async (id) => {
        await stop(id)
        order.push(`stopTask:${id}`)
      })
      vi.spyOn(fq, 'close').mockImplementation(() => {
        order.push('close')
        close()
      })
      const original = Object.getOwnPropertyDescriptor(process, 'platform')!
      let closed: Promise<void>
      try {
        Object.defineProperty(process, 'platform', { ...original, value: platform })
        closed = handle.close(reason)
      } finally {
        Object.defineProperty(process, 'platform', original)
      }
      await closed
      await consumer
      expect(fq.calls).toEqual(expected)
      expect(order).toEqual([...expected, 'close'])
      expect(fq.interruptCount).toBe(foreground === 'idle' ? 0 : 1)
    },
  )
})
