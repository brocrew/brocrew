import type { ExecFileException, ExecFileOptions } from 'node:child_process'

interface WindowsProcessTableCommand {
  readonly file: string
  readonly args: readonly string[]
}

export function windowsProcessTableScript(
  project: string,
  options?: { before?: string; filter?: string },
): string
export function windowsProcessTableCommand(script: string): WindowsProcessTableCommand
export function readWindowsProcessTable(
  command: WindowsProcessTableCommand,
  options: Pick<ExecFileOptions, 'maxBuffer' | 'timeout'>,
  answer: (error: ExecFileException | null, stdout: string) => void,
): void
