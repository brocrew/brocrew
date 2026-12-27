// "Plugins" in the left menu, with the folders where a person has them.
import { startStandin } from './app.mjs'
import { begin, cut, now, picture, press, say, size, system, texts, tidy, wait, wrongWords } from './talk.mjs'
const standin = startStandin(); await wait(1000); let failed = false
try {
  await begin(); say('SIZE', await size(1320, 900))
  for (let n = 0; n < 12; n++) { const there = await now.page.evaluate(() => window.api?.plugins?.request?.({ kind: 'availability' }).catch((e) => String(e))); say(`AVAILABLE ${n}`, there); if (there?.available) break; await wait(5000) }
  await press('[data-cy="rail-team"]'); await wait(800); say('MENU plugins', { did: await press('[data-cy="rail-plugins"]'), marked: (await wait(3000), await texts('[data-cy^="rail-"][aria-current], [data-cy^="rail-"].active')), tabs: await texts('[role="tab"]'), says: tidy(await now.page.locator('main').first().innerText().catch(() => '')).slice(0, 700) }); await picture(now, 'plugins'); await cut('plugins'); await wrongWords('plugins')
  say('SYSTEM', await system()); say('ERRORS IN THE WINDOW', now.errors)
} catch (error) { failed = true; say('FAILED', String(error?.stack ?? error).slice(0, 900)); if (now.page) await picture(now, 'failed').catch(() => {}) }
say('THE END', failed ? 'not whole' : 'whole'); await now.app?.close().catch(() => {}); standin.kill(); process.exit(failed ? 1 : 0)
