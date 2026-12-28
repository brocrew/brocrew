import type { ReconciliationReceipt } from '../src/shared/reconciliation-contracts'
import { describe, expect, it, vi } from 'vitest'
import {
  WorkReconciler,
  unresolved,
  type ReconciliationPiece,
  type ReminderProgress,
} from '../src/main/runtime/work-reconciliation'
import { reconciliationReceipt } from '../src/shared/work-reconciliation'
import { deferred } from './helpers/quit-open-list-cases'

function fixture() {
  let clock = 100
  let id = 0
  let writable = true
  const piece: ReconciliationPiece = {
    piece: 'piece-fictional',
    label: 'W1.1',
    holder: 'holder',
    giver: 'giver',
    disposition: 'unresolved',
    issue: { kind: 'wait-target-ended', since: 10 },
  }
  let pieces = [piece]
  const receipts: ReconciliationReceipt[] = []
  const deliveries: ReconciliationReceipt[] = []
  const progress = new Map<string, ReminderProgress>()
  const accepted = new Map<string, boolean>()
  let gate: Promise<void> | null = null
  const reads = {
    holders: () => [...new Set(pieces.map((one) => one.holder))],
    pieces: (holders?: ReadonlySet<string>) =>
      pieces.filter((one) => holders === undefined || holders.has(one.holder)),
    receipts: (key: string) => receipts.filter((one) => one.piece === key),
    keep: (_owner: string, row: Omit<ReconciliationReceipt, 'at'>) => {
      if (!writable) return false
      receipts.push({ ...row, at: clock++ })
      return true
    },
    progress: (row: ReconciliationReceipt) => progress.get(row.messageId!) ?? 'pending',
    deliver: async (_piece: ReconciliationPiece, row: ReconciliationReceipt) => {
      deliveries.push(row)
      if (row.target === 'holder' && gate !== null) await gate
      return accepted.get(row.target!) ?? true
    },
    id: () => `fictional-${++id}`,
    now: () => clock++,
  }
  return {
    reads,
    receipts,
    deliveries,
    progress,
    accepted,
    machine: () => new WorkReconciler(reads),
    piece: (edit: Partial<ReconciliationPiece>) => {
      pieces = [{ ...pieces[0]!, ...edit }]
    },
    pieces: (value: ReconciliationPiece[]) => {
      pieces = value
    },
    time: (value: number) => {
      clock = value
    },
    writable: (value: boolean) => {
      writable = value
    },
    gate: (value: Promise<void>) => {
      gate = value
    },
  }
}
async function flush(machine: WorkReconciler) {
  await machine.run()
  for (let at = 0; at < 4; at++) await new Promise((resolve) => setImmediate(resolve))
}

function aCircleAcrossGroups() {
  const f = fixture()
  const held = deferred()
  f.gate(held.promise)
  const holders = Array.from({ length: 101 }, (_, at) => `holder-${at}`)
  const rows: ReconciliationPiece[] = holders.map((holder, at) => ({
    piece: `piece-${at}`,
    label: `W1.${at + 1}`,
    holder,
    giver: 'giver',
    disposition: 'waiting',
    issue: null,
    ...(at === 0 || at === 100
      ? {
          links: {
            driving: false,
            waitsOnPiece: at === 0 ? 'piece-100' : 'piece-0',
            line: { key: `wait-${at}`, at: 1 },
            childKeyStem: `child-${at}:`,
          },
        }
      : {}),
  }))
  f.pieces(rows)
  return { f, held, holders, rows }
}

