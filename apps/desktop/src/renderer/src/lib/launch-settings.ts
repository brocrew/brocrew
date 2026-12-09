import type {
  GivenLaunchSettingDisplay,
  GivenLaunchSettingRow,
  WhatThisAgentWasGiven,
} from '../../../shared/what-this-agent-was-given'

export type SettingRow = GivenLaunchSettingRow

/** The read owns the words; nothing is listed before it answers. */
export function settingRows(display: GivenLaunchSettingDisplay | undefined): readonly SettingRow[] {
  return display?.rows ?? []
}

export const MODE_DIFFERS = 'This launch’s mode differs from the copy.'

export function modeDiffersFromCopy(
  given: Pick<WhatThisAgentWasGiven, 'launchSettingDisplay'>,
): boolean {
  return given.launchSettingDisplay?.modeDiffersFromCopy ?? false
}
