export const APP_NAVIGATE_CHANNEL = 'app:navigate'
/** Something in the window's own document was pressed. */
export const PRESSED_CHANNEL = 'app:pressed'
export type NavigationDirection = 'back' | 'forward'

export function isNavigationDirection(value: unknown): value is NavigationDirection {
  return value === 'back' || value === 'forward'
}
