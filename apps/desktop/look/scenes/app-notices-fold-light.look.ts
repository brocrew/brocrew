import { scene } from '../capture'
import { appNoticesConversation } from '../fixtures/app-notices'
import { wearTheme } from '../fixtures/themes'

/** 🎨 **The app's own notices in a conversation, as it first draws**, in the BroCrew theme. */
scene('app-notices-fold-light', (stage) => {
  wearTheme('brocrew')
  appNoticesConversation(stage)
})
