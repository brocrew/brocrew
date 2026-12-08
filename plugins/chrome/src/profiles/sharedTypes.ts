import type { ProcessIdentity } from './sharedLock.js'

export type CreatedBy = 'agent' | 'panel'
export interface ProfileRecord {
  /** Local capability-mode epoch; persisted with flags so failed registry writes cannot admit ABA. */
  authorizationEpoch?: string
  name: string
  /** Person-facing label only; name remains the immutable storage/tool key. */
  displayName?: string
  deleting?: boolean
  enabled: boolean
  allowExtensions: boolean
  allowSettings: boolean
  allowSync: boolean
  createdAt: string
  createdBy: CreatedBy
  description: string
  temporary: boolean
  /**
   * The person's switch for the BroCrew helper. off: never loaded until they turn it on.
   * turning-on: they pressed Turn on, which beats Chrome's older record of the switch until the
   * helper is running again.
   */
  helper: HelperSwitch
}
export type HelperSwitch = 'on' | 'off' | 'turning-on'
export interface SharedProfileAdmission {
  profile: ProfileRecord
  identity: string
  authorization: string
}
export interface SharedLeaseHandle {
  /** Pass confirmed only after fresh native proof for this browser's profile. */
  release(exit?: 'confirmed'): boolean | void
  releaseAfterExit?(signal: AbortSignal, exit?: 'confirmed'): Promise<boolean>
}
export interface SharedCloseTarget {
  dir: string
  owner: ProcessIdentity
  current(): boolean
  release(signal: AbortSignal): Promise<boolean>
}
export interface SharedProfileAccess {
  /** One synchronous registry read; the volume is observed once per device for the plugin's run. */
  admission(name: string): SharedProfileAdmission
  acquire(name: string): SharedLeaseHandle
  foreignCloseTarget(name: string): SharedCloseTarget | undefined
  /** The callback is synchronous; the reservation covers its entire filesystem operation. */
  withDiskAccess<T>(name: string, write: boolean, work: () => T): T
  identity(name: string): string
  authorization(name: string): string
  view(name: string): Record<string, unknown>
  observeViews(signal?: AbortSignal): Promise<SharedProfileAccess['view']>
  confirmation(name: string): string
  remove(name: string, confirmation: string): Promise<void>
  restoreName(name: string): string
}
