import { expect, it, vi } from 'vitest'
import type { ConnectionView } from '../../src/shared/connection-views'
import { connectionKindFixtures, serverKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle, type } from './connections-card.fixture'

connectionsCardCleanUp()

const said = (element: Element | null) => element?.textContent?.trim()

/** The window reads a provider's kinds once, so this file holds the server kind as offered. */
it('Add connection offers the server kind and draws its form from its fields', async () => {
  providersBridge()
  const added = vi.fn(async (input: { name: string; host: string }): Promise<ConnectionView> => ({
    id: 'codex:fictional-server',
    provider: 'codex',
    kind: 'codex-server',
    name: input.name,
    host: input.host,
    status: { state: 'unknown', reason: 'Not checked.' },
  }))
  Object.assign(window.api.runtime, {
    connectionKinds: async () => {
      const server = serverKindFixture('codex')
      const fields = server.fields.map((field) => ({ ...field, suggestions: ['ana@old-box'] }))
      return [...connectionKindFixtures('codex'), { ...server, fields }]
    },
    addServerConnection: added,
    onProvidersChanged: () => () => {},
  })
  const m = mountConnections('codex')
  await settle()
  m.q('connection-add').click()
  await settle()
  const item = m.q('connection-add-codex-server')
  expect(said(item)).toBe('Remote server')
  item.click()
  await settle()

  const sheet = document.querySelector('[data-cy=connection-key-sheet]')!
  const labels = [...sheet.querySelectorAll('label')].map((label) => said(label))
  expect(labels).toEqual(['Name', 'Linux server'])
  const server = sheet.querySelector<HTMLInputElement>('[data-cy=connection-field-host]')!
  expect(server.placeholder).toBe('build-box or you@host')
  expect(server.type).toBe('text')
  expect([...server.list!.options].map((one) => one.value)).toEqual(['ana@old-box'])
  expect(sheet.querySelector('[data-cy=provider-key-input]')).toBeNull()
  const note = sheet.querySelector('[data-cy=connection-sheet-note]')
  expect(note?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Agents remember separately on each server. First run ssh <server> once in Terminal. · Help',
  )
  expect(said(note!.querySelector('code'))).toBe('ssh <server>')
  const help = sheet.querySelector<HTMLAnchorElement>('[data-cy=connection-sheet-help]')!
  expect(said(help)).toBe('Help')
  expect(help.getAttribute('href')).toBe('https://brocrew.app/help/remote-server')
  expect(help.target).toBe('_blank')
  const save = sheet.querySelector<HTMLButtonElement>('[data-cy=connection-key-save]')!
  expect(said(save)).toBe('Save')
  expect(save.disabled).toBe(true)
  type(server, 'build-box')
  await settle()
  expect(save.disabled).toBe(false)
  save.click()
  await settle()
  expect(added).toHaveBeenCalledWith({
    provider: 'codex',
    name: 'Remote server',
    host: 'build-box',
  })
  expect(document.querySelector('[data-cy=connection-key-sheet]')).toBeNull()
})
