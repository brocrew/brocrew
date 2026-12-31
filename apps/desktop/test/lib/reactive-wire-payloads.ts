import { reactive, ref } from 'vue'

/**
 * Shapes a renderer produces. CARRIED pairs each with a plain twin, so the test measures the
 * payload rather than the thrower.
 */
export const REFUSED = [
  ['a reactive object', () => reactive({ provider: 'codex', profileId: 'work' })],
  ['a `ref` holding an object, read through `.value`', () => ref({ provider: 'codex' }).value],
  ['a `ref` holding an array, read through `.value`', () => ref(['worker']).value],
  ['a member of a `reactive(new Map())`', () => reactive(new Map([['k', { a: 1 }]])).get('k')],
  ['a proxy nested one level down', () => ({ target: reactive({ of: 'cwd' }) })],
  ['a proxy inside an array', () => ({ attachments: [reactive({ path: '/a' })] })],
  ['a function', () => ({ onDone: (): void => {} })],
] as const

/**
 * Plain twins of REFUSED, in the same order. Without them, a wire that refused everything would
 * pass.
 */
export const CARRIED = [
  ['a plain object', () => ({ provider: 'codex', profileId: 'work' })],
  ['a copy of what a `ref` holds', () => ({ ...ref({ provider: 'codex' }).value })],
  ['a copy of an array a `ref` holds', () => [...ref(['worker']).value]],
  ['a copy of a map member', () => ({ ...reactive(new Map([['k', { a: 1 }]])).get('k') })],
  ['a plain value one level down', () => ({ target: { of: 'cwd' } })],
  ['plain members of an array', () => ({ attachments: [{ path: '/a' }] })],
  ['no function at all', () => ({ onDone: 'done' })],
] as const
