/**
 * Main-process timers stop firing once Electron starts quitting, so the quit deadline is
 * enforced by a detached child process. Outside Windows, the child's process.ppid changes when
 * the app exits, so a reused pid is never mistaken for the app. Windows keeps the old ppid, so
 * there the closer exits early only once the pid no longer exists, and at the deadline kills
 * only if the pid still runs the app's executable. There is no cancel: the closer polls for its
 * parent leaving.
 */

import { win32 } from 'node:path'

const WATCH_INTERVAL_MS = 100

/**
 * Passed with -e so nothing has to ship as a file inside asar. The deadline is an absolute
 * time taken from the app's clock, so a slow closer start uses up the budget instead of
 * extending it.
 */
export function closerProgram(
  targetPid: number,
  deadlineAt: number,
  withinMs: number,
  /**
   * Windows only: the app's executable's file name — what the pid must still run to be the app —
   * and `tasklist`'s full path, which asks.
   */
  onWindows: { readonly image: string; readonly tasklist: string },
): string {
  return (
    `const target=${String(targetPid)},due=${String(deadlineAt)};` +
    `const tick=setInterval(()=>{` +
    // The app left on its own — the ordinary case, and the reason this polls instead of sleeping.
    `if(process.ppid!==target){clearInterval(tick);process.exit(0)}` +
    // Windows retains the original parent id after exit; a missing pid ends the watch early.
    `if(process.platform==="win32"){try{process.kill(target,0)}catch(e){if(e&&e.code==="ESRCH"){clearInterval(tick);process.exit(0)}}}` +
    `if(Date.now()<due)return;` +
    `clearInterval(tick);` +
    // Windows: kill only if tasklist confirms the pid still runs the app's executable; if
    // tasklist fails, kill nothing.
    `if(process.platform==="win32"){let mine=false;try{mine=String(require("child_process").execFileSync(${JSON.stringify(onWindows.tasklist)},["/FI","PID eq "+target,"/FI",${JSON.stringify(`IMAGENAME eq ${onWindows.image}`)},"/NH","/FO","CSV"],{encoding:"utf8",windowsHide:true,timeout:5000,stdio:["ignore","pipe","ignore"]})).toLowerCase().includes(${JSON.stringify(`"${onWindows.image.toLowerCase()}"`)})}catch(e){}if(!mine)process.exit(0)}` +
    `console.error("BroCrew asked Electron to exit ${String(withinMs)}ms ago and is still running; ` +
    `everything of ours is closed, so it is being stopped now");` +
    `try{process.kill(target,"SIGKILL")}catch(e){}` +
    `process.exit(0)},${String(WATCH_INTERVAL_MS)});`
  )
}

export interface CloserSpawnOptions {
  detached: boolean
  stdio: ['ignore', 'inherit', 'inherit']
  env: NodeJS.ProcessEnv
}

/** Shaped so node:child_process spawn fits it directly; production passes that function. */
type CloserSpawn = (
  command: string,
  args: string[],
  options: CloserSpawnOptions,
) => { unref: () => void }

export interface LastResortDeps {
  spawn: CloserSpawn
  now: () => number
  /** The Electron binary, run as Node through ELECTRON_RUN_AS_NODE. */
  execPath: string
  pid: number
  env: NodeJS.ProcessEnv
}

/**
 * ELECTRON_RUN_AS_NODE is set because execPath is the Electron binary, which would otherwise
 * start a second copy of the app. stderr is inherited so a kill prints its message instead
 * of looking like a clean exit.
 */
export function armLastResortExit(deps: LastResortDeps, withinMs: number): void {
  const deadlineAt = deps.now() + withinMs
  const program = closerProgram(deps.pid, deadlineAt, withinMs, {
    image: win32.basename(deps.execPath),
    tasklist: win32.join(deps.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tasklist.exe'),
  })
  const closer = deps.spawn(deps.execPath, ['-e', program], {
    detached: true,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...deps.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  // Unref'd so the closer never keeps the app running.
  closer.unref()
}
