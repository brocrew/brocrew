import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** llama.cpp b13735. Its license stands beside this file. */
export const LLAMA_COMMIT = 'fd36a77cf9f29abaabf0ab43dbd0667110077e15'
const OPTIONS = [
  'CMAKE_BUILD_TYPE=Release',
  'BUILD_SHARED_LIBS=OFF',
  // Runs on other computers than the one that builds it.
  'GGML_NATIVE=OFF',
  'CMAKE_OSX_DEPLOYMENT_TARGET=14.0',
  // On Windows it brings its own runtime, so nothing has to be installed.
  'CMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded',
  // Would need a Microsoft file that Windows doesn't bring.
  'GGML_OPENMP=OFF',
  // It never opens a secure connection, and has no page of its own.
  'LLAMA_OPENSSL=OFF',
  'LLAMA_BUILD_UI=OFF',
  'LLAMA_USE_PREBUILT_UI=OFF',
  'LLAMA_BUILD_TESTS=OFF',
  'LLAMA_BUILD_EXAMPLES=OFF',
]

/** Builds the program that runs the engines, for the system this runs on, into `out`. */
export function buildEngineProgram(work, out) {
  const source = path.join(work, 'llama.cpp')
  const build = path.join(work, 'build')
  const run = (command, args, cwd = work) => execFileSync(command, args, { cwd, stdio: 'inherit' })
  // Fails on a folder used before, where changed sources could be left.
  fs.mkdirSync(work, { recursive: true })
  fs.mkdirSync(source)
  run('git', ['init', '--quiet'], source)
  const from = 'https://github.com/ggml-org/llama.cpp.git'
  run('git', ['fetch', '--quiet', '--depth', '1', from, LLAMA_COMMIT], source)
  run('git', ['-c', 'core.autocrlf=false', 'checkout', '--quiet', 'FETCH_HEAD'], source)
  run('cmake', ['-S', source, '-B', build, ...OPTIONS.map((option) => `-D${option}`)])
  // As many as there are cores: more compilers than cores use up the memory of a hosted machine.
  run('cmake', [
    '--build',
    build,
    '--config',
    'Release',
    '--target',
    'llama-server',
    '-j',
    String(os.availableParallelism()),
  ])
  const name = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
  const made = [path.join(build, 'bin', name), path.join(build, 'bin/Release', name)]
  fs.copyFileSync(made.find((file) => fs.existsSync(file)) ?? made[0], out)
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  buildEngineProgram(path.resolve(process.argv[2]), path.resolve(process.argv[3]))
