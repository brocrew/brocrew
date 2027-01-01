import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nativeShot, note, out, page, sleep, windows } from './desktop.mjs'

const shellScript = join(import.meta.dirname, 'os-attention.ps1')
const osScript = (mode, path = '') => execFileSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', shellScript, '-Mode', mode,
  ...(path ? ['-Path', path] : []),
], { encoding: 'utf8', timeout: 20000 }).trim()

const appleScript = [
  'on descriptionsFor(element)',
  '  set resultText to ""',
  '  tell application "System Events"',
  '    try',
  '      set resultText to (name of element) as text',
  '    end try',
  '    try',
  '      set resultText to resultText & " " & ((description of element) as text)',
  '    end try',
  '  end tell',
  '  return resultText',
  'end descriptionsFor',
  'on run argv',
  '  set desired to item 1 of argv',
  '  tell application "System Events"',
  '    tell process "ControlCenter"',
  '      set controlMenu to first menu bar item of menu bar 1 whose description contains "Control Center"',
  '      click controlMenu',
  '      delay 1',
  '      set focusControl to missing value',
  '      repeat with one in (entire contents of window 1)',
  '        try',
  '          set controlRole to role of one',
  '          set controlText to my descriptionsFor(one)',
  '          if controlRole is in {"AXButton", "AXCheckBox", "AXMenuButton"} and (controlText contains "Focus" or controlText contains "Do Not Disturb") then',
  '            set focusControl to contents of one',
  '            exit repeat',
  '          end if',
  '        end try',
  '      end repeat',
  '      if focusControl is missing value then error "Could not find the Focus control."',
  '      click focusControl',
  '      delay 1',
  '      set dndControl to missing value',
  '      repeat with one in (entire contents of window 1)',
  '        try',
  '          if (role of one) is in {"AXCheckBox", "AXRadioButton"} and my descriptionsFor(one) contains "Do Not Disturb" then',
  '            set dndControl to contents of one',
  '            exit repeat',
  '          end if',
  '        end try',
  '      end repeat',
  '      if dndControl is missing value then error "Could not read the Do Not Disturb switch."',
  '      set beforeState to (value of dndControl) as integer',
  '      if (desired is "off" and beforeState is 0) or (desired is "on" and beforeState is 1) then click dndControl',
  '      delay 1',
  '      set afterState to (value of dndControl) as integer',
  '      key code 53',
  '      return afterState',
  '    end tell',
  '  end tell',
  'end run',
].join('\n')

let changedFocusByClick = false

async function tryFocusByClick(mode) {
  const helper = join(process.env.RUNNER_TEMP, 'walk-screen-controls')
  if (mode === 'on' && !changedFocusByClick) return false
  try {
    const press = (...args) => execFileSync(helper, args, { timeout: 12000, stdio: 'pipe' })
    press('escape')
    press('control-center')
    await sleep(900)
    const center = mode + '-control-center'
    if (!nativeShot(center)) return false
    press('press-label', join(out, center + '.png'), 'Focus')
    await sleep(900)
    const focus = mode + '-focus-menu'
    if (!nativeShot(focus)) return false
    press('press-label', join(out, focus + '.png'), 'Do Not Disturb')
    await sleep(1500)
    nativeShot(mode + '-focus-after')
    press('escape')
    changedFocusByClick = mode === 'off'
    note('Clicked the Focus control. The native pictures must be read to verify the result.')
    return null
  } catch (error) {
    note('Native Focus click unavailable: ' + error.message.split('\n')[0])
    return false
  }
}

export async function setSystemNotice(mode) {
  try {
    if (windows) {
      const value = osScript(mode)
      const ok = value === (mode === 'off' ? '0' : '1')
      nativeShot('windows-notifications-' + mode)
      note('Windows user toast preference read back as ' + value)
      return ok
    }
    const value = execFileSync('osascript', ['-e', appleScript, mode], { encoding: 'utf8', timeout: 18000 }).trim()
    note('macOS Do Not Disturb read back as ' + value)
    return value === (mode === 'off' ? '1' : '0')
  } catch (error) {
    note('OS notification switch could not be verified: ' + String(error.stderr ?? error.message).trim().slice(0, 450))
    return windows ? false : tryFocusByClick(mode)
  }
}

export async function backgroundApp() {
  const text = join(out, 'garden-notebook.txt')
  writeFileSync(text, 'Garden notebook\n')
  if (windows) {
    note('Foreground notebook request: ' + osScript('background', text))
  } else {
    execFileSync('open', ['-a', 'TextEdit', text], { timeout: 15000 })
  }
  await sleep(2000)
  const focus = await page.evaluate(() => document.hasFocus())
  note('BroCrew window reports focused: ' + focus)
  if (!windows) {
    try {
      const helper = join(process.env.RUNNER_TEMP, 'walk-screen-controls')
      const front = execFileSync(helper, ['foremost'], { encoding: 'utf8', timeout: 10000 }).trim()
      note('macOS foreground application: ' + front)
      return front === 'TextEdit'
    } catch (error) {
      note('Native foreground could not be read: ' + error.message.split('\n')[0])
    }
  }
  return !focus
}

export function noticeReceipt(name) {
  try {
    const receipt = windows ? osScript('receipt') : execFileSync('/usr/bin/log', [
      'show', '--last', '6m', '--style', 'compact',
      '--predicate', 'subsystem == "com.apple.usernotifications" AND (eventMessage CONTAINS[c] "BroCrew" OR eventMessage CONTAINS[c] "com.brobot2.desktop")',
    ], { encoding: 'utf8', timeout: 23000, maxBuffer: 262144 })
    writeFileSync(join(out, name + '-system-notification.txt'), receipt)
  } catch (error) {
    note('OS notification receipt unavailable: ' + error.message.split('\n')[0])
  }
}

export async function watchReminder(name, delayFromReady) {
  const unfocused = await backgroundApp()
  for (let elapsed = 0; elapsed <= 24; elapsed += 3) {
    if (elapsed === 0) await sleep(delayFromReady)
    nativeShot(name + '-native-' + elapsed)
    await sleep(3000)
  }
  noticeReceipt(name)
  return unfocused
}
