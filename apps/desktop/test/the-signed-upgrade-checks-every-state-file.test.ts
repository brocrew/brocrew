import { describe, expect, it } from 'vitest'
import { STATE_FILES } from '../../../scripts/lib/update-rehearsal-state.mjs'
import { APP_STATE_FILES } from '../src/main/recovery/state-files'

/**
 * The signed Mac upgrade checks the workspace's files from outside the app, with Node's own modules,
 * so it keeps its own list of the files a recovery copy carries. This holds that list to the app's:
 * a state file the app adds is one the upgrade checks too.
 */
describe('the signed upgrade knows every state file a recovery copy carries', () => {
  it('its list is the app’s, in the app’s order', () => {
    expect([...STATE_FILES]).toEqual(APP_STATE_FILES.map((one) => one.name))
  })
})
