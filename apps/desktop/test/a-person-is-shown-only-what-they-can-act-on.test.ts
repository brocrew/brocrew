import { describe, expect, it } from 'vitest'
import {
  aPersonCanActOn,
  ownWorkOnceForEachSignInCut,
  WORK_INCIDENT_KINDS,
  type WorkIncident,
  type WorkIncidentKind,
} from '../src/shared/work-incidents'

/**
 * *Work that needs you* lists what a person can do something about. Three things
 * it once showed that a person could do nothing about were a piece held on purpose and not marked held (a stall the
 * holder and its giver own), a piece whose second part waits on a release and is not marked (the
 * same), and a wait on something that had already ended (the holder's mark to settle).
 */
describe('what a person is shown as work that needs them', () => {
  const AN_AGENT = 'sess_giver'

  it('shows no stall an agent owns: a piece an agent gave that stopped', () => {
    expect(aPersonCanActOn({ kind: 'stopped', giver: AN_AGENT })).toBe(false)
  })

  it('shows a notice that reached nobody, whoever gave the piece', () => {
    for (const giver of [null, AN_AGENT])
      expect(aPersonCanActOn({ kind: 'notice-not-delivered', giver })).toBe(true)
  })

  it('shows no recovery that only has to wait', () => {
    for (const giver of [null, AN_AGENT])
      expect(aPersonCanActOn({ kind: 'recovery-pending', giver })).toBe(false)
  })

  it('shows no mark of waiting that is wrong, whoever gave the piece', () => {
    const marks: readonly WorkIncidentKind[] = [
      'wait-needs-classification',
      'wait-target-ended',
      'wait-target-missing',
      'wait-circular',
    ]
    for (const kind of marks)
      for (const giver of [null, AN_AGENT]) expect(aPersonCanActOn({ kind, giver })).toBe(false)
  })

  it('shows work a person gave that stopped, and what the app could not pick back up', () => {
    expect(aPersonCanActOn({ kind: 'stopped', giver: null })).toBe(true)
    for (const kind of ['recovery-declined', 'recovery-failed'] as const)
      for (const giver of [null, AN_AGENT]) expect(aPersonCanActOn({ kind, giver })).toBe(true)
  })

  it('decides every kind there is', () => {
    for (const kind of WORK_INCIDENT_KINDS)
      expect(typeof aPersonCanActOn({ kind, giver: null })).toBe('boolean')
  })

  describe('where one cut turn was on several pieces of work', () => {
    const cut = (
      piece: string,
      giver: string | null,
      because: 'sign-in' | 'usage-limit' = 'sign-in',
      holder = 'sess_holder',
    ): WorkIncident => ({
      piece,
      label: piece,
      title: null,
      holder,
      holderName: 'A worker',
      giver,
      giverName: giver,
      kind: 'recovery-declined',
      since: 1,
      recovery: { because, resumesAt: null },
    })
    const shown = (rows: readonly WorkIncident[]) =>
      ownWorkOnceForEachSignInCut(rows).map((one) => one.piece)

    it('shows a sign-in’s cut once for each conversation’s own work', () => {
      const elsewhere = cut('W2', null, 'sign-in', 'sess_other')
      expect(shown([cut('W1', null), cut('W1.1', null), elsewhere])).toEqual(['W1', 'W2'])
    })

    it('shows every piece another conversation gave, since each can be taken back', () => {
      const rows = [cut('W1', null), cut('W1.1', AN_AGENT), cut('W1.2', AN_AGENT)]
      expect(shown(rows)).toEqual(['W1', 'W1.1', 'W1.2'])
    })

    it('leaves what a usage limit cut as it is', () => {
      const rows = [cut('W1', null, 'usage-limit'), cut('W1.1', null, 'usage-limit')]
      expect(shown(rows)).toEqual(['W1', 'W1.1'])
    })
  })
})
