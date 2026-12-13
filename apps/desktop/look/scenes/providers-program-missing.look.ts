import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { scene } from '../capture'
import { openClaudeDrawer, programBridge } from '../fixtures/providers-program'

scene('providers-program-missing', async (stage) => {
  programBridge('missing')
  stage.mount(SettingsScreen, { capabilities: null, warnings: null, clock: Date.now() })
  await openClaudeDrawer()
})
