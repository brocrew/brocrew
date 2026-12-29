import { expect } from 'vitest'
import { membersOf, withoutProse } from './source-without-prose'

/**
 * The members of the bridges spread into the preload's `api` (`...attentionBridge(...)`), each
 * read from its own file, named as the wire's census names them.
 */
export function spreadBridgeMembers(
  preload: string,
  source: (relative: string) => string,
): Map<string, string> {
  const surface = new Map<string, string>()
  // The attention bridge has two grouped objects and two desktop notification verbs.
  expect(preload).toMatch(/^ {2}\.\.\.attentionBridge\(ipcRenderer\),/m)
  const attention = membersOf(
    withoutProse(source('src/preload/attention.ts'))
      .split('return Object.freeze({')[1]!
      .replace(/^ {4}(?=\w)/gm, '  '),
  )
  expect([...attention.keys()].sort()).toEqual([
    'attentionPreference',
    'claimDesktopReminderToast',
    'onDesktopAttention',
    'waitingCount',
  ])
  for (const [group, groupBody] of attention) {
    if (group === 'claimDesktopReminderToast' || group === 'onDesktopAttention') {
      surface.set(group, groupBody)
      continue
    }
    const verbs = membersOf(groupBody.slice(groupBody.indexOf('\n')).replace(/^ {6}(?=\w)/gm, '  '))
    expect([...verbs.keys()].sort(), group).toEqual(
      group === 'waitingCount' ? ['onWaitingCount', 'read'] : ['read', 'write'],
    )
    for (const [name, body] of verbs)
      surface.set(name === 'onWaitingCount' ? name : `${group}.${name}`, body)
  }
  // The phone access bridge, offered only where phone access exists.
  expect(preload).toMatch(/^ {2}\.\.\.phoneAccessBridge\(ipcRenderer, process\.argv\),/m)
  const phone = membersOf(
    withoutProse(source('src/preload/phone-access.ts'))
      .split('phoneAccess: Object.freeze({')[1]!
      .replace(/^ {6}(?=\w)/gm, '  '),
  )
  expect([...phone.keys()].sort()).toEqual(['onChanged', 'onShow', 'read', 'start', 'stop'])
  for (const [name, body] of phone)
    surface.set(name.startsWith('on') ? name : `phoneAccess.${name}`, body)
  return surface
}
