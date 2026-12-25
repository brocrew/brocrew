// A command that writes a mark every second and starts another that does, which starts a third: node beat.mjs <name> <seconds> [own]. With `own` it starts itself detached and leaves. A test aid.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [name, seconds = '900', how = ''] = process.argv.slice(2), beats = join(process.cwd(), 'beats'), root = name.split('~')[0]
const again = (called, detached = false) => spawn(process.execPath, [process.argv[1], called, seconds], { detached, stdio: 'ignore', windowsHide: true })
if (how === 'own') { again(name, true).unref(); setTimeout(() => process.exit(0), 300) }
else {
  mkdirSync(beats, { recursive: true }); if (!/~grandchild$/.test(name)) again(name === root ? `${root}~child` : `${root}~grandchild`)
  let i = 0; const beat = () => { if (i++ >= Number(seconds) || existsSync(join(beats, `${root}.stop`))) { writeFileSync(join(beats, `${name}.ended`), 'ended'); process.exit(0) } writeFileSync(join(beats, name), String(Date.now())) }
  beat(); setInterval(beat, 1000)
}
