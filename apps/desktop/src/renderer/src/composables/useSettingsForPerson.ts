import type { AskedOfWindow, WindowDid } from '../../../shared/asked-of-window'
import { DOCK_LABEL_COLOURS, dockLabelName, type DockLabelChange } from '../../../shared/dock-label'
import { useClientApi } from '../client-provider/injection'
import { settingsChanged } from '../lib/settings-changed'
import { platformHere } from '../lib/this-computer'
import { did, not } from '../lib/window-did'
import { useAttentionSignals } from './useAttentionSignals'

type Setting = Extract<AskedOfWindow, { kind: 'setting' }>

const NOT_HERE = not('This computer does not have that setting.')
const onOrOff = (name: string, on: boolean): WindowDid => did(`${name} is ${on ? 'on' : 'off'}.`)

/** Sets what the page General in Settings sets, through what its own switches save with. */
export function useSettingsForPerson(): (asked: Setting) => Promise<WindowDid> {
  const client = useClientApi()

  async function attention(on: boolean): Promise<WindowDid> {
    const saved = await client.desktop.attentionPreference.write(on)
    useAttentionSignals(client.desktop.attentionPreference).value = saved
    return onOrOff('Show when something needs you', saved)
  }

  async function debug(on: boolean): Promise<WindowDid> {
    if (!client.logging) return NOT_HERE
    return onOrOff('Debug mode', (await client.logging.setLoggingDebug(on)).debug)
  }

  async function dockLabel(change: DockLabelChange): Promise<WindowDid> {
    // The Dock label is the Mac's: no other desktop shows it.
    if (!client.dockLabel || !/mac/i.test(platformHere())) return NOT_HERE
    const { on, name, colour } = await client.dockLabel.set(change)
    if (!on) return did('The Dock label is off.')
    const called = DOCK_LABEL_COLOURS.find(({ id }) => id === colour)?.name ?? colour
    return did(`The Dock label says ${name}, in ${called.toLowerCase()}.`)
  }

  function change({ target, to }: Setting): Promise<WindowDid> {
    if (target === 'attention') return attention(to === 'on')
    if (target === 'debug') return debug(to === 'on')
    if (target === 'dock-label') return dockLabel({ on: to === 'on' })
    if (target === 'dock-label-name') {
      const name = dockLabelName(to)
      if (name === '' && to !== '') return Promise.resolve(not('It takes letters and digits only.'))
      return dockLabel({ name: name || null })
    }
    const colour = DOCK_LABEL_COLOURS.find(({ id }) => id === to)?.id
    return colour === undefined
      ? Promise.resolve(not(`There is no colour ${to}.`))
      : dockLabel({ colour })
  }

  return async (asked) => {
    try {
      return await change(asked)
    } finally {
      settingsChanged.value++
    }
  }
}
