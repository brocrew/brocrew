/** Whether phone access is on, and the QR code and link a phone scans or opens while it is. */
export type PhoneAccessState =
  { readonly on: false } | { readonly on: true; readonly qr: string; readonly link: string }

/** Passed to the app window only where phone access exists; the preload offers the bridge then. */
export const PHONE_ACCESS_WINDOW_ARGUMENT = '--brocrew-phone-access'

export const PHONE_ACCESS_CHANNELS = {
  read: 'app:phone-access-read',
  start: 'app:phone-access-start',
  stop: 'app:phone-access-stop',
  changed: 'app:phone-access-changed',
  /** The View menu asks the window to show Settings, General. */
  show: 'app:phone-access-show',
} as const

export interface PhoneAccessClient {
  read(): Promise<PhoneAccessState>
  start(): Promise<PhoneAccessState>
  stop(): Promise<PhoneAccessState>
  onChanged(listener: (state: PhoneAccessState) => void): () => void
  onShow(listener: () => void): () => void
}
