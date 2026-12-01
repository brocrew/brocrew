// The built-in "give-up" case, three times, with the same checks as run.mjs, plus a second snapshot of the
// same tab afterwards that is only recorded: does the tab answer after its first answer, or stay stuck?
export async function cases({ lifecycle, connectAgent, newProfile, openAndSee, track, within, sleep, need, brief, site, otherSite, requests, CALL_MS }) {
  for (let round = 1; round <= 3; round++) {
    await lifecycle(
      `give-up-${round}`,
      `After a caller gives up on a stuck call, the same tab and another tab still answer (${round} of 3)`,
      async (plugin) => {
        const [first, second] = await Promise.all([connectAgent(plugin), connectAgent(plugin)])
        const inProfile = await newProfile(plugin, first, `give-up-${round}`)
        const stuckTab = await openAndSee(first, inProfile, `${site}/second`, 'Second made-up page')
        const otherTab = await openAndSee(second, inProfile, `${site}/second`, 'Second made-up page')
        const caller = new AbortController()
        const asked = requests.length
        const abandoned = track(
          first.tool('navigate', { tabId: stuckTab, url: `${otherSite}/never`, timeoutMs: 60_000 }, caller.signal),
        )
        await sleep(3000)
        need(!abandoned.ended, `the call to give up on ended at once: ${brief(abandoned.text)}`)
        need(requests.slice(asked).some((r) => r.url === '/never'), 'the navigation never reached the page')
        caller.abort()
        await within(5000, 'the caller ending its own call', abandoned.done)
        await sleep(500)
        const elsewhere = track(second.tool('snapshot', { tabId: otherTab }))
        await within(CALL_MS, 'another tab after giving up', elsewhere.done)
        need(elsewhere.ok, `another tab failed: ${brief(elsewhere.text)}`)
        const same = track(first.tool('snapshot', { tabId: stuckTab, timeoutMs: 10_000 }))
        await within(15_000, 'the same tab after giving up', same.done)
        const again = track(first.tool('snapshot', { tabId: stuckTab, timeoutMs: 10_000 }))
        await within(15_000, 'the same tab a second time', again.done)
        const note = `first snapshot of the same tab: ${same.ok ? 'answered' : brief(same.text)} after ${same.ms} ms; second: ${again.ok ? 'answered' : brief(again.text)} after ${again.ms} ms`
        need(same.ok || /earlier call|not ready|nothing was sent/i.test(same.text), `the same tab failed without saying why: ${note}`)
        return `another tab answered in ${elsewhere.ms} ms; ${note}`
      },
    )
  }
}
