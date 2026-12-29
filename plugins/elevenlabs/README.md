# ElevenLabs speech for BroCrew

In **Settings → Plugins → ElevenLabs**, save an ElevenLabs API key with access to the voice list and text-to-speech, and to Speech to Text for dictation. Saving the key checks it at once, and **Check key** checks it again; both show whether it works and, when the key may read the account, the plan and characters used. A refusal names the missing key permission (`text_to_speech`, `voices_read`, `user_read`, `speech_to_text`) as ElevenLabs reports it. The key is stored in the plugin’s private data and the page shows only its status. Replace or remove it there.

An agent calls `list_voices` and chooses a free voice with `choose_voice`. The plugin remembers that choice by agent profile across conversations and restarts. A voice no agent uses comes first; when none is left, an agent may share one of the voices the fewest agents use. `list_voices` shows how many agents use each voice. An agent can also choose its speaking speed (0.7 to 1.2, ElevenLabs’ range) with `choose_voice`; it is kept with the voice and shown in Settings. Removing the assignment in Settings frees it. If a saved voice becomes unavailable, the agent can choose another.

`speak` sends the text to ElevenLabs and answers when the message has been played to its end on the computer, or says why it was not: ElevenLabs refused, or the computer’s player failed or did not finish in time. So an agent can tell the person what really happened without asking again. Calls are played one at a time in arrival order, even when synthesis finishes out of order, and a call behind others waits for them. Stopping an agent, quitting BroCrew or uninstalling the plugin cuts the call off before the plugin can answer: a waiting message is dropped, one that is playing is stopped (on quitting, a waiting one can start for a moment before it is stopped too), and the agent is told only that the call was cut off, which confirms nothing about playback. “Played” means the computer’s player finished without an error; it cannot tell whether anyone heard it. Speech uses ElevenLabs credits.

With an app that offers it, the person can choose ElevenLabs for dictation in the menu at the microphone. After Stop, the app hands the plugin the recording, which goes to ElevenLabs’ [speech-to-text](https://elevenlabs.io/docs/api-reference/speech-to-text/convert) and comes back as text. ElevenLabs keeps recordings and text by default, and dictation uses its credits. A failure is told in one sentence. With an app that offers it, agents can have a recording transcribed the same way: voice messages, sound files and the sound of videos, up to what ElevenLabs takes. A transcription that has no answer after an hour is given up.

With an app that offers it, the person can press **Read aloud** on an answer. The plugin reads it in the voice of the agent who wrote it, or in the computer’s own when that agent has none, in the same line as agents’ speech. A long answer is made in parts as it plays, and nothing further is made after a stop. Code and tables are left out by the app.

The optional spoken intro uses your computer’s built-in voice before each message. Use `{agent-name}` and `{agent-slug}` in its template. If the built-in voice is missing or fails, the message is still played and the answer says the intro was not.

The package requires BroCrew’s `caller-identity-v1` and `contributions-v1` host features. Both macOS arm64 and Windows x64 packages can be built from the same source. Native Windows MP3 playback, the built-in voices, and live ElevenLabs have yet to be tested.

The API requests use the [voice list](https://elevenlabs.io/docs/api-reference/voices/search) and [text-to-speech](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) endpoints.

## Build and test

Use Node 22 or newer. From the repository root, install the plugin’s dependencies with `npm ci --prefix plugins/elevenlabs --ignore-scripts`. Build each package with `BROCREW_PLUGIN_SOURCE_COMMIT=$(git rev-parse HEAD) node plugins/elevenlabs/build.mjs /absolute/fresh/output darwin-arm64` or `win32-x64`, using a fresh output directory each time.

The offline suite runs from the repository root with `pnpm exec vitest run --config plugins/elevenlabs/vitest.config.ts`.
