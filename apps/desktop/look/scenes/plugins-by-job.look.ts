import { expect, vi } from 'vitest'
import { crop, scene } from '../capture'
import { HARK, JOB_CARDS, LARK, speechChoices } from '../fixtures/plugin-jobs'
import { fictionalPlugins } from '../fixtures/plugins'
import { settingsWindow } from '../fixtures/settings-window'

scene('plugins-by-job', async ({ mount, width, height }) => {
  const whole = { x: 0, y: 0, width, height }
  for (const theme of ['classic', 'crew-night']) {
    const f = fictionalPlugins()
    f.set([...JOB_CARDS])
    const settings = settingsWindow('plugins', theme, f.client)
    speechChoices(
      { chosen: null, plugins: [HARK, LARK] },
      { chosen: LARK, plugins: [LARK], decided: true },
    )
    const m = mount(settings, {})
    await vi.waitFor(() => expect(m.all('plugins-job-Read aloud')).toHaveLength(1))
    for (const job of ['Speech to text', 'Read aloud']) {
      m.q(`plugins-job-${job}`).click()
      await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
      await crop(`${theme}-${job.replaceAll(' ', '-').toLowerCase()}`, whole)
    }
    if (theme === 'classic') m.host.remove()
  }
})
