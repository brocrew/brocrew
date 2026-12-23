import { afterEach, beforeEach, expect, it } from 'vitest'
import { systemFollowsTheme } from '../../src/main/themes/system-scheme'
import { childTheme, createHostFixture, putTheme, type HostFixture } from './host-fixtures'

let fixture: HostFixture
beforeEach(async () => {
  fixture = await createHostFixture()
})
afterEach(async () => {
  await fixture.cleanup()
})

it('answers light or dark with the theme that is on, and again when it changes', async () => {
  await putTheme(fixture.library, 'night', {
    ...childTheme('night'),
    content: { ink: '#f2f7fb', paper: '#11233b', accent: '#2cc4f0', scheme: 'dark' },
  })
  const store = fixture.store()
  await store.start()
  expect(await store.set('night')).toMatchObject({ outcome: 'ok' })
  const native = { themeSource: 'system' as 'system' | 'light' | 'dark' }
  const stop = systemFollowsTheme(native, store)
  expect(native.themeSource).toBe('dark')
  expect(await store.set('classic')).toMatchObject({ outcome: 'ok' })
  expect(native.themeSource).toBe('light')
  expect(await store.set('night')).toMatchObject({ outcome: 'ok' })
  expect(native.themeSource).toBe('dark')
  stop()
})
