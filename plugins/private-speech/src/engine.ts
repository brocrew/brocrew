/** One file of an engine, as it is downloaded. */
export interface EngineFile {
  name: string
  url: string
  bytes: number
  sha256: string
}
/** What a person downloads to use a part of this plugin. */
export interface Engine {
  /** Names its folder. */
  id: string
  /** What its program is started with, besides the two files. */
  options: readonly string[]
  files: readonly [model: EngineFile, sound: EngineFile]
}

/** Our own release, never replaced or deleted: older versions of this plugin still point at it. */
const RELEASES = 'https://github.com/brocrew/brocrew-plugin-private-speech/releases/download'

/** fihrIA-ASR 1.7B by fihrIA, Apache 2.0, unchanged from its makers' revision 954aa95. */
export const FIHRIA: Engine = {
  id: 'fihria-1.7b-q4',
  // With its marks, so that what it says about the text can be told from the text.
  options: ['--jinja', '-c', '8192', '--special'],
  files: [
    {
      name: 'model.gguf',
      url: `${RELEASES}/engine-fihria-1.7b-q4/fihria-asr-1.7b-Q4_K_M.gguf`,
      bytes: 999_944_608,
      sha256: 'f7cd488acee8dc3379bf51dedae0e698a7388b44d94e3b327ed22fd839b3850e',
    },
    {
      name: 'sound.gguf',
      url: `${RELEASES}/engine-fihria-1.7b-q4/mmproj-fihria-asr-1.7b-BF16.gguf`,
      bytes: 641_773_952,
      sha256: '63be5803069b43c290e03b78833e81c2343c75cde5969c6370b826a3341fd65a',
    },
  ],
}

/** VoxCPM2 by OpenBMB, Apache 2.0, as llama.cpp's makers converted it, unchanged from their revision 7ea3060. */
export const VOXCPM2: Engine = {
  id: 'voxcpm2-q8',
  options: ['-c', '4096'],
  files: [
    {
      name: 'model.gguf',
      url: `${RELEASES}/engine-voxcpm2-q8/VoxCPM2-Q8_0.gguf`,
      bytes: 1_565_764_064,
      sha256: 'b09cd3afab454f23922632fd474aa0d5d667e128e8bf36e81e77ec7e71fac64b',
    },
    {
      name: 'sound.gguf',
      url: `${RELEASES}/engine-voxcpm2-q8/mmproj-VoxCPM2-BF16.gguf`,
      bytes: 2_007_741_504,
      sha256: '2d0be367461d11e12a8544487491936a8f1d61d70d5313bb25dd50a4693be2ee',
    },
  ],
}
