import type { ApiKeyStatus } from '../../../shared/runtime-ipc'

/** A key is saved and can't be used. */
export function keyCantBeRead(status: ApiKeyStatus | null | undefined): boolean {
  return status?.set === true && !status.inUse
}

/**
 * What the app says of a saved key it can't read: main's own sentence where it gave one, else the
 * card's. This describes only API-key connections; choosing a sign-in connection is explicit.
 */
export function unreadableKeySays(
  status: ApiKeyStatus,
  _name: string,
  loginBehindTheKey: boolean,
): string {
  if (status.unreadableReason !== undefined) return status.unreadableReason
  return loginBehindTheKey
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
    ? 'Can’t read the saved key. Save it again or remove it to use sign-in.'
    : 'Can’t read the saved key. Save it again.'
=======
    ? "Saved key can't be read. Save it again or choose a sign-in connection for a new conversation."
    : "Saved key can't be read. Save it again."
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
}
