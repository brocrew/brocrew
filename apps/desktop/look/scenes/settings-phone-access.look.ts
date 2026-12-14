import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { useAttentionSignals } from '../../src/renderer/src/composables/useAttentionSignals'
import QRCode from 'qrcode'
import type { PhoneAccessState } from '../../src/shared/phone-access-setting'
import { scene } from '../capture'
import { dockLabelBridge } from '../fixtures/dock-label'

/** Phone access turned on in Settings, General: made-up QR code and link; Copy link beside Stop. */
scene('settings-phone-access', async (stage) => {
  useAttentionSignals().value = true
  localStorage.removeItem('brobot2.debugMode')
  dockLabelBridge('Atlas workspace')
  window.api = {
    ...window.api,
    logging: {
      getLogging: async () => ({
        debug: false,
        path: '/fictional/Atlas/logs/brocrew.log',
        servicePath: null,
      }),
      setLoggingDebug: async (debug) => ({
        debug,
        path: '/fictional/Atlas/logs/brocrew.log',
        servicePath: null,
      }),
    },
  }
  const link = 'http://192.0.2.1:1/#fictional-not-a-real-code'
  const on: PhoneAccessState = { on: true, qr: await QRCode.toDataURL(link), link }
  window.api = {
    ...window.api,
    phoneAccess: {
      read: async () => on,
      start: async () => on,
      stop: async () => ({ on: false }),
      onChanged: () => () => {},
      onShow: () => () => {},
    },
  }
  stage.mount(SettingsScreen, {
    tab: 'general',
    capabilities: null,
    warnings: null,
    clock: Date.now(),
  })
})
