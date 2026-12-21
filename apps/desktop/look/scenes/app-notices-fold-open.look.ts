import { expandAgentCards } from '../../test/dom/harness'
import { scene } from '../capture'
import { appNoticesConversation } from '../fixtures/app-notices'
import { wearTheme } from '../fixtures/themes'

/** 🎨 **The app's own notices in a conversation, every card opened**, in Crew Night. */
scene('app-notices-fold-open', async (stage) => {
  wearTheme('crew-night')
  await expandAgentCards(appNoticesConversation(stage))
})
