// BroCrew helper: small jobs the BroCrew Chrome plugin asks of this profile's Chrome.
// The plugin calls run() by evaluating in this worker over its own debugging pipe; no page,
// site or other extension can reach it. A job that answers created: false made nothing.
const MARKER = /^about:blank#new-tab-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const PROFILE_ITEM = 'profile-name'
const BLOCKED_SITES = 1

const jobs = {
  // The one line of BroCrew's menu on its toolbar icon: which profile this Chrome is.
  'profile-name': async (input) => {
    const name = input?.name
    if (typeof name !== 'string' || !name) return { ok: false, error: 'invalid input' }
    // Chrome reads a single & as a shortcut mark; show the name as written.
    const title = `Profile: ${name.replaceAll('&', '&&')}`
    // Creating an item that exists fails harmlessly; the update then sets the newest title.
    await new Promise((resolve) =>
      chrome.contextMenus.create(
        { id: PROFILE_ITEM, title, contexts: ['action'], enabled: false },
        () => resolve(void chrome.runtime.lastError),
      ),
    )
    await chrome.contextMenus.update(PROFILE_ITEM, { title })
    return { ok: true }
  },
  // Keeps the person's listed sites, and everything in front of them, from opening. Chrome holds the
  // rule by itself, also while this worker sleeps, until it is closed.
  'block-sites': async (input) => {
    const sites = input?.sites
    if (!Array.isArray(sites) || sites.some((site) => typeof site !== 'string'))
      return { ok: false, error: 'invalid input' }
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [BLOCKED_SITES],
      addRules: sites.length
        ? [
            {
              id: BLOCKED_SITES,
              action: { type: 'block' },
              condition: {
                requestDomains: sites,
                resourceTypes: ['main_frame', 'sub_frame', 'object'],
              },
            },
          ]
        : [],
    })
    return { ok: true }
  },
  // Opens a background tab in the given window. Chrome never shows or activates the window.
  'place-tab': async (input) => {
    if (!Number.isSafeInteger(input?.windowId) || !MARKER.test(input?.url ?? ''))
      return { ok: false, created: false, error: 'invalid input' }
    const tab = await chrome.tabs.create({
      windowId: input.windowId,
      url: input.url,
      active: false,
    })
    return { ok: true, windowId: tab.windowId }
  },
}

globalThis.brocrewHelper = Object.freeze({
  protocol: 1,
  jobs: Object.freeze(Object.keys(jobs)),
  async run(name, input) {
    if (!Object.hasOwn(jobs, name)) return { ok: false, created: false, error: 'unknown job' }
    try {
      return await jobs[name](input)
    } catch (error) {
      // Chrome rejects tabs.create without creating a tab.
      return { ok: false, created: false, error: String(error?.message ?? error).slice(0, 200) }
    }
  },
})
