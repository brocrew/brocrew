import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import QRCode from 'qrcode'
import type { PhoneAccessState } from '../../src/shared/phone-access-setting'
import { scene } from '../capture'
import { prepareGeneralSettings } from '../fixtures/general-settings'

/** Phone access turned on in Settings, General: made-up QR code and link; Copy link beside Stop. */
scene('settings-phone-access', async (stage) => {
  prepareGeneralSettings()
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
