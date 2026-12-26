/**
 * What each tool does, in the words a person reads when an agent has to ask: "BroBot wants to …".
 * They have to be true for every call of the tool; what exactly is asked stands below them.
 */
export const WANTS_TO: Readonly<Record<string, string>> = {
  list_voices: 'see the ElevenLabs voices',
  choose_voice: 'choose its ElevenLabs voice',
  speak: 'speak aloud with ElevenLabs',
}
