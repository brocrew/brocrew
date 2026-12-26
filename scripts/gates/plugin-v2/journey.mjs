import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { press as pressView, waitForLaunchProviders } from '../../lib/update-rehearsal-app.mjs'
import {
  enabledProfile,
  openPlugins,
  pluginPage,
  pressInPlugins as press,
  switchOnProfile,
  waitFor,
} from '../plugin-packaged/cdp.mjs'
import { createProviderTurn } from '../plugin-packaged/browser-journey.mjs'
import { demand, listProfilesPrompt, readFile } from './contract.mjs'
import { JOURNEY_PLUGINS } from './expected-plugins.mjs'
import { startApp, requestQuit, finishQuitCleanly, samples } from './processes.mjs'
import { quitAppAndProveServiceStops, closeAfterFailure } from './service-contract.mjs'
import { printPluginDiagnostics } from './diagnostics.mjs'

const selector = (id, cy) => `[data-plugin="${id}"] [data-cy="${cy}"]`
async function cards(run) {
  const answer = await run.cdp.evaluate(`return await window.api.plugins.request({kind:'list'})`)
  demand(answer?.ok && Array.isArray(answer.cards))
  return answer.cards
}
async function state(run, id, wanted) {
  let selected
  await waitFor(async () => {
    selected = (await cards(run)).find((c) => c.id === id)
    return selected?.installed === wanted && (!wanted || selected.state === 'Running')
  }, 200000)
  return selected
}
export function assertAccessLabels(shown, resources) {
  const labels = resources.map(
    (r) =>
      `${r.read ? (r.write ? 'Reads and writes' : 'Reads') : r.write ? 'Writes' : 'No access'}: ${r.label}`,
  )
  demand(
    Array.isArray(shown) && shown.length === labels.length && new Set(shown).size === shown.length,
  )
  demand(isDeepStrictEqual([...shown].sort(), labels.sort()))
}
async function visibleReview(run, id, expected) {
  await press(run.cdp, selector(id, 'plugin-review-install'))
  let shown
  await waitFor(async () => {
    shown = await run.cdp.evaluate(`
   const box=document.querySelector(${JSON.stringify(selector(id, 'plugin-review-details'))});
   return box?{bdi:[...box.querySelectorAll('bdi')].map(e=>e.textContent.trim()),
     resources:[...box.querySelectorAll('[data-cy="plugin-review-access"]')].map(e=>e.textContent.trim()),
     confirm:!!box.querySelector('[data-cy="plugin-review-confirm"]:not(:disabled)')}:null;`)
    return shown?.confirm === true
  }, 60000)
  demand(shown.bdi[0] === expected.version && shown.bdi[1] === expected.authors.join(', '))
  assertAccessLabels(shown.resources, expected.permissions.resources)
}
async function finishInstall(run, id) {
  // Wait for the UI handler. A list request here would invalidate its accepted consent.
  await waitFor(
    () => run.cdp.evaluate(`return !!document.querySelector('[data-cy="plugin-configuration"]')`),
    240000,
  )
  await press(run.cdp, '[data-cy="plugin-close"]')
  await waitFor(
    () =>
      run.cdp.evaluate(`
      const c = document.querySelector('[data-plugin="${id}"]');
      return !!c?.querySelector('[data-cy="plugin-configure"]') &&
        c.querySelector('[data-cy="plugin-state"]')?.textContent === 'Running';`),
    240000,
  )
}

async function uninstall(run, id) {
  await press(run.cdp, selector(id, 'plugin-uninstall'))
  await press(run.cdp, '[data-cy="plugin-uninstall-confirm"]')
  await state(run, id, false)
}

async function createProfile(page) {
  await pressView(page, '#name')
  await page.send('Input.insertText', { text: 'fern' })
  await pressView(page, '#create button')
  await switchOnProfile(page)
  await enabledProfile(page)
}

export function requireChromeData(pinned) {
  for (const [file, bytes] of pinned)
    demand(readFile(file).equals(bytes), 'Chrome profile or download data changed')
}

function pinChromeData(global) {
  const home = path.join(global, 'host', 'data', 'chrome')
  const profile = path.join(home, 'profiles', 'fern', 'retained-marker.txt')
  const download = path.join(home, 'downloads', 'retained-download.txt')
  fs.writeFileSync(profile, 'review-owned profile data\n', { flag: 'wx', mode: 0o600 })
  fs.writeFileSync(download, 'review-owned download data\n', { flag: 'wx', mode: 0o600 })
  return [profile, download, path.join(home, 'profiles.json')].map((file) => [file, readFile(file)])
}

