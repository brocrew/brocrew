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

it.each([
  { base: 'defined', own: { ink: '#f2f7fb', paper: '#11233b' }, scheme: 'dark' },
  { base: 'defined', own: { ink: '#2a2118', paper: '#fff8ec' }, scheme: 'light' },
  { base: 'defined', own: { ink: '#f2f7fb', paper: 'rgb(255 255 255 / 8%)' }, scheme: 'dark' },
  { base: 'defined', own: { ink: '#2a2118', paper: '#fff8ec', scheme: 'dark' }, scheme: 'dark' },
  { base: 'night', own: { ink: '#2a2118', paper: '#fff8ec' }, scheme: 'light' },
  { base: 'night', own: {}, scheme: 'dark' },
])('goes by what a theme says itself, else by its text: $own on $base', async (theme) => {
  await putTheme(fixture.builtIns, 'night', {
    ...childTheme('night'),
    content: { ink: '#f2f7fb', paper: '#11233b', accent: '#2cc4f0', scheme: 'dark' },
  })
  await putTheme(fixture.library, 'own', {
    ...childTheme('own'),
    extends: theme.base,
    content: { accent: '#2cc4f0', ...theme.own },
  })
  const store = fixture.store({ builtInIds: ['defined', 'night'] })
  await store.start()
  expect(await store.set('own')).toMatchObject({ outcome: 'ok' })
  expect(store.scheme()).toBe(theme.scheme)
})
