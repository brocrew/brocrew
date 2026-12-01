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
  release(): boolean | void
}
/** One tool call's volume observations, per device. Created per call; never shared. */
export type CallVolumes = Map<string, string | undefined>
export interface SharedProfileAccess {
  /** One synchronous registry/native observation; every call starts fresh. */
  admission(name: string): SharedProfileAdmission
  acquire(name: string): SharedLeaseHandle
  /** The callback is synchronous; the reservation covers its entire filesystem operation. */
  withDiskAccess<T>(name: string, write: boolean, work: () => T): T
  /** With `seen`, the volumes this fresh observation saw are kept for the same call's rechecks. */
  identity(name: string, seen?: CallVolumes): string
  /** identity() later in one call: reuses the volumes that call's own fresh identity() saw. */
  recheckIdentity(name: string, seen: CallVolumes): string
  authorization(name: string): string
  view(name: string): Record<string, unknown>
  confirmation(name: string): string
  remove(name: string, confirmation: string): void
  restoreName(name: string): string
}
