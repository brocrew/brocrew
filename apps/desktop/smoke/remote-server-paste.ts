import { spawnSync } from 'node:child_process'

/** Pastes the line a server row offers into a shell on this machine, using this run's ssh settings. */
export function pasted(line: string, sshConfig: string): number | null {
  const ssh = 'ssh() { command ssh -F "$SSH_CONFIG" -o BatchMode=yes "$@"; }'
  return spawnSync('sh', ['-c', `${ssh}; ${line}`], {
    env: { ...process.env, SSH_CONFIG: sshConfig },
    stdio: 'ignore',
  }).status
}
