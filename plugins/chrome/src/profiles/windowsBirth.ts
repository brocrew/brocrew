import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { realRun } from '../browser/processes.js'

const helper = () => fileURLToPath(new URL('./bin/chrome-process-birth.exe', import.meta.url))
function parseBirth(birth: string): string {
  if (!/^[1-9][0-9]{0,18}$/.test(birth) || BigInt(birth) > 3155378975999999999n)
    throw new Error('Invalid native process birth output')
  return birth
}

export function windowsBirthOf(pid: number): string {
  try {
    const birth = execFileSync(helper(), [String(pid)], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: 'pipe',
    }).trim()
    return parseBirth(birth)
  } catch (cause) {
    const error = cause as Error & { stderr?: string | Buffer }
    const detail = error.stderr?.toString().trim() || error.message || String(cause)
    throw new Error(`Cannot read Windows process birth: ${detail}`, { cause })
  }
}

export async function windowsBirthOfAsync(pid: number, signal: AbortSignal): Promise<string> {
  const birth = await realRun(helper(), [String(pid)], signal)
  return parseBirth(birth?.trim() ?? '')
}
