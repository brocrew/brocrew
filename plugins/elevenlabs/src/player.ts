import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { join } from 'node:path'

interface Command {
  file: string
  args: string[]
  stdin?: string
}

// PowerShell otherwise searches every installed module first: 20 to 24 s on a hosted PC with 274.
const ownModules = '$env:PSModulePath = "$PSHOME\\Modules"'
const readInput =
  '$ErrorActionPreference = "Stop"; $inputText = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8).ReadToEnd()'
const speakScript = `
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $speaker.Speak($inputText) } finally { $speaker.Dispose() }
`
const playScript = `
Add-Type -AssemblyName PresentationCore
$media = New-Object System.Windows.Media.MediaPlayer
$dispatcher = $media.Dispatcher
$media.add_MediaEnded({ $dispatcher.InvokeShutdown() })
$media.add_MediaFailed({ $script:failed = $true; $dispatcher.InvokeShutdown() })
try {
  $media.Open([Uri]::new($inputText, [UriKind]::Absolute))
  $media.Play()
  [System.Windows.Threading.Dispatcher]::Run()
} finally { $media.Close() }
if ($script:failed) { exit 1 }
`

function run(command: Command, childEnv: NodeJS.ProcessEnv, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, {
      env: childEnv,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
      signal,
      // A player that is told to stop must stop, or the next message would wait for it for ever.
      killSignal: 'SIGKILL',
    })
    let failed = false
    child.once('error', () => (failed = true))
    child.stdin.on('error', () => (failed = true))
    child.once('close', (code) => {
      if (code === 0 && !failed) resolve()
      else reject(new Error('Audio command failed.'))
    })
    child.stdin.end(command.stdin, 'utf8')
  })
}

export function systemPlayer({
  platform = process.platform,
  windowsRoot = process.env.SystemRoot,
  execute = run,
  macSay = '/usr/bin/say',
  macPlay = '/usr/bin/afplay',
} = {}) {
  const windows = platform === 'win32'
  const powershell = windowsRoot
    ? join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : ''
  const builtIn = windows ? powershell : macSay
  const childEnv = windows ? { SystemRoot: windowsRoot, WINDIR: windowsRoot } : {}
  const powerCommand = (script: string, stdin: string): Command => ({
    file: powershell,
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-EncodedCommand',
      Buffer.from([ownModules, readInput, script].join('\n'), 'utf16le').toString('base64'),
    ],
    stdin,
  })

  return {
    introAvailable() {
      if (platform !== 'darwin' && !windows) return false
      try {
        accessSync(builtIn, constants.X_OK)
        return true
      } catch {
        return false
      }
    },
    intro(text: string, signal: AbortSignal) {
      const command = windows
        ? powerCommand(speakScript, text)
        : { file: macSay, args: ['-f', '-'], stdin: text }
      return execute(command, childEnv, signal)
    },
    play(file: string, signal: AbortSignal) {
      if (platform !== 'darwin' && !windows) return Promise.reject(new Error('No audio player.'))
      return execute(
        windows ? powerCommand(playScript, file) : { file: macPlay, args: [file] },
        childEnv,
        signal,
      )
    },
  }
}