describe('ordinary reconciliation with worker preparation', () => {
  it.each(['unavailable', 'moved'] as const)(
    'defers an %s preparation without reading or settling on main, then tells once',
    async (why) => {
      const f = fixture()
      let ready = false
      let mainReads = 0
      const machine = new WorkReconciler({
        ...f.reads,
        preparePieces: async (holders) =>
          ready ? () => f.reads.pieces(holders) : why === 'moved' ? () => undefined : undefined,
        pieces: (holders) => {
          mainReads++
          return f.reads.pieces(holders)
        },
      })
      try {
        await machine.run(new Set(['holder']))
        expect(mainReads).toBe(0)
        expect(f.receipts).toEqual([])
        expect(f.deliveries).toEqual([])
        ready = true
        await flush(machine)
        expect(f.deliveries.map((one) => one.target)).toEqual(['holder'])
        await flush(machine)
        expect(f.deliveries.map((one) => one.target)).toEqual(['holder'])
        expect(mainReads).toBe(0)
      } finally {
        machine.close()
      }
    },
  )

  it('defers an incomplete full sweep without forgetting a standing circle', async () => {
    const { f, held } = aCircleAcrossGroups()
    let incomplete = false
    let mainReads = 0
    const machine = new WorkReconciler({
      ...f.reads,
      preparePieces: async (group) => () =>
        incomplete && group.has('holder-100') ? undefined : f.reads.pieces(group),
      pieces: () => {
        mainReads++
        return []
      },
    })
    try {
      await machine.run()
      await machine.run()
      for (let at = 0; at < 4; at++) await new Promise((resolve) => setImmediate(resolve))
      expect(machine.howItStands('piece-0', 'wait-0')).toBe('standing')
      const before = [...f.receipts]
      incomplete = true
      await machine.run()
      expect(mainReads).toBe(0)
      expect(machine.howItStands('piece-0', 'wait-0')).toBe('standing')
      expect(f.receipts).toEqual(before)
    } finally {
      machine.close()
      held.resolve()
    }
  })

  it.each(['key', 'link', 'unknown'] as const)(
    'applies a readable %s change without judging an unread group',
    async (change) => {
      const { f, held, rows } = aCircleAcrossGroups()
      let incomplete = false
      const read: string[] = []
      const moved = vi.fn()
      const machine = new WorkReconciler({
        ...f.reads,
        verdictsMoved: moved,
        preparePieces: async (group) => () => {
          if (incomplete && group.has('holder-100')) return undefined
          read.push(...group)
          return f.reads.pieces(group)
        },
        pieces: () => {
          throw new Error('a missing preparation must not read on main')
        },
      })
      try {
        await flush(machine)
        await flush(machine)
        expect(machine.howItStands('piece-0', 'wait-0')).toBe('standing')
        expect(machine.howItStands('piece-100', 'wait-100')).toBe('standing')
        const before = [...f.receipts]
        moved.mockClear()
        rows[0] = {
          ...rows[0]!,
          ...(change === 'unknown' ? { disposition: 'unknown' } : {}),
          links:
            change === 'link'
              ? { ...rows[0]!.links!, waitsOnPiece: 'unrelated-piece' }
              : {
                  driving: false,
                  line: { key: 'unrelated-wait', at: 200 },
                  childKeyStem: 'new-child:',
                },
        }
        f.pieces(rows)
        incomplete = true
        read.length = 0
        await flush(machine)
        expect(read).toContain('holder-0')
        expect(read).not.toContain('holder-100')
        const verdict = change === 'unknown' ? 'standing' : 'broken'
        expect(machine.howItStands('piece-0', 'wait-0')).toBe(verdict)
        expect(machine.howItStands('piece-100', 'wait-100')).toBe(verdict)
        expect(moved).toHaveBeenCalledTimes(change === 'unknown' ? 0 : 1)
        expect(f.receipts).toEqual(before)
      } finally {
        machine.close()
        held.resolve()
      }
    },
  )

  it.each([
    ['a busy reply', 'busy', ['worker', 'worker partly']],
    ['two moved replies', 'moved', ['worker', 'worker partly']],
  ] as const)('defers after %s without using main', async (_, why, asked) => {
    const f = fixture()
    const calls: string[] = []
    f.piece({ disposition: 'waiting', issue: null, waitsFor: ['dependency'] })
    const machine = new WorkReconciler({
      ...f.reads,
      providerFailures: () => calls.push('provider'),
      preparePieces: async (_holders, partly) => {
        calls.push(partly === true ? 'worker partly' : 'worker')
        return why === 'moved' ? () => undefined : undefined
      },
      pieces: (holders) => {
        calls.push([...holders].join(','))
        return f.reads.pieces(holders)
      },
    })

    await machine.run(new Set(['holder']))
    await machine.run(new Set(['dependency']))
    // Unread work supplies neither a disposition nor dependency watches.
    expect(calls).toEqual([...asked, ...asked])
  })

  it('asks once more after a moved reply, and takes what the second reply answers', async () => {
    const f = fixture()
    const calls: string[] = []
    f.piece({ disposition: 'waiting', issue: null, waitsFor: ['dependency'] })
    const machine = new WorkReconciler({
      ...f.reads,
      providerFailures: () => calls.push('host provider'),
      preparePieces: async (holders, partly) => {
        calls.push(partly === true ? 'worker partly' : 'worker')
        return () => {
          if (partly !== true) return undefined
          calls.push(`step ${[...holders].join(',')}`)
          return f.reads.pieces(holders)
        }
      },
      pieces: () => {
        calls.push('host pieces')
        return []
      },
    })

    await machine.run(new Set(['holder']))
    await machine.run(new Set(['dependency']))
    expect(calls).toEqual([
      'worker',
      'worker partly',
      'step holder',
      'worker',
      'worker partly',
      'step dependency,holder',
    ])
  })

  it('in a full sweep, a group whose two replies both moved holds up no later group', async () => {
    const f = fixture()
    const holders = Array.from({ length: 250 }, (_, at) => `holder-${at}`)
    f.pieces(
      holders.map((holder, at) => ({
        piece: `piece-${at}`,
        label: `W1.${at}`,
        holder,
        giver: 'giver',
        disposition: 'waiting',
        issue: null,
        waitsFor: ['dependency'],
      })),
    )
    const asked: string[] = []
    const answered: string[] = []
    const machine = new WorkReconciler({
      ...f.reads,
      preparePieces: async (group, partly) => {
        const first = [...group][0]!
        asked.push(`${first}${partly === true ? ' partly' : ''}`)
        // The first group's replies are both overtaken; it waits for the next pass.
        if (first === 'holder-0') return () => undefined
        return () => {
          answered.push(...group)
          return f.reads.pieces(group)
        }
      },
      pieces: (group) => {
        answered.push(...group)
        return f.reads.pieces(group)
      },
    })

    await machine.run()
    expect(asked).toEqual(['holder-0', 'holder-0 partly', 'holder-100', 'holder-200'])
    expect(answered).toEqual(holders.slice(100))
    // Read groups rebuild their watches, while the deferred group stays unread.
    answered.length = 0
    await machine.run(new Set(['dependency']))
    expect(new Set(answered)).toEqual(new Set(['dependency', ...holders.slice(100)]))
  })

  it('a usable prepared step settles the failures and answers the pieces itself', async () => {
    const f = fixture()
    const calls: string[] = []
    const machine = new WorkReconciler({
      ...f.reads,
      providerFailures: () => calls.push('host provider'),
      preparePieces: async (holders) => {
        calls.push('worker')
        return () => {
          calls.push(`step ${[...holders].join(',')}`)
          return f.reads.pieces(holders)
        }
      },
      pieces: () => {
        calls.push('host pieces')
        return []
      },
    })

    await flush(machine)
    // The delivery reruns the group the same way; the host never settles it itself.
    expect(calls.slice(0, 2)).toEqual(['worker', 'step holder'])
    expect(calls.filter((one) => one.startsWith('host'))).toEqual([])
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder'])
  })

  it('reads the holders off the writer, and here when that reply is unusable', async () => {
    for (const why of ['usable', 'moved', 'busy'] as const) {
      const f = fixture()
      const asked: string[] = []
      const machine = new WorkReconciler({
        ...f.reads,
        prepareHolders: async () =>
          why === 'busy' ? undefined : () => (why === 'moved' ? undefined : ['holder']),
        holders: () => {
          asked.push('host holders')
          return f.reads.holders()
        },
      })
      await flush(machine)
      expect(asked).toEqual(why === 'usable' ? [] : ['host holders'])
      expect(f.deliveries.map((one) => one.target)).toEqual(['holder'])
    }
  })

  it('reads no holders after a close during the holders read', async () => {
    const f = fixture()
    const held = deferred()
    const machine = new WorkReconciler({
      ...f.reads,
      prepareHolders: async () => {
        await held.promise
        return () => ['holder']
      },
      holders: () => {
        throw new Error('late fallback')
      },
    })
    const pass = machine.run()
    machine.close()
    held.resolve()
    await pass
    expect(f.receipts).toEqual([])
  })

  it('does not compose a prepared read or fall back after close', async () => {
    const f = fixture()
    const held = deferred()
    let composed = false
    const machine = new WorkReconciler({
      ...f.reads,
      preparePieces: async () => {
        await held.promise
        return () => {
          composed = true
          return f.reads.pieces()
        }
      },
      pieces: () => {
        throw new Error('late fallback')
      },
    })

    const pass = machine.run(new Set(['holder']))
    machine.close()
    held.resolve()
    await pass
    expect(composed).toBe(false)
    expect(f.receipts).toEqual([])
  })
})

