import { scene } from '../capture'
import { heldRows } from '../fixtures/held-rows'
import { wearTheme } from '../fixtures/themes'

/** 🎨 **Held messages with long endings**, in Crew Night. */
scene('held-rows', async (stage) => {
  wearTheme('crew-night')
  await heldRows(stage)
})
