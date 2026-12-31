/** A plugin that listens or speaks, by the name and the sentence it brings itself. */
export interface SpeechPlugin {
  readonly id: string
  readonly name: string
  /** What happens to what it is given, in the plugin's words. */
  readonly note: string
  /** Why this capability is unavailable in this workspace. */
  readonly unavailable?: string
  /** The plugin explicitly reported that this capability is ready. */
  readonly ready?: true
}
/** Who does it on this computer: this computer itself, or a plugin a person chose. */
export interface SpeechChoice {
  /** The plugin a person chose, or null for this computer's own way, where it has one. */
  readonly chosen: SpeechPlugin | null
  /** The installed plugins declaring this capability, or null while unknown. */
  readonly plugins: readonly SpeechPlugin[] | null
}
