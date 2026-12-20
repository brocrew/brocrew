# ElevenLabs speech for BroCrew

In **Settings → Plugins → ElevenLabs**, save an ElevenLabs API key with access to the voice list and text-to-speech. Saving the key checks it at once, and **Check key** checks it again; both show whether it works and, when the key may read the account, the plan and characters used. A refusal names the missing key permission (`text_to_speech`, `voices_read`, `user_read`) as ElevenLabs reports it. The key is stored in the plugin’s private data and the page shows only its status. Replace or remove it there.

An agent calls `list_voices` and chooses a free voice with `choose_voice`. The plugin remembers that choice by agent profile across conversations and restarts. A voice no agent uses comes first; when none is left, an agent may share one of the voices the fewest agents use. `list_voices` shows how many agents use each voice. An agent can also choose its speaking speed (0.7 to 1.2, ElevenLabs’ range) with `choose_voice`; it is kept with the voice and shown in Settings. Removing the assignment in Settings frees it. If a saved voice becomes unavailable, the agent can choose another.

`speak` sends the text to ElevenLabs and reports the voice ID, that ElevenLabs made the speech, and where it is in the local playback queue. Calls are played in arrival order, even when synthesis finishes out of order. Speech uses ElevenLabs credits. Restarting the plugin clears the queue.

The optional spoken intro uses your computer’s built-in voice before each message. Use `{agent-name}` and `{agent-slug}` in its template. If the plugin can tell that the built-in speech command is missing when the call arrives, the reply says the intro was skipped. Playback and intro failures after the reply are logged. An intro failure still allows the message to play.

The package requires BroCrew’s `caller-identity-v1` and `contributions-v1` host features. Both macOS arm64 and Windows x64 packages can be built from the same source. Native Windows MP3 playback, the built-in voices, and live ElevenLabs have yet to be tested.

The API requests use the [voice list](https://elevenlabs.io/docs/api-reference/voices/search) and [text-to-speech](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) endpoints.

## Build and test

Use Node 22 or newer. From the repository root, install the plugin’s dependencies with `npm ci --prefix plugins/elevenlabs --ignore-scripts`. Build each package with `BROCREW_PLUGIN_SOURCE_COMMIT=$(git rev-parse HEAD) node plugins/elevenlabs/build.mjs /absolute/fresh/output darwin-arm64` or `win32-x64`, using a fresh output directory each time.

The offline suite runs from the repository root with `pnpm exec vitest run --config plugins/elevenlabs/vitest.config.ts`.
