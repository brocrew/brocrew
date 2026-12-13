import type { LaunchSettingValue } from '@brobot2/runtime'
import { isPlainRecord } from '@brobot2/runtime/wire-values'
import { settingWords } from '../../../shared/launch-setting-display'

export function effortFromLaunchSettings(settings: unknown): string | null {
  if (!Array.isArray(settings)) return null
  const overrides = settings.find(
    (entry: unknown): entry is Record<string, unknown> =>
      isPlainRecord(entry) && entry['key'] === 'thread-overrides',
  )?.['value']
  if (!Array.isArray(overrides)) return null
  for (const entry of overrides) {
    if (typeof entry !== 'string') continue
    const effort = /^model_reasoning_effort="([a-z0-9_-]+)"$/.exec(entry)?.[1]
    if (effort !== undefined) return effort
  }
  return null
}

/** Display the values this adapter records, including older kept launch values. */
export function launchSetting(key: string, value: LaunchSettingValue) {
  switch (key) {
    case 'collaboration-mode':
      return settingWords(
        'Plan',
        value === 'plan' ? 'Plan mode.' : value === 'default' ? 'Default.' : null,
      )
    case 'approval-sandbox':
      return settingWords('Approval and files', null, Array.isArray(value) ? value : [])
    case 'memory':
      return settingWords(
        'Memory',
        value === null ? 'Couldn’t be read.' : null,
        Array.isArray(value) ? value : [],
      )
    case 'plan-tool':
      return settingWords(
        'Plan tool',
        value === true ? 'Enabled.' : value === false ? 'Off.' : null,
      )
    case 'thread-overrides':
      return settingWords(
        'Thread settings',
        Array.isArray(value) && value.length === 0 ? 'None.' : null,
        Array.isArray(value) ? value : [],
      )
    default:
      return undefined
  }
}
