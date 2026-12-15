import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron'

/**
 * The app's own menu, replacing Electron's default, which has View > Reload and Force Reload.
 * A reload commits a navigation, and did-navigate makes installSessionRelease end conversations.
 * A menu is kept rather than removed because on macOS the edit, quit and window shortcuts
 * are menu items.
 * DevTools has its own reload that no template can remove, so the DevTools item is offered
 * only when the caller asks (index.ts: unpackaged builds).
 */

/**
 * Build the template with no Electron value import, so tests can load it; index.ts builds
 * and sets the menu.
 * appName is the name shown in the app menu and its About, Hide and Quit items.
 * devTools: whether to offer the DevTools item (index.ts passes !app.isPackaged).
 */
export function appMenuTemplate(options: {
  appName: string
  devTools: boolean
  defaultLook?: () => void
  phoneAccess?: () => void
}): MenuItemConstructorOptions[] {
  const { appName, devTools } = options
  return [
    // On macOS the first submenu is the app menu whatever its label; it is spelled out rather
    // than role 'appMenu' so tests can see its roles.
    {
      label: appName,
      submenu: [
        { role: 'about', label: `About ${appName}` },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${appName}` },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: `Quit ${appName}` },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      // No Reload or Force Reload: a reload can end conversations.
      label: 'View',
      submenu: [
        ...(options.defaultLook ? [{ label: 'Default look', click: options.defaultLook }] : []),
        ...(options.phoneAccess ? [{ label: 'Phone access', click: options.phoneAccess }] : []),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(devTools ? [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }] : []),
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'close' }],
    },
  ]
}

/** Every role in a template, flattened, for tests. */
export function rolesIn(template: readonly MenuItemConstructorOptions[]): string[] {
  return template.flatMap((item) => [
    ...(item.role === undefined ? [] : [item.role as string]),
    ...(Array.isArray(item.submenu) ? rolesIn(item.submenu) : []),
  ])
}

/**
 * A right-click opens the system's own edit menu: Cut, Copy, Paste and Select all, each live only
 * when the page under the pointer says it can. `popup` shows the template; main passes Electron's.
 */
export function installRightClickMenu(
  contents: {
    on(
      event: 'context-menu',
      listener: (event: unknown, params: ContextMenuParams) => void,
    ): unknown
  },
  popup: (template: MenuItemConstructorOptions[]) => void,
): void {
  contents.on('context-menu', (_event, { editFlags }) =>
    popup([
      { role: 'cut', enabled: editFlags.canCut },
      { role: 'copy', enabled: editFlags.canCopy },
      { role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: editFlags.canSelectAll },
    ]),
  )
}
