export interface LedgerCardReading {
  providerCardIsOpen(conversation: string, lifeSince: number): Promise<boolean>
}
