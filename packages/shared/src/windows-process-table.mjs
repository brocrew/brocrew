import { execFile } from 'node:child_process'

/** A CIM process-table read with the caller's projection and optional WQL filter. */
export function windowsProcessTableScript(project, { before = '', filter } = {}) {
  const where = filter === undefined ? '' : ` -Filter "${filter}"`
  return `${before}Get-CimInstance Win32_Process${where} | ${project}`
}

export function windowsProcessTableCommand(script) {
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', script],
  }
}

/** The caller owns its read budget and how it interprets an unfinished or failed read. */
export function readWindowsProcessTable({ file, args }, options, answer) {
  execFile(file, [...args], { ...options, encoding: 'utf8', windowsHide: true }, answer)
}