async function readProfilesAsAgent(run, workspace) {
  const agent = await createProviderTurn(run, workspace)
  try {
    await agent.turn(listProfilesPrompt, 'Chrome lists enabled profile: fern')
  } finally {
    await agent.close()
  }
}

async function pluginWitness(run) {
  const observed = await run.cdp
    .evaluate(
      `
    const section=document.querySelector('[data-cy="plugins-section"]');
    const visible=e=>!!e&&!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const text=e=>e?.innerText??null;
    return {sectionText:text(section),
      settingsPresent:!!document.querySelector('[data-cy="settings-screen"]'),
      selectedSettingsTab:document.querySelector('[data-cy="settings-screen"] [role="tab"][aria-selected="true"]')?.getAttribute('data-cy')??null,
      cards:[...(section?.querySelectorAll('[data-plugin]')??[])].map(e=>({
        dataPlugin:e.getAttribute('data-plugin'),
        state:text(e.querySelector('[data-cy="plugin-state"]')),
        installed:!!e.querySelector('[data-cy="plugin-configure"]'),
        visible:visible(e),text:text(e)})),
      messages:[...(section?.querySelectorAll('[data-cy="plugins-error"], [data-cy="plugins-list-status"], [data-cy*="empty"]')??[])]
        .filter(visible).map(e=>({kind:e.getAttribute('data-cy'),text:text(e)}))};
  `,
    )
    .catch(() => ({ unavailable: true }))
  console.error('Plugins section witness:', JSON.stringify(observed))
  const listed = await run.cdp
    .evaluate(
      `
    const answer=await window.api.plugins.request({kind:'list'});
    return {ok:answer?.ok,listState:answer?.listState,refreshFailed:answer?.refreshFailed,
      cards:answer?.cards?.map(c=>({id:c.id,state:c.state,installed:c.installed,
        preparationRequired:c.preparationRequired,mutationBlocked:c.mutationBlocked}))};
  `,
    )
    .catch(() => ({ unavailable: true }))
  console.error('Plugins list witness:', JSON.stringify(listed))
}
async function configure(run, id, observe) {
  await press(run.cdp, selector(id, 'plugin-configure'))
  const page = await pluginPage(run.port)
  try {
    if (id === 'whatsapp')
      await waitFor(
        () =>
          page.evaluate(`
    const shown=id=>{const e=document.getElementById(id);return !!e&&!e.hidden};
    return document.getElementById('status')?.textContent==='Not linked.'&&shown('link-phone')&&
      !shown('pairing')&&!shown('account')&&document.getElementById('read')?.disabled===false;`),
        60000,
      )
    else
      await waitFor(
        () =>
          page.evaluate(
            `return !!document.getElementById('profiles')&&!!document.getElementById('create')`,
          ),
        60000,
      )
    await observe?.(page)
  } catch (error) {
    const observed = await page
      .evaluate(
        `
      const shown=id=>{const e=document.getElementById(id);return !!e&&!e.hidden};
      return {surface:${JSON.stringify(id)},status:document.getElementById('status')?.textContent,
        linkPhone:shown('link-phone'),pairing:shown('pairing'),account:shown('account'),
        readDisabled:document.getElementById('read')?.disabled,
        chromeProfile:!!document.getElementById('profiles')};
    `,
      )
      .catch(() => ({ unavailable: true }))
    console.error('Plugin configuration witness:', JSON.stringify(observed))
    throw error
  } finally {
    page.close()
    await press(run.cdp, '[data-cy="plugin-close"]')
  }
}
export async function journey(options, summary) {
  const { root, global, records } = options
  const service = {
    root,
    global,
    records,
    workspace: path.join(root, 'workspace'),
    stopper: options.stopper,
  }
  let quitDone = false
  const expected = JSON.parse(readFile(path.join(root, 'expected.json')))
  let run = await startApp({ ...options, workspace: path.join(root, 'workspace') })
  try {
    await waitForLaunchProviders(run.cdp)
    await openPlugins(run.cdp)
    demand((await cards(run)).every((c) => c.installed === false))
    for (const id of JOURNEY_PLUGINS) {
      const p = (summary.plugins[id] = {})
      const before = (await samples(global, records, root))
        .map((r) => r.pid)
        .sort()
        .join(',')
      await visibleReview(run, id, expected[id])
      p.review = true
      await press(run.cdp, selector(id, 'plugin-review-cancel'))
      demand((await state(run, id, false)).installed === false)
      demand(
        (await samples(global, records, root))
          .map((r) => r.pid)
          .sort()
          .join(',') === before,
      )
      p.cancelZeroInstalls = true
      // A separate NEGATIVE bridge exercise; successful installation below is UI-only.
      const negative = await run.cdp.evaluate(`
    const r=await window.api.plugins.request({kind:'prepare',action:'install',id:${JSON.stringify(id)}});
    if(!r.ok||!r.review)throw new Error('Missing native review');
    const details=r.review.details;
    await window.api.plugins.request({kind:'list'});
    const refused=await window.api.plugins.request({kind:'install',id:${JSON.stringify(id)},consent:r.review.consent});
    return {details,refused:refused.ok===false&&refused.mutationFailure==='policy-refused'};`)
      demand(negative.refused && isDeepStrictEqual(negative.details, expected[id]))
      demand((await state(run, id, false)).installed === false)
      demand(
        (await samples(global, records, root))
          .map((r) => r.pid)
          .sort()
          .join(',') === before,
      )
      p.staleRefused = true
      p.nativeDetailsMatched = true
      await visibleReview(run, id, expected[id])
      await press(run.cdp, selector(id, 'plugin-review-confirm'))
      p.confirmed = true
      await finishInstall(run, id)
      const c = await state(run, id, true)
      demand(c.installedVersion === expected[id].version)
      p.running = true
      if (id === 'whatsapp') {
        const rows = await samples(global, records, root)
        demand(rows.filter((r) => /whatsapp-bridge/i.test(r.name)).length === 1)
        p.bridgeObserved = true
      }
    }
    await configure(run, 'chrome', createProfile)
    const chromeData = pinChromeData(global)
    await readProfilesAsAgent(run, service.workspace)
    const chrome = summary.plugins.chrome
    chrome.agentToolAnswered = true

    const ownerRecord = path.join(global, 'supervisor', 'owner.json')
    const serviceEpoch = () => JSON.parse(readFile(ownerRecord)).epoch
    const epoch = serviceEpoch()
    demand(typeof epoch === 'string' && epoch.length > 0)
    const otherWorkspace = path.join(root, 'second-workspace')
    const second = await startApp({ ...options, workspace: otherWorkspace })
    try {
      await waitForLaunchProviders(second.cdp)
      await openPlugins(second.cdp)
      await state(second, 'chrome', true)
      await readProfilesAsAgent(second, otherWorkspace)
      demand(
        run.child.exitCode === null && run.child.signalCode === null && serviceEpoch() === epoch,
      )
    } finally {
      await requestQuit(second)
      await finishQuitCleanly(second)
    }
    await state(run, 'chrome', true)
    demand(serviceEpoch() === epoch)
    chrome.concurrentWorkspaces = true

    // Quit stops the idle service and the next launch starts one again; wait for the app only.
    await requestQuit(run)
    await finishQuitCleanly(run)
    run = await startApp({ ...options, workspace: path.join(root, 'workspace') })
    await waitForLaunchProviders(run.cdp)
    await openPlugins(run.cdp)
    for (const id of JOURNEY_PLUGINS) await state(run, id, true)
    for (const id of JOURNEY_PLUGINS) {
      await configure(run, id, id === 'chrome' ? enabledProfile : undefined)
      if (id === 'chrome') {
        requireChromeData(chromeData)
        chrome.restartRetained = true
      }
      summary.plugins[id].configured = true
      await uninstall(run, id)
      summary.plugins[id].removed = true
      if (id === 'chrome') {
        requireChromeData(chromeData)
        await visibleReview(run, id, expected[id])
        await press(run.cdp, selector(id, 'plugin-review-confirm'))
        await finishInstall(run, id)
        await configure(run, id, enabledProfile)
        requireChromeData(chromeData)
        chrome.reinstallRetained = true
        await uninstall(run, id)
      }
    }
    summary.service = await quitAppAndProveServiceStops(service, run)
    quitDone = true
  } catch (error) {
    if (!quitDone) {
      await pluginWitness(run)
      printPluginDiagnostics(root, records)
    }
    throw error
  } finally {
    if (!quitDone) await closeAfterFailure(service, run)
  }
}
