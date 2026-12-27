import { expect } from 'vitest'
import { page } from 'vitest/browser'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { boxOf, crop, scene } from '../capture'
import { providersBridge } from '../fixtures/providers'

scene('provider-add-menu', async (stage) => {
  providersBridge()
  stage.mount(SettingsScreen, {
    capabilities: null,
    warnings: null,
    clock: Date.UTC(2026, 11, 27, 9),
  })
  const claude = '[data-cy="provider-row"][data-provider="claude"]'
  await expect.poll(() => document.querySelector(claude) !== null).toBe(true)
  document.querySelector<HTMLButtonElement>(claude)!.click()
  const add = '[data-cy="connection-add"]'
  await expect.poll(() => document.querySelector(add) !== null).toBe(true)
  document.querySelector<HTMLButtonElement>(add)!.click()
  await expect.element(page.getByRole('menu')).toBeVisible()
  await expect.element(page.getByRole('menuitem').first()).toHaveFocus()
  const button = document.querySelector('[data-cy="connection-add"]')!
  const menu = document.querySelector('[role="menu"]')!
  await crop('provider-add-menu-detail', boxOf(button, menu))
})
