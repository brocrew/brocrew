import { scene } from '../capture'
import { heldRows } from '../fixtures/held-rows'
import { wearTheme } from '../fixtures/themes'

/** 🎨 **Held messages with long endings**, in the BroCrew theme. */
scene('held-rows-light', async (stage) => {
  wearTheme('brocrew')
  await heldRows(stage)
})
