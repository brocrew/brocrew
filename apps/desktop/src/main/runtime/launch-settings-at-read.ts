import type { LaunchSetting, LaunchSettingValue } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { providerKnowledge } from '../providers/index'
import type {
  GivenLaunchSettings,
  GivenLaunchSettingDisplay,
} from '../../shared/what-this-agent-was-given'
import {
  joinedSettingNames,
  launchSettingRows,
  settingWords,
  type SettingWords,
} from '../../shared/launch-setting-display'
import { ASKS_FIRST } from '../../shared/what-ask-does'

/** What a provider says of its own launch settings, as the registry offers it. */
type GivenPolicy = (typeof providerKnowledge)[Provider]['instructions']['given']

function appSetting(
  key: string,
  value: LaunchSettingValue,
  askSays: string,
): SettingWords | undefined {
  if (key === 'approval')
    return settingWords(
      'Approval',
      value === 'ask' ? askSays : value === 'auto' ? 'Runs without asking.' : null,
    )
  if (key === 'tools-off' || key === 'tools-left-on')
    return settingWords(
      key === 'tools-off' ? 'Turned off' : 'Left on',
      !Array.isArray(value)
        ? null
        : value.length === 0
          ? 'None.'
          : `${joinedSettingNames(value)}${key === 'tools-left-on' ? ' (no switch)' : ''}.`,
    )
  return undefined
}

/** The current read supplies display facts without changing any kept launch values. */
export function launchSettingDisplay(
  settings: GivenLaunchSettings,
  policy: Partial<Pick<GivenPolicy, 'launchSetting' | 'planningKey'>>,
  captured: { readonly approval: string; readonly planning: boolean } | undefined,
  askSays: string = ASKS_FIRST,
): GivenLaunchSettingDisplay {
  const at = (key: string | undefined) =>
    settings.settings.find((one) => one.key === key)?.atLaunch ?? null
  const approval = at('approval')
  const plan = at(policy.planningKey)
  return {
    rows: launchSettingRows(
      settings,
      (key, value) => policy.launchSetting?.(key, value) ?? appSetting(key, value, askSays),
    ),
    modeDiffersFromCopy:
      captured !== undefined &&
      ((approval !== null && approval !== captured.approval) ||
        (plan !== null && (plan === 'plan') !== captured.planning)),
  }
}

export function launchSettingsAtRead(
  kept: readonly LaunchSetting<string>[] | undefined,
  policy: Pick<GivenPolicy, 'planningKey' | 'launchSetting'>,
  standsNow: { readonly approval: string | null; readonly planning: boolean | null },
  captured: { readonly approval: string; readonly planning: boolean } | undefined,
  /** What Ask does for this agent, where it runs. */
  askSays: string,
): { launchSettings: GivenLaunchSettings; launchSettingDisplay: GivenLaunchSettingDisplay } {
  const nowOf = (key: string): { now: LaunchSettingValue } | object =>
    key === 'approval'
      ? { now: standsNow.approval }
      : key === policy.planningKey
        ? { now: standsNow.planning === null ? null : standsNow.planning ? 'plan' : 'default' }
        : {}
  const launchSettings: GivenLaunchSettings =
    kept === undefined
      ? {
          recorded: false,
          settings: (['approval', policy.planningKey] as const).map((key) => ({
            key,
            atLaunch: null,
            ...nowOf(key),
          })),
        }
      : {
          recorded: true,
          settings: kept.map((one) => ({ key: one.key, atLaunch: one.value, ...nowOf(one.key) })),
        }
  return {
    launchSettings,
    launchSettingDisplay: launchSettingDisplay(launchSettings, policy, captured, askSays),
  }
}