describe('the incident ladder follows observed outcomes', () => {
  it('ends with the holder when it records a valid disposition', async () => {
    const f = fixture()
    const machine = f.machine()
    await flush(machine)
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder'])
    expect(f.receipts.map((one) => one.outcome)).toEqual(['planned', 'delivered'])
    f.piece({ disposition: 'waiting', issue: null })
    await flush(machine)
    expect(f.receipts.at(-1)?.step).toBe('resolved')
    expect(f.deliveries).toHaveLength(1)
  })

  it('ends with the giver when it settles what the reminded holder left unresolved', async () => {
    const f = fixture()
    const machine = f.machine()
    await flush(machine)
    f.progress.set(f.deliveries[0]!.messageId!, 'turn-ended')
    await flush(machine)
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder', 'giver'])
    f.piece({ disposition: 'ended', issue: null })
    await flush(machine)
    expect(f.receipts.at(-1)?.step).toBe('giver')
    expect(f.receipts.some((one) => one.step === 'person')).toBe(false)
  })

  it('lists the person only after neither holder nor giver can act, once', async () => {
    const f = fixture()
    f.accepted.set('holder', false)
    f.accepted.set('giver', false)
    const machine = f.machine()
    await flush(machine)
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder', 'giver'])
    expect(f.receipts.at(-1)).toMatchObject({ step: 'person', outcome: 'listed' })
    f.progress.set(f.deliveries.at(-1)!.messageId!, 'turn-ended')
    await flush(machine)
    await flush(f.machine())
    expect(f.deliveries).toHaveLength(2)
    for (const receipt of f.receipts)
      expect(reconciliationReceipt(JSON.parse(JSON.stringify(receipt)), receipt.at)).toEqual(
        receipt,
      )
    expect(f.receipts.filter((one) => one.step === 'person')).toHaveLength(1)
  })

  it('waits for a reminded turn still running at later ticks, regardless of elapsed time', async () => {
    const f = fixture()
    const machine = f.machine()
    await flush(machine)
    f.progress.set(f.deliveries[0]!.messageId!, 'running')
    f.piece({ disposition: 'working', issue: null })
    f.time(10_000_000)
    await flush(machine)
    await flush(f.machine())
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder'])
    expect(f.receipts).toHaveLength(2)
  })

  it('a restart and duplicate tick do not repeat a held reminder', async () => {
    const f = fixture()
    await flush(f.machine())
    await flush(f.machine())
    await flush(f.machine())
    expect(f.deliveries).toHaveLength(1)
    expect(f.receipts).toHaveLength(2)
  })

  it('continues a held reminder after restarting with the wall clock behind its receipt', async () => {
    const f = fixture()
    let release = () => {}
    f.gate(
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    const first = f.machine()
    await flush(first)
    expect(f.receipts).toMatchObject([{ step: 'holder', outcome: 'planned' }])
    const original = f.receipts[0]!
    first.close()
    release()
    await new Promise((resolve) => setImmediate(resolve))

    f.time(original.at - 1)
    const restarted = f.machine()
    await flush(restarted)

    expect(f.receipts.at(-1)).toMatchObject({
      step: 'holder',
      outcome: 'delivered',
      messageId: original.messageId,
    })
    await flush(restarted)
    expect(f.deliveries.map((delivery) => delivery.messageId)).toEqual([
      original.messageId,
      original.messageId,
    ])
  })

  it('does not repeat a claimed step whose delivery is absent after a restart', async () => {
    const f = fixture()
    await flush(f.machine())
    f.receipts.splice(1)
    f.progress.set(f.deliveries[0]!.messageId!, 'not-delivered')
    await flush(f.machine())
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder', 'giver'])
  })

  it('a person Stop reaches the person directly, with no reminder or giver notice', async () => {
    const f = fixture()
    f.piece({ stoppedByPerson: true })
    await flush(f.machine())
    await flush(f.machine())
    expect(f.deliveries).toEqual([])
    expect(f.receipts).toMatchObject([{ step: 'person', outcome: 'listed' }])
    expect(f.receipts).toHaveLength(1)
  })

  it('a root has no giver step', async () => {
    const f = fixture()
    f.piece({ giver: null })
    f.accepted.set('holder', false)
    await flush(f.machine())
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder'])
    expect(f.receipts.at(-1)?.step).toBe('person')
  })

  it('does nothing for a valid wait, or an unread disposition', async () => {
    const f = fixture()
    f.piece({ disposition: 'waiting', issue: null })
    await flush(f.machine())
    f.piece({ disposition: 'unknown' })
    await flush(f.machine())
    expect(f.receipts).toEqual([])
    expect(f.deliveries).toEqual([])
  })

  it('does not send unless the claim was written first', async () => {
    const f = fixture()
    f.writable(false)
    const machine = f.machine()
    const deliver = f.reads.deliver
    // An unexpected send stops the double so its assertion can run even with the guard broken.
    f.reads.deliver = async (piece, receipt) => {
      machine.close()
      return deliver(piece, receipt)
    }
    await flush(machine)
    expect(f.deliveries).toEqual([])
    expect(f.receipts).toEqual([])
  })

  it('one pending provider start does not block another incident or repeat itself', async () => {
    const f = fixture()
    let release = () => {}
    f.gate(
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    f.pieces([
      f.reads.pieces()[0]!,
      { ...f.reads.pieces()[0]!, piece: 'other', holder: 'other-holder' },
    ])
    const machine = f.machine()
    await flush(machine)
    await flush(machine)
    expect(f.deliveries.map((one) => one.target)).toEqual(['holder', 'other-holder'])
    release()
    await flush(machine)
    expect(f.deliveries).toHaveLength(2)
    for (const receipt of f.receipts)
      expect(reconciliationReceipt(JSON.parse(JSON.stringify(receipt)), receipt.at)).toEqual(
        receipt,
      )
  })

  it('unresolved is evidence, never a duration', () => {
    expect(unresolved('unresolved', 'turn-ended')).toBe(true)
    expect(unresolved('unresolved', 'not-delivered')).toBe(true)
    for (const pending of ['pending', 'running'] as const)
      expect(unresolved('unresolved', pending)).toBe(false)
    for (const disposed of ['waiting', 'ended', 'unknown'] as const)
      expect(unresolved(disposed, 'turn-ended')).toBe(false)
  })

  it('closing the reconciler prevents any new action', async () => {
    const f = fixture()
    const machine = f.machine()
    machine.close()
    await flush(machine)
    expect(f.receipts).toEqual([])
  })
  it('a late delivery completion cannot reopen a resolved episode', async () => {
    const f = fixture()
    let release = () => {}
    f.gate(
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    const machine = f.machine()
    await flush(machine)
    f.piece({ disposition: 'waiting', issue: null })
    await flush(machine)
    expect(f.receipts.at(-1)?.step).toBe('resolved')
    const closedAt = f.receipts.length
    release()
    await flush(machine)
    expect(f.receipts.slice(closedAt)).toEqual([])
    expect(f.receipts.at(-1)?.step).toBe('resolved')
    expect(f.deliveries).toHaveLength(1)
  })

  it('a new recorded wait starts its own incident even if it expires between two scans', async () => {
    const f = fixture()
    const machine = f.machine()
    f.piece({ issue: { kind: 'wait-target-ended', since: 1, waitKey: 'holder:41' } })
    await flush(machine)
    const first = f.receipts[0]!.incident
    f.piece({ issue: { kind: 'wait-target-ended', since: 1, waitKey: 'holder:42' } })
    await flush(machine)
    expect(f.receipts.some((one) => one.incident === first && one.step === 'resolved')).toBe(true)
    expect(f.deliveries).toHaveLength(2)
    for (const receipt of f.receipts)
      expect(reconciliationReceipt(JSON.parse(JSON.stringify(receipt)), receipt.at)).toEqual(
        receipt,
      )
    expect(f.deliveries[1]!.incident).not.toBe(first)
  })

  it('skips ended and unknown pieces before asking for any receipt', async () => {
    const f = fixture()
    f.pieces([
      { ...f.reads.pieces()[0]!, disposition: 'ended' },
      { ...f.reads.pieces()[0]!, piece: 'unread', disposition: 'unknown' },
    ])
    let queries = 0
    const readReceipts = f.reads.receipts
    f.reads.receipts = (key) => {
      queries++
      return readReceipts(key)
    }
    await flush(f.machine())
    expect(queries).toBe(0)
    expect(f.deliveries).toEqual([])
    expect(f.receipts).toEqual([])
  })

  it('a touched giver revisits only itself and the holder whose active step waits on it', async () => {
    const f = fixture()
    const machine = f.machine()
    await flush(machine)
    f.progress.set(f.deliveries[0]!.messageId!, 'turn-ended')
    await flush(machine)
    const giver = f.deliveries.at(-1)!
    expect(giver.target).toBe('giver')
    f.progress.set(giver.messageId!, 'turn-ended')
    const scopes: (readonly string[] | null)[] = []
    const read = f.reads.pieces
    f.reads.pieces = (holders) => {
      scopes.push(holders === undefined ? null : [...holders].sort())
      return read(holders)
    }
    await machine.run(new Set(['giver']))
    expect(scopes).toEqual([['giver', 'holder']])
    expect(f.receipts.at(-1)?.step).toBe('person')
  })

  it('a delivery rerun stays scoped to the affected holders', async () => {
    const f = fixture()
    const scopes: (readonly string[] | null)[] = []
    const read = f.reads.pieces
    f.reads.pieces = (holders) => {
      scopes.push(holders === undefined ? null : [...holders].sort())
      return read(holders)
    }
    const machine = f.machine()
    await machine.run(new Set(['holder']))
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve))
    expect(scopes.length).toBeGreaterThan(1)
    expect(scopes.every((one) => one !== null && one.includes('holder'))).toBe(true)
  })

  it('a valid cross-holder wait is reconsidered when its target holder changes', async () => {
    const f = fixture()
    const machine = f.machine()
    const original = f.reads.pieces()[0]!
    f.pieces([{ ...original, holder: 'A', waitsFor: ['B'], disposition: 'waiting', issue: null }])
    await machine.run()
    expect(f.receipts).toEqual([])
    f.pieces([{ ...original, holder: 'A', waitsFor: ['B'] }])
    await machine.run(new Set(['B']))
    expect(f.receipts[0]).toMatchObject({ piece: original.piece, target: 'A', step: 'holder' })
  })
})
