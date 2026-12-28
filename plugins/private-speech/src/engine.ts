/** One file of an engine, as it is downloaded. */
export interface EngineFile {
  name: string
  url: string
  bytes: number
  sha256: string
}
/** What a person downloads to use a part of this plugin. */
export interface Engine {
  /** Names its folder. A changed engine gets a new id, so the old one stays until the new one is checked. */
  id: string
  files: readonly [model: EngineFile, sound: EngineFile]
  /** A computer's memory in GB as it is sold: with less than `least` it can't run, below `easy` it is tight. */
  memory: { least: number; easy: number }
}

/** Our own release, never replaced or deleted: older versions of this plugin still point at it. */
const RELEASE =
  'https://github.com/brocrew/brocrew-plugin-private-speech/releases/download/engine-fihria-1.7b-q4'

/** fihrIA-ASR 1.7B by fihrIA, Apache 2.0, unchanged from its makers' revision 954aa95. */
export const FIHRIA: Engine = {
  id: 'fihria-1.7b-q4',
  files: [
    {
      name: 'model.gguf',
      url: `${RELEASE}/fihria-asr-1.7b-Q4_K_M.gguf`,
      bytes: 999_944_608,
      sha256: 'f7cd488acee8dc3379bf51dedae0e698a7388b44d94e3b327ed22fd839b3850e',
    },
    {
      name: 'sound.gguf',
      url: `${RELEASE}/mmproj-fihria-asr-1.7b-BF16.gguf`,
      bytes: 641_773_952,
      sha256: '63be5803069b43c290e03b78833e81c2343c75cde5969c6370b826a3341fd65a',
    },
  ],
  memory: { least: 8, easy: 16 },
}
