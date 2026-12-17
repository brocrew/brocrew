import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import { CAPABILITY_FIXTURE } from '../../test/provider-capability-fixture'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'

/**
 * 🎨 **The program warning on New conversation** — a Claude Code older than the versions BroCrew
 * was tested with, and how to update it. Fake data only.
 */
scene('mac-program-warning', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  window.api.runtime.checkProviderAuth = async () => ({ state: 'usable' }) as never
  const mounted = stage.mount(NewConversation, {
    busy: false,
    error: null,
    draft: '',
    defaultProvider: 'claude',
    defaultApprovalMode: 'ask',
    capabilities: CAPABILITY_FIXTURE,
    choices: NO_LAUNCH_CHOICES,
    handing: createAttachmentBook().handing(NEW_CONVERSATION),
    programs: {
      claude: {
        standing: 'older-than-tested',
        from: 'native-installer',
        path: '/Users/someone/.local/bin/claude',
        version: '2.1.240',
        tested: { oldest: '2.1.257', newest: '2.1.290' },
        said: 'Claude Code 2.1.240, installed with Anthropic’s installer, at /Users/someone/.local/bin/claude. It is older than the versions BroCrew was tested with (2.1.257 to 2.1.290), so something may not work; updating it is the fix.',
        help: { label: 'How to update Claude Code', url: 'https://example.invalid/setup' },
        others: [],
        updatedFrom: null,
        update: { command: 'claude update' },
      },
    },
  })
  await new Promise((done) => setTimeout(done, 80))
  await crop(
    'mac-program-warning',
    boxOf(mounted.host.querySelector('[data-cy="launch-program"]')!),
  )
})
