import fs from 'node:fs'
import path from 'node:path'

/** Failed-run fictional scratch logs, receipts and file sizes; never auth.json or launch.json.
 * Retain the artifact and print log tails for diagnosis. */
export function keepDiagnostics(root, out) {
  try {
    fs.mkdirSync(out, { recursive: true })
    const tree = []
    const keep = (file, name) => {
      const bytes = fs.readFileSync(file)
      const tail = bytes.subarray(Math.max(0, bytes.length - 256 * 1024))
      fs.writeFileSync(path.join(out, name), tail)
      // The renderer's once-a-second frame-gap lines would push everything else out.
      const lines = tail
        .toString('utf8')
        .split(/\r?\n/)
        .filter((line) => line && !/ frame-gap \d+ ms;/.test(line))
        .slice(-80)
      console.log(`----- ${name} (last ${lines.length} lines) -----`)
      for (const line of lines) console.log(line)
    }
    const missed = new Map()
    const walk = (folder, depth) => {
      let entries = []
      try {
        entries = fs.readdirSync(folder, { withFileTypes: true })
      } catch (error) {
        missed.set(error?.code ?? 'other', (missed.get(error?.code ?? 'other') ?? 0) + 1)
      }
      for (const entry of entries) {
        try {
          visit(folder, entry, depth)
        } catch (error) {
          missed.set(error?.code ?? 'other', (missed.get(error?.code ?? 'other') ?? 0) + 1)
        }
      }
    }
    const visit = (folder, entry, depth) => {
      {
        const file = path.join(folder, entry.name)
        const relative = path.relative(root, file)
        if (entry.isDirectory()) {
          tree.push(`${relative}${path.sep}`)
          if (
            depth < 8 &&
            !['node_modules', 'chrome-source-first', 'chrome-source-second', 'repo'].includes(
              entry.name,
            )
          )
            walk(file, depth + 1)
        } else {
          const size = fs.lstatSync(file).size
          tree.push(`${relative} ${size}`)
          const name = relative.replaceAll(path.sep, '__')
          if (/-app-\d+\.log$/.test(entry.name)) keep(file, name)
          else if (
            /\.json$/.test(entry.name) &&
            !['auth.json', 'launch.json'].includes(entry.name) &&
            size <= 64 * 1024 &&
            /^(g|bg|fg)\b/.test(relative)
          )
            keep(file, name)
        }
      }
    }
    walk(root, 0)
    fs.writeFileSync(path.join(out, 'tree.txt'), tree.join('\n') + '\n')
    if (missed.size)
      console.log(
        `----- diagnostics skipped entries: ${[...missed].map(([code, n]) => `${code} ${n}`).join(', ')} -----`,
      )
  } catch (error) {
    console.log(
      `----- diagnostics could not be kept in full: ${String(error?.code ?? 'other')} -----`,
    )
  }
}
/** Last Chrome card, page geometry and fixed error text; false/zero when unreadable. */
export async function observeCard(record) {
  try {
    const answer = await record.cdp.evaluate(
      `return await window.api.plugins.request({kind:'list'})`,
    )
    const card = answer?.ok ? answer.cards?.find((one) => one.id === 'chrome') : undefined
    const page = await record.cdp.evaluate(`
      const text = (cy) => document.querySelector('[data-cy="' + cy + '"]')?.textContent?.trim() ?? ''
      const section = document.querySelector('[data-cy="plugins-section"]')?.getBoundingClientRect()
      return {
        error: text('plugins-error'),
        startError: text('plugin-start-error'),
        width: innerWidth,
        height: innerHeight,
        scale: devicePixelRatio,
        sectionTop: section?.top ?? -1,
        sectionHeight: section?.height ?? -1,
      }`)
    console.log(
      `----- plugins error: ${JSON.stringify(page.error.slice(0, 200))}; start error: ${JSON.stringify(page.startError.slice(0, 200))} -----`,
    )
    const whole = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : 0)
    return {
      listed: Boolean(card),
      installed: card?.installed === true,
      running: card?.state === 'Running',
      unavailable: card?.state === 'Unavailable',
      errorShown: Boolean(page.error || page.startError),
      errorUnavailable: page.error === 'Plugin unavailable. Try again.',
      errorCannotStart: Boolean(page.startError),
      viewportWidth: whole(page.width),
      viewportHeight: whole(page.height),
      scalePercent: whole(page.scale * 100),
      sectionTop: whole(page.sectionTop),
      sectionHeight: whole(page.sectionHeight),
    }
  } catch {
    return {
      listed: false,
      installed: false,
      running: false,
      unavailable: false,
      errorShown: false,
      errorUnavailable: false,
      errorCannotStart: false,
      viewportWidth: 0,
      viewportHeight: 0,
      scalePercent: 0,
      sectionTop: 0,
      sectionHeight: 0,
    }
  }
}
