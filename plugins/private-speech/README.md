# Private Speech for BroCrew

Turns recordings into text on the person’s own computer. The engine is [fihrIA-ASR 1.7B](https://huggingface.co/fihriaLab/fihrIA-ASR-1.7B-GGUF) (Apache 2.0), made for Darija mixed with French and English.

In **Settings → Plugins → Private Speech**, the person downloads the engine once, 1.6 GB. Nothing is fetched before they press the button. A broken-off download goes on where it stopped. Each file is checked before it is used, and a damaged one is deleted and can be downloaded again. Deleting the download, or uninstalling the plugin, removes all of it.

## What leaves the computer

Only the download, which comes from this plugin’s own release page. Recordings, text and what the person does stay on the computer. On a Mac the engine runs behind a wall that lets it answer this plugin and reach nothing else. On Windows it is started without any address to reach, but there is no such wall.

## How it works

- `src/download.ts` brings the engine and keeps it.
- `src/program.ts` runs it in a process of its own. It starts once right after the download, because the very first start on a computer takes about 17 seconds. Later it starts with the first recording, stays for five minutes after the last, and ends when the plugin does, however that happens.
- `src/recording.ts` reads the recording: WebM, Ogg and 16 kHz WAV everywhere, on a Mac also whatever macOS can play.
- `src/pieces.ts` cuts it at quiet places into pieces of 12 to 25 seconds. Recordings take turns piece by piece, so a long one doesn’t hold up a short one.

The plugin follows [the page about dictation](../../docs/plugins/dictation.md) and brings no tools for agents. They use the app’s own.

On an M1 Max, 85 seconds of speech took 3.7 seconds, and the engine held about 1.9 GB of memory besides its file of 1 GB. In public recordings read aloud it got 7 of 100 words wrong in English and 12 in French (100 clips each). Now and then it writes a few words of plain French or English in Darija. On a hosted Windows machine without a graphics chip, 85 seconds took 59 seconds and the engine held 3.4 GB. It is weak on short sound. `src/pieces.ts` adds silence around a short answer, which helps: spoken alone, 13 of 34 became a long made-up sentence without it. With it, 1 of those 34 did, and 7 of 56 others, some spoken fast. A lone “No” or “Non” is often wrong. The engine in full precision (2.2 GB more) did somewhat better; told which language it hears, it got all of 40 English ones right. Silence gives an empty text, and quiet speech is heard. It has not been run on a Mac with 8 GB yet.

## Build and test

Use Node 22 or newer, and CMake with a C++ compiler for the engine’s program. It is llama.cpp, unchanged, at a fixed commit.

```sh
npm ci --prefix plugins/private-speech --ignore-scripts
node plugins/private-speech/program/build.mjs /absolute/work/folder /absolute/speech-engine
BROCREW_ENGINE_PROGRAM=/absolute/speech-engine BROCREW_PLUGIN_SOURCE_COMMIT=$(git rev-parse HEAD) \
  node plugins/private-speech/build.mjs /absolute/fresh/output darwin-arm64
```

The tests run from the repository root with `pnpm exec vitest run --config plugins/private-speech/vitest.config.ts`. They use a stand-in for the engine and recordings of a computer voice.
