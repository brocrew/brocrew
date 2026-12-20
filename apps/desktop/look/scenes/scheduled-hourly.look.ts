import { defineComponent, h, provide } from 'vue'
import { scene } from '../capture'
import ScheduledPage from '../../src/renderer/src/components/ScheduledPage.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import type {
  ScheduledWorkClient,
  ScheduledWorkRow,
} from '../../src/shared/scheduled-work-contract'

scene('scheduled-hourly', (stage) => {
  const now = Date.now()
  const from = { conversation: 'planner', title: 'Ada', named: 'W2.1 · Planning' }
  const subjects: (Pick<ScheduledWorkRow, 'id' | 'kind' | 'to' | 'title'> &
    Partial<Pick<ScheduledWorkRow, 'dailyAt' | 'everyHours' | 'nextDueAt'>>)[] = [
    { id: 'person', kind: 'reminder', to: { kind: 'person' }, title: 'Check the figures' },
    {
      id: 'agent',
      kind: 'work',
      to: {
        kind: 'conversation',
        conversation: 'receiver',
        title: 'Bo',
        named: 'W3.1 · Queue checks',
      },
      title: 'Check the queue',
    },
    {
      id: 'daily',
      kind: 'reminder',
      to: { kind: 'person' },
      title: 'Read the morning notes',
      dailyAt: '09:00',
      everyHours: null,
      nextDueAt: new Date(2026, 10, 21, 9).getTime(),
    },
  ]
  const rows = subjects.map((item): ScheduledWorkRow => ({
    from,
    text: item.title,
    nextDueAt: now + 7_200_000,
    dailyAt: null,
    everyHours: 2,
    reminderOccurrences: [],
    held: null,
    lastDelivery: null,
    ...item,
  }))
  const scheduledWork: ScheduledWorkClient = {
    readScheduledWork: async () => rows,
    cancelScheduledWork: async () => true,
    dismissScheduledReminder: async () => true,
    claimScheduledReminderToast: async () => false,
    onScheduledWorkChanged: () => () => {},
  }
  const client = Object.create(desktopProviderApi, { scheduledWork: { value: scheduledWork } })
  stage.mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () => h(ScheduledPage)
      },
    }),
    {},
  )
})
