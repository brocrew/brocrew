import { execFile, type ExecFileException, type ExecFileOptions } from 'node:child_process'

interface WindowsProcessTableCommand {
  readonly file: string
  readonly args: readonly string[]
}

/** A CIM process-table read with the caller's projection and optional WQL filter. */
export function windowsProcessTableScript(
  project: string,
  {
    before = '',
    filter,
    stopOnError = false,
  }: { before?: string; filter?: string; stopOnError?: boolean } = {},
): string {
  const where = filter === undefined ? '' : ` -Filter "${filter}"`
  const onError = stopOnError ? ' -ErrorAction Stop' : ''
  return `${before}Get-CimInstance Win32_Process${where}${onError} | ${project}`
}

export function windowsProcessTableCommand(
  script: string,
  { file = 'powershell.exe', noLogo = false }: { file?: string; noLogo?: boolean } = {},
): WindowsProcessTableCommand {
  return {
    file,
    args: [...(noLogo ? ['-NoLogo'] : []), '-NoProfile', '-NonInteractive', '-Command', script],
  }
}

/** The caller owns its read budget and how it interprets an unfinished or failed read. */
export function readWindowsProcessTable(
  { file, args }: WindowsProcessTableCommand,
  options: Pick<ExecFileOptions, 'maxBuffer' | 'timeout'>,
  answer: (error: ExecFileException | null, stdout: string, stderr: string) => void,
): void {
  execFile(file, [...args], { ...options, encoding: 'utf8', windowsHide: true }, answer)
}
