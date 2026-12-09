import { createSSRApp, type Component } from 'vue'
import { inertWindowApi } from '../lib/inert-window-api'

/**
 * A server-rendered app in a window whose api holds only what a mount reads, none of which
 * answers. A node test has no window, so the window's own client would have nothing to read.
 */
export function ssrApp(root: Component, props?: Record<string, unknown> | null) {
  const host = globalThis as { window?: unknown }
  host.window ??= { api: inertWindowApi }
  return createSSRApp(root, props)
}
