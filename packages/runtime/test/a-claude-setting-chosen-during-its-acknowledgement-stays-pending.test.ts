import { describe, expect, it, vi } from 'vitest'
import { has, init, startFake } from './fake-claude-query'

/**
 * A Claude setting chosen again while Claude still acknowledges the change before it: the
 * session says the value it sent is in effect, and the newer choice stays pending until a next
 * turn sends it.
 */
describe('a Claude setting chosen during its acknowledgement stays pending', () => {
  it('keeps a newer model choice pending until Claude receives it', async () => {
    const { fq, handle, events, consumer } = await startFake()
    fq.emit(init('sess_model_ack', '/tmp/x'))
    await vi.waitFor(has(events, (event) => event.type === 'session'))

    let acknowledge!: () => void
    fq.holdSettings = new Promise<void>((resolve) => {
      acknowledge = resolve
    })
    await handle.setModel('first-model')
    const first = handle.send('first question')
    try {
      await vi.waitFor(() => expect(fq.calls).toContain('setModel:first-model'))
      await handle.setModel('second-model')
      acknowledge()
      await first
      const settingAfterFirstAck = handle.settings.model

      await handle.interrupt()
      fq.holdSettings = null
      await handle.send('second question')

      expect({
        settingAfterFirstAck,
        providerModelChanges: fq.calls.filter((call) => call.startsWith('setModel:')),
      }).toEqual({
        settingAfterFirstAck: { effective: 'first-model', requested: 'second-model' },
        providerModelChanges: ['setModel:first-model', 'setModel:second-model'],
      })
    } finally {
      acknowledge()
      await first.catch(() => {})
      await handle.close()
      await consumer
    }
  })

  type StartedFake = Awaited<ReturnType<typeof startFake>>

  /**
   * A setting is changed again while Claude still acknowledges the change before it. `settled`
   * runs one ordinary turn first, so a value is in effect; `sent` queues the change whose
   * acknowledgement is held until `during` has asked for another. Answers what the session then
   * says is in effect, and every change of that kind Claude was sent, a next turn included.
   */
  async function changedDuringTheAcknowledgement(steps: {
    readonly settled?: (handle: StartedFake['handle']) => Promise<void>
    readonly sent: (handle: StartedFake['handle']) => Promise<void>
    readonly heldOn: string
    readonly during: (handle: StartedFake['handle']) => Promise<void>
    readonly setting: (handle: StartedFake['handle']) => unknown
    readonly calls: string
  }): Promise<{ settingAfterFirstAck: unknown; changes: string[] }> {
    const { fq, handle, events, consumer } = await startFake()
    fq.emit(init('sess_changed_during_ack', '/tmp/x'))
    await vi.waitFor(has(events, (event) => event.type === 'session'))
    if (steps.settled) {
      await steps.settled(handle)
      await handle.send('a settled question')
      await handle.interrupt()
    }

    let acknowledge!: () => void
    fq.holdSettings = new Promise<void>((resolve) => {
      acknowledge = resolve
    })
    await steps.sent(handle)
    const first = handle.send('first question')
    try {
      await vi.waitFor(() => expect(fq.calls).toContain(steps.heldOn))
      await steps.during(handle)
      acknowledge()
      await first
      const settingAfterFirstAck = steps.setting(handle)

      await handle.interrupt()
      fq.holdSettings = null
      await handle.send('second question')
      return {
        settingAfterFirstAck,
        changes: fq.calls.filter((call) => call.startsWith(steps.calls)),
      }
    } finally {
      acknowledge()
      await first.catch(() => {})
      await handle.close()
      await consumer
    }
  }

  it('keeps a newer effort choice pending until Claude receives it', async () => {
    expect(
      await changedDuringTheAcknowledgement({
        sent: (handle) => handle.setReasoningEffort('low'),
        heldOn: 'effort:low',
        during: (handle) => handle.setReasoningEffort('high'),
        setting: (handle) => handle.settings.reasoningEffort,
        calls: 'effort:',
      }),
    ).toEqual({
      settingAfterFirstAck: { effective: 'low', requested: 'high' },
      changes: ['effort:low', 'effort:high'],
    })
  })

  it('keeps a model chosen while Claude acknowledges the default model pending', async () => {
    expect(
      await changedDuringTheAcknowledgement({
        settled: (handle) => handle.setModel('first-model'),
        sent: (handle) => handle.setModel(undefined),
        heldOn: 'setModel:(default)',
        during: (handle) => handle.setModel('second-model'),
        setting: (handle) => handle.settings.model,
        calls: 'setModel:',
      }),
    ).toEqual({
      settingAfterFirstAck: { effective: undefined, requested: 'second-model' },
      changes: ['setModel:first-model', 'setModel:(default)', 'setModel:second-model'],
    })
  })

  it('keeps an effort chosen while Claude acknowledges the cleared effort pending', async () => {
    expect(
      await changedDuringTheAcknowledgement({
        settled: (handle) => handle.setReasoningEffort('high'),
        sent: (handle) => handle.setReasoningEffort(undefined),
        heldOn: 'effort:(null)',
        during: (handle) => handle.setReasoningEffort('low'),
        setting: (handle) => handle.settings.reasoningEffort,
        calls: 'effort:',
      }),
    ).toEqual({
      settingAfterFirstAck: { effective: undefined, requested: 'low' },
      changes: ['effort:high', 'effort:(null)', 'effort:low'],
    })
  })
})
