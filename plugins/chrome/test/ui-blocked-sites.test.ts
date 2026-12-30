import { expect, it } from 'vitest'
import { screen, settle } from './ui-screen.js'

it('lists blocked sites, sends what was typed, and shows a refusal beside the field', async () => {
  const view = screen()
  const snapshot = { configRevision: 1, profiles: [], tabs: [], blockedSites: ['blocked.example'] }
  view.reply(snapshot)
  await settle()
  const list = view.nodes.get('#blocked')!,
    field = view.nodes.get('#site')!,
    error = view.nodes.get('#site-error')!
  const submit = async (typed: string) => {
    field.value = typed
    view.nodes.get('#block')!.listeners.get('submit')!({ preventDefault() {} })
    await settle()
    return view.packets.at(-1)!
  }
  expect(list.children.map((row) => row.children[0]!.textContent)).toEqual(['blocked.example'])
  const refused = await submit('my mail')
  expect(refused.payload).toEqual({ action: 'block-site', site: 'my mail' })
  view.reply('Enter a site, such as example.com.', undefined, refused, false)
  await settle()
  expect(error.textContent).toBe('Enter a site, such as example.com.')
  expect(field.value).toBe('my mail')
  field.listeners.get('input')!({})
  expect(error.textContent).toBe('')
  view.reply({ proposed: true }, undefined, await submit('another.example'))
  await settle()
  expect(field.value).toBe('')
  list.children[0]!.children[1]!.listeners.get('click')!({})
  await settle()
  expect(view.packets.at(-1)!.payload).toEqual({ action: 'unblock-site', site: 'blocked.example' })
})

it('names the profiles where the list does not hold, and only while there is a list', async () => {
  const profile = (name: string, over = {}) => ({
    name,
    enabled: true,
    allowExtensions: true,
    ...over,
  })
  const profiles = [
    profile('fern'),
    profile('garden', { displayName: 'Garden shop', allowExtensions: false }),
    profile('holly', { helperOff: true }),
    profile('throwaway', { allowExtensions: false, temporary: true }),
  ]
  const said = async (blockedSites: string[]) => {
    const view = screen()
    view.reply({ configRevision: 1, profiles, tabs: [], blockedSites })
    await settle()
    return view.nodes.get('#not-blocked')!.textContent
  }
  expect(await said(['blocked.example'])).toBe(
    'Not blocked in Garden shop, holly: Extensions or the helper is off.',
  )
  expect(await said([])).toBe('')
})
