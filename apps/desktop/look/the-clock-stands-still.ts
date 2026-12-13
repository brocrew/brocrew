import { vi } from 'vitest'

/**
 * 🎨 Every look scene draws at the same moment: 20 Nov 2026, 15:30 UTC. Fixtures read `Date.now()`
 * when their module loads ("3 min ago", "12:54 AM"), so without this a picture changes with the
 * minute it was taken. Only `Date` is frozen: timers and animation frames still run.
 */
vi.useFakeTimers({ toFake: ['Date'] })
vi.setSystemTime(Date.UTC(2026, 10, 20, 15, 30))
