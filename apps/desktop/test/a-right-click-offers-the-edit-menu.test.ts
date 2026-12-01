import { describe, expect, it } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import * as appMenu from '../src/main/app-menu'

/**
 * A right-click in the window opens the system's own edit menu: Cut, Copy, Paste and Select all,
 * each live only when the page says it can do it. Nothing of the app's own is in it.
 */

type Listener = (event: unknown, params: { editFlags: Record<string, boolean> }) => void

function fakeContents(): {
  on: (name: string, listener: Listener) => void
  fire: Listener
  names: string[]
} {
  const listeners = new Map<string, Listener>()
  const names: string[] = []
  return {
    names,
    on: (name, listener) => {
      listeners.set(name, listener)
      names.push(name)
    },
    fire: (event, params) => listeners.get('context-menu')?.(event, params),
  }
}

const flags = (over: Record<string, boolean> = {}): Record<string, boolean> => ({
  canUndo: false,
  canRedo: false,
  canCut: false,
  canCopy: false,
  canPaste: false,
  canDelete: false,
  canSelectAll: true,
  canEditRichly: false,
  ...over,
})

function opened(params: Record<string, boolean>): MenuItemConstructorOptions[] {
  const install = (appMenu as Record<string, unknown>)['installRightClickMenu'] as
    | ((contents: unknown, popup: (template: MenuItemConstructorOptions[]) => void) => void)
    | undefined
  expect(install, 'the window offers no menu on a right-click').toBeTypeOf('function')
  const contents = fakeContents()
  const shown: MenuItemConstructorOptions[][] = []
  install!(contents, (template) => shown.push(template))
  expect(contents.names).toEqual(['context-menu'])
  contents.fire({}, { editFlags: params })
  expect(shown).toHaveLength(1)
  return shown[0]!
}

const live = (menu: MenuItemConstructorOptions[]): string[] =>
  menu.filter((item) => item.role !== undefined && item.enabled !== false).map((item) => item.role!)

describe('a right-click in the window', () => {
  it('in the message box offers Cut, Copy, Paste and Select all', () => {
    const menu = opened(flags({ canCut: true, canCopy: true, canPaste: true }))
    expect(menu.map((item) => item.role).filter(Boolean)).toEqual([
      'cut',
      'copy',
      'paste',
      'selectAll',
    ])
    expect(live(menu)).toEqual(['cut', 'copy', 'paste', 'selectAll'])
  })

  it('on selected words in the conversation lets you copy them', () => {
    expect(live(opened(flags({ canCopy: true })))).toEqual(['copy', 'selectAll'])
  })

  it('with nothing selected offers only what can be done', () => {
    expect(live(opened(flags()))).toEqual(['selectAll'])
  })
})
