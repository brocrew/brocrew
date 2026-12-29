import { watch } from 'vue'
import type { WindowDid } from '../../../shared/asked-of-window'
import {
  pluginMutationNotice,
  pluginUnavailableNotice,
  type PluginCard,
} from '../../../shared/plugin-settings'
import type { PlaceWord } from '../../../shared/window-places'
import { useClientApi } from '../client-provider/injection'
import { did, not } from '../lib/window-did'
import { ALL_PLUGINS, holdPlugins, type Plugins } from './usePlugins'

/** Opens a page in front of the person; not done where something they have written in is there. */
export type OpensPage = (page: PlaceWord) => Promise<WindowDid>

const PAGE_OPENS_WITHIN_MS = 10_000

/** Whose press is still missing, and whether the card lists what the plugin may reach. */
const pressesThere = (listsIt: boolean) =>
  listsIt
    ? 'The person reads there what it may reach and presses the button themselves.'
    : 'The person presses the button there themselves.'

/** False where it does not show in time. */
function pageShows({ section }: Plugins): Promise<boolean> {
  return new Promise((settled) => {
    const late = setTimeout(() => end(false), PAGE_OPENS_WITHIN_MS)
    const stop = watch(section, (shows) => shows && end(true))
    function end(shows: boolean): void {
      clearTimeout(late)
      stop()
      settled(shows)
    }
    if (section.value) end(true)
  })
}

/** What the assistant changes for the person in Settings: plugins and phone access. */
export function useSettingsChanges(openPage: OpensPage) {
  return { ...usePluginChanges(openPage), ...usePhoneChanges(openPage) }
}

function usePluginChanges(openPage: OpensPage) {
  const client = useClientApi()

  /** The one the person means, or why nothing can be done with it now. */
  async function pluginCalled(plugins: Plugins, target: string): Promise<PluginCard | WindowDid> {
    await plugins.ready()
    const cards = plugins.cards.value
    if (!cards.length) return not(plugins.listMessage.value)
    const called = target.toLowerCase()
    const card = cards.find(({ id, name }) => [id, name.toLowerCase()].includes(called))
    if (card === undefined)
      return not(
        `There is no plugin called ${target}. There are: ${cards.map(({ name }) => name).join(', ')}.`,
      )
    const open = plugins.selected.value
    if (open)
      return not(
        `The page of ${open.name} is open in Plugins. The person closes it with Done first.`,
      )
    if (plugins.busy.value)
      return not('Another change in Plugins is not finished yet. Try again in a moment.')
    if (plugins.updating(card)) return not(`${card.name} is being updated. Try again in a moment.`)
    if (plugins.cannotStart(card))
      return not(
        `${card.name} is unavailable right now. ${pluginUnavailableNotice(card.unavailableReason)}`,
      )
    return card
  }

  /** Plugins in front of the person, with every card listed. */
  async function show(plugins: Plugins): Promise<WindowDid> {
    const there = await openPage('plugins')
    if (!there.done) return there
    plugins.query.value = ''
    plugins.job.value = ALL_PLUGINS
    return (await pageShows(plugins)) ? there : not('Plugins did not open.')
  }

  type Does = (plugins: Plugins, card: PluginCard, letGo: () => void) => Promise<WindowDid>
  const withPlugin =
    (does: Does) =>
    async ({ target }: { target: string }): Promise<WindowDid> => {
      const here = await client.plugins.request({ kind: 'availability' })
      if (!here.ok || !here.available) return not('Plugins are not available in this BroCrew.')
      const { plugins, letGo } = holdPlugins(client.plugins)
      try {
        const card = await pluginCalled(plugins, target)
        return 'done' in card ? card : await does(plugins, card, letGo)
      } finally {
        letGo()
      }
    }

  const update: Does = async (plugins, card) => {
    const { name, updateVersion } = card
    if (!card.installed) return not(`${name} is not installed.`)
    if (card.mutationBlocked) return not(pluginMutationNotice(card.mutationBlocked))
    if (!updateVersion && plugins.refreshFailed.value)
      return not('BroCrew could not check for updates of plugins. Check the connection.')
    if (!updateVersion)
      return not(
        card.updatesUnavailable
          ? `Updates of ${name} are not available for this version of BroCrew.`
          : `There is no newer version of ${name} than ${card.installedVersion ?? 'the one installed'}.`,
      )
    // Without a review nobody can tell whether it asks for new access.
    const reviewed = plugins.needsReview(card)
    const ended = reviewed ? await plugins.start('update', card) : 'to-review'
    if (ended === 'done') return did(`${name} is updated to ${updateVersion}.`)
    if (ended === 'not-done')
      return not(plugins.errorNotice.value || `The update of ${name} was cancelled.`)
    const there = await show(plugins)
    if (!there.done) return not(`${name} is not updated: it needs the person’s yes. ${there.says}`)
    await plugins.showReview(card)
    return not(`${name} is not updated yet. Its update waits in Plugins. ${pressesThere(reviewed)}`)
  }

  const install: Does = async (plugins, card, letGo) => {
    const { name } = card
    if (card.installed) return not(`${name} is installed already.`)
    if (card.mutationBlocked) return not(pluginMutationNotice(card.mutationBlocked))
    const there = await show(plugins)
    if (!there.done) return there
    // From here on it ends when the person leaves the page, as after their own press.
    letGo()
    const reviewed = plugins.needsReview(card)
    const ended = reviewed ? await plugins.start('install', card) : 'to-review'
    return ended === 'to-review'
      ? did(
          `${name} is ready to install in Plugins, and not installed yet. ${pressesThere(reviewed)}`,
        )
      : not(plugins.errorNotice.value || `Getting ${name} ready was cancelled.`)
  }

  const setUp: Does = async (plugins, card, letGo) => {
    const { name } = card
    if (!card.installed) return not(`${name} is not installed.`)
    const there = await show(plugins)
    if (!there.done) return there
    letGo()
    await plugins.configure(card)
    return plugins.selected.value?.id === card.id && plugins.configurationState.value === 'ready'
      ? did(`The page of ${name} is open in Plugins. The person types keys and signs in there.`)
      : not(plugins.errorNotice.value || `The page of ${name} was closed before it was open.`)
  }

  return {
    'update-plugin': withPlugin(update),
    'install-plugin': withPlugin(install),
    'set-up-plugin': withPlugin(setUp),
  }
}

function usePhoneChanges(openPage: OpensPage) {
  const client = useClientApi()
  const NOT_HERE = 'Phone access is not available on this computer.'

  /** The answer never holds the link or the code: whoever has either gets in. */
  async function start(): Promise<WindowDid> {
    const phone = client.desktop.phoneAccess
    if (!phone) return not(NOT_HERE)
    const there = await openPage('general')
    if (!there.done) return there
    return (await phone.start()).on
      ? did(
          'Phone access is on. Its QR code is in Settings, under General: the person scans it with their phone on the same Wi-Fi, and keeps this computer awake.',
        )
      : not('Phone access did not start. A message on the screen says why.')
  }

  async function stop(): Promise<WindowDid> {
    const phone = client.desktop.phoneAccess
    if (!phone) return not(NOT_HERE)
    if (!(await phone.read()).on) return not('Phone access is off already.')
    return (await phone.stop()).on
      ? not('Phone access is still on.')
      : did('Phone access is off. No phone gets in until it is started again.')
  }

  return { 'start-phone-access': start, 'stop-phone-access': stop }
}
