import path from 'node:path'
import { demand, readFile } from './contract.mjs'
import { startApp, bounded } from './processes.mjs'
import { quitAppAndProveServiceStops, closeAfterFailure } from './service-contract.mjs'
import { waitFor } from '../plugin-packaged/cdp.mjs'
import { assertMainAppBehavior, RELOAD_JOURNEY_WAIT_MS } from './reload-source/contract.mjs'

export async function reloadJourney({ root, app, records, stopper }) {
  const token = readFile(path.join(root, 'gate-token'), 64).toString()
  const workspace = path.join(root, 'reload-workspace')
  const service = { root, global: path.join(root, 'reload-global'), records, workspace, stopper }
  let run
  try {
    run = await startApp({
      root,
      app,
      records,
      workspace,
      global: path.join(root, 'reload-global'),
      evaluateMs: RELOAD_JOURNEY_WAIT_MS,
    })
    const control = (op) =>
      run.cdp.evaluate(
        `return await window.__pluginReloadGate.command(${JSON.stringify(op)},${JSON.stringify(token)})`,
      )
    // An unknown operation is refused by the gate's own handler, before the controller sees it.
    demand(
      await run.cdp.evaluate(
        `try{await window.__pluginReloadGate.command('unrecognised',${JSON.stringify(token)});return false}catch(e){return String(e).includes('plugin-reload-main-app-gate-only')}`,
      ),
    )
    demand(
      await run.cdp.evaluate(`
   const created=await window.api.runtime.createSession({provider:'claude',connectionId:'claude:sign-in',approvalMode:'ask',model:'fake-claude-a',cwd:${JSON.stringify(workspace)}});
   if(typeof created.sessionId!=='string'||!created.sessionId)throw new Error('Missing dedicated session');
   window.__reloadDriverState={sessionId:created.sessionId,promises:[],settled:[]};return true;`),
    )
    const armed = await control('arm')
    demand(armed.phase === 'armed' && armed.queryCount === 1)
    const send = async (text) => {
      demand(
        await run.cdp.evaluate(`
    const s=window.__reloadDriverState,i=s.promises.length;s.settled.push('pending');
    const actual=window.api.runtime.send({sessionId:s.sessionId,text:${JSON.stringify(text)}});
    s.promises.push(actual.then(()=>{s.settled[i]='resolved'},()=>{s.settled[i]='rejected'}));return true;`),
      )
    }
    const settled = () => run.cdp.evaluate(`return window.__reloadDriverState.settled`)
    await send('reload original fern')
    let status
    await waitFor(async () => {
      status = await control('status')
      return status.phase === 'reload-held'
    }, RELOAD_JOURNEY_WAIT_MS)
    demand(
      status.queryCount === 1 &&
        status.oldReloads === 1 &&
        status.oldPushes === 0 &&
        status.failedTerminals === 0,
    )
    demand(JSON.stringify(await settled()) === '["pending"]')
    // The person keeps writing while the reload is held; the app queues both.
    await send('reload queued birch')
    await waitFor(async () => {
      status = await control('status')
      return status.queuedWhileHeld === 1
    }, 5000)
    await send('reload queued cedar')
    await waitFor(async () => {
      status = await control('status')
      return status.queuedWhileHeld === 2
    }, 5000)
    const held = await settled()
    demand(held.length === 3 && held[0] === 'pending' && held.every((v) => v !== 'rejected'))
    status = await control('exitCli')
    demand(
      status.phase === 'cli-exited' &&
        status.oldPushes === 0 &&
        status.failedTerminals === 1 &&
        status.queuedWhileHeld === 2,
    )
    demand(
      await bounded(
        run.cdp.evaluate(
          `const s=window.__reloadDriverState;await Promise.all(s.promises);return s.promises.length===3&&s.settled.every(v=>v==='resolved')`,
        ),
        30000,
      ),
    )
    console.error('Reload status before receipt:', JSON.stringify(await control('status')))
    let behavior
    try {
      behavior = assertMainAppBehavior(await bounded(control('receipt'), RELOAD_JOURNEY_WAIT_MS))
    } catch (error) {
      try {
        console.error(
          'Reload status after receipt failure:',
          JSON.stringify(await control('status')),
        )
      } catch (statusError) {
        console.error('Reload status readback failed:', statusError?.stack ?? String(statusError))
      }
      try {
        const delivery = await bounded(
          run.cdp.evaluate(`
          const view=await window.api.runtime.look({sessionId:window.__reloadDriverState.sessionId});
          const kinds=new Set(['user_turn','turn','message_queued','message_unqueued']);
          return {hasOlder:view.history.hasOlder,entries:view.history.entries.filter(row=>kinds.has(row.event.type))};`),
          5000,
        )
        console.error('Reload delivery history after receipt failure:', JSON.stringify(delivery))
      } catch (historyError) {
        console.error(
          'Reload history readback failed:',
          historyError?.stack ?? String(historyError),
        )
      }
      throw error
    }
    const serviceProof = await quitAppAndProveServiceStops(service, run)
    run = undefined
    const db = JSON.parse(readFile(path.join(root, 'reload-native-db-closed.json'), 4096))
    demand(
      Object.keys(db).sort().join(',') === 'closed,schema,token' &&
        db.schema === 1 &&
        db.closed === true &&
        db.token === token,
    )
    return {
      behavior,
      nativeIpc: {
        createdViaNormalPreload: true,
        threeRealSends: true,
        originalPendingWhileHeld: true,
        twoQueuedWhileHeld: true,
        threeResolvedAfterExit: true,
        unknownOperationRefused: true,
      },
      nativeDatabaseClosed: true,
      nativeAppClosed: true,
      service: serviceProof,
    }
  } finally {
    // On success run is cleared above; after any failure, close what is open without hiding the cause.
    if (run) await closeAfterFailure(service, run)
  }
}
