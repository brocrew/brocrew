import type { NativeTheme } from 'electron'
import type { ThemeStore } from './store'

/**
 * A plugin's page asks the system whether to draw light or dark. This answers with the active
 * theme's own choice, so every plugin's page matches the app without knowing its themes. Electron
 * has one answer for the whole app: native menus and message boxes follow it too.
 */
export function systemFollowsTheme(
  native: Pick<NativeTheme, 'themeSource'>,
  themes: Pick<ThemeStore, 'scheme' | 'onChanged'>,
): () => void {
  const follow = (): void => {
    native.themeSource = themes.scheme()
  }
  follow()
  return themes.onChanged(follow)
}
