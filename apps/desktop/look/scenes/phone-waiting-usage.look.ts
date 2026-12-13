import { scene } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'
import {
  phoneWaitingWithApprovals,
  assertPhoneWaitingApprovals,
} from '../../test/dom/phone-waiting-with-approvals'

scene('phone-waiting-usage', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  const mounted = await phoneWaitingWithApprovals(stage.width, stage.height)
  assertPhoneWaitingApprovals(mounted, stage.width, stage.height)
})
