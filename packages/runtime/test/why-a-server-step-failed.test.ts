import { expect, it } from 'vitest'
import { NOT_THIS_LINUX, serverStepFailed } from '../src/index'

const FULL = "The server's disk is full. Free some space, then check again."
const OFFLINE = "The server couldn't download what it needs. Check its internet connection."
const STOPPED = "The download on the server didn't finish. Check again."
const NOT_ALLOWED =
  "The server's account can't write in its home folder. Allow it, then check again."
const NO_SYSTEMD = "BroCrew needs systemd, which isn't running for this account on the server."
const OTHERWISE = "Couldn't do it on the server."

/** Each as a real server printed it. */
it.each([
  ['tar: bin/node: Wrote only 512 of 10240 bytes: No space left on device', FULL],
  ['curl: (6) Could not resolve host: nodejs.org', OFFLINE],
  [
    "curl: (7) Failed to connect to nodejs.org port 443 after 1 ms: Couldn't connect to server",
    OFFLINE,
  ],
  ['curl: (18) transfer closed with 28311552 bytes remaining to read', STOPPED],
  ['curl: (28) Operation too slow. Less than 1 bytes/sec transferred the last 60 seconds', STOPPED],
  ['curl: (28) Connection timed out after 120002 milliseconds', STOPPED],
  ['curl: (56) Recv failure: Connection reset by peer', STOPPED],
  ['curl: (92) HTTP/2 stream 1 was not closed cleanly: INTERNAL_ERROR (err 2)', STOPPED],
  ['npm error code ECONNRESET\nnpm error network aborted', STOPPED],
  ['npm error code EAI_AGAIN\nnpm error A complete log of this run can be found in: …', OFFLINE],
  ['mkdir: cannot create directory ‘/home/me/.brocrew’: Permission denied', NOT_ALLOWED],
  [
    'npm error code EACCES\nnpm error syscall mkdir\nnpm error path /home/me/.brocrew/npm-cache',
    NOT_ALLOWED,
  ],
  [
    "/home/me/.brocrew/node/.download.a/bin/node: /lib64/libm.so.6: version `GLIBC_2.27' not found",
    NOT_THIS_LINUX,
  ],
  ['sh: /home/me/.brocrew/node/.download.a/bin/node: not found', NOT_THIS_LINUX],
  ["EACCES: permission denied, open '/home/me/.brocrew/codex/1.0.0.lock'", NOT_ALLOWED],
  ['sh: 11: curl: not found', 'Install curl on the server, then check again.'],
  ['sh: line 11: curl: command not found', 'Install curl on the server, then check again.'],
  ['sh: systemctl: not found', NO_SYSTEMD],
  ['Failed to connect to bus: No medium found', NO_SYSTEMD],
  ['Failed to get D-Bus connection: Operation not permitted', NO_SYSTEMD],
])('names the cause of %j', (output, reason) => {
  expect(serverStepFailed(output, OTHERWISE)).toEqual({
    state: 'cannot-connect',
    reason,
    printed: output,
  })
})

it.each([
  'curl: (22) The requested URL returned error: 404',
  'curl: (23) Failure writing output to destination',
  'bwrap: setting up uid map: Permission denied',
  'sh: 23: /home/me/.brocrew/node/.download.a/bin/node: Permission denied',
  'connect EACCES 192.0.2.7:443',
  'npm error code EACCES\nnpm error syscall connect',
  'Killed',
  'Download failed',
  '',
])('guesses nothing from %j', (output) => {
  const failed = serverStepFailed(output, OTHERWISE)
  expect(failed.reason).toBe(OTHERWISE)
  expect(failed.printed).toBe(output === '' ? undefined : output)
})
