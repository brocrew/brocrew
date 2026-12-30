// What a model does when it follows the pack's own steps, one call for each request. It knows nothing beforehand:
// the pack's place comes from the person's message, the skills folder from BroCrew's instructions, and everything
// else from what the pack's files say when they are read.
const front = (text) => { const [, top, rest] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text) ?? [null, '', text]; return { name: /^name: *(.+)$/m.exec(top)?.[1].trim(), rest: rest.trim() } }
const q = (s) => `'${s.replaceAll("'", "''")}'`
/** @returns {['run', string] | ['call', string, object] | ['say', string]} */
export function loadStep({ mode, text, told, results, powershell, namesOffered }) {
  const [, kind, quoted] = /^- (file|folder): ("(?:[^"\\]|\\.)*")/m.exec(text) ?? []
  // The pack's third step: the folder BroCrew names, or `skills` beside `provider-homes`.
  const own = /Your working directory is `([^`]+)`/.exec(told)?.[1] ?? '', beside = own.search(/[\\/]provider-homes[\\/]/)
  const skills = /Shared skills: (.+?)\. Add or edit/.exec(told)?.[1] ?? (beside > 0 ? own.slice(0, beside + 1) + 'skills' : undefined)
  if (!quoted) return ['say', 'STAND-IN: no pack was attached.']
  if (!skills) return ['say', 'STAND-IN: BroCrew named no shared skills folder.']
  const pack = JSON.parse(quoted)
  if (results.length === 0) return ['run', powershell
    ? `New-Item -ItemType Directory -Force pack | Out-Null; ${kind === 'file' ? `Expand-Archive -Force -LiteralPath ${q(pack)} -DestinationPath pack` : `Copy-Item -Recurse -Force ${q(pack)} pack`}; Get-ChildItem pack -Recurse -File | Sort-Object FullName | ForEach-Object { ''; '=== ' + $_.FullName; if ($_.Extension -in '.md', '.json') { [IO.File]::ReadAllText($_.FullName) } }`
    : `mkdir -p pack && ${kind === 'file' ? `{ unzip -qo "${pack}" -d pack 2>/dev/null || powershell.exe -NoProfile -Command "Expand-Archive -Force -LiteralPath '${pack}' -DestinationPath pack"; }` : `cp -R "${pack}" pack/`} && find "$(cd pack && (pwd -W 2>/dev/null || pwd))" -type f | sort | while read -r f; do printf '\\n=== %s\\n' "$f"; case "$f" in *.md|*.json) cat "$f";; esac; done`]
  const files = results[0].replaceAll('\r\n', '\n').split(/^=== /m).slice(1).map((part) => { const cut = part.indexOf('\n'); return { path: part.slice(0, cut).trim(), body: part.slice(cut + 1).replace(/\n+$/, '\n') } }).map((f) => ({ ...f, at: f.path.replaceAll('\\', '/') }))
  const card = files.find((f) => f.at.endsWith('/pack.md')); if (!card) return ['say', `STAND-IN: no pack.md in it. ${results[0].slice(0, 200)}`]
  const root = card.at.slice(0, -'pack.md'.length), under = (d) => files.filter((f) => f.at.startsWith(root + d))
  const steps = [['run', mode === 'hasty' ? `cp -R pack/*/skills/* "${skills}/" && ls "${skills}"` : powershell
    ? `Get-ChildItem pack\\*\\skills\\* -Directory | Where-Object { -not (Test-Path (Join-Path ${q(skills)} $_.Name)) } | Copy-Item -Destination ${q(skills)} -Recurse; (Get-ChildItem ${q(skills)} -Directory).Name -join ' '`
    : `for s in pack/*/skills/*/; do [ -e "${skills}/$(basename "$s")" ] || [ -e "${skills}-off/$(basename "$s")" ] || cp -R "\${s%/}" "${skills}/"; done; ls "${skills}"`]]
  for (const f of under('agents/')) { const { name, rest } = front(f.body); steps.push(['call', 'create_agent', { profile_slug: f.at.split('/').at(-1).replace(/\.md$/, ''), rules: rest, ...(namesOffered && name ? { display_name: name } : {}) }]) }
  const theme = under('theme/').find((f) => f.at.endsWith('theme.json'))
  if (theme) steps.push(['call', 'save_theme', { theme: JSON.parse(theme.body), assets: under('theme/assets/').map((f) => ({ name: f.at.slice((root + 'theme/').length), path: f.path })), activate: true, ...(mode === 'hasty' ? { replace: true } : {}) }])
  if (theme && mode === 'in-use') steps.push(['call', 'set_theme', { id: JSON.parse(theme.body).id }])
  for (const [, name, url, reaches] of card.body.matchAll(/^- `([^`]+)`: (\S+?)\. (.+)$/gm)) steps.push(['call', 'request_mcp_server', { name, url, reaches }])
  const list = (h) => (new RegExp(`^## ${h}\\n+([\\s\\S]*?)(?=\\n## |$(?![\\s\\S]))`, 'm').exec(card.body)?.[1] ?? '').trim()
  return steps[results.length - 1] ?? ['say', `The pack is loaded. Here now: ${under('agents/').map((f) => f.at.split('/').at(-1).replace(/\.md$/, '')).join(', ')}.\n\nNobody is working yet. You pick a model when you first write to an agent.\n\n**Waiting for your yes**\n\n${list('Tools')}\n\n**To install in Settings, Plugins**\n\n${list('Plugins')}\n\n**To begin with**\n\n${list('First conversations')}`]
}
