import { scene } from '../capture'
import { appNoticesConversation } from '../fixtures/app-notices'
import { wearTheme } from '../fixtures/themes'

/** 🎨 **The app's own notices in a conversation, as it first draws**, in Crew Night. */
scene('app-notices-fold', (stage) => {
  wearTheme('crew-night')
  appNoticesConversation(stage)
})
