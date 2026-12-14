import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { scene } from '../capture'
import { prepareGeneralSettings } from '../fixtures/general-settings'

/** The General preferences in Settings, with their default values; a workspace named Atlas. */
scene('settings-general', async (stage) => {
  prepareGeneralSettings()
  stage.mount(SettingsScreen, {
    tab: 'general',
    capabilities: null,
    warnings: null,
    clock: Date.now(),
  })
})
