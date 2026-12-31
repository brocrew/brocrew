// Prepares a hosted Windows or Linux machine: own user folder, made-up login service, Claude Code as it is
// except that it says whose login it is as the walk wants it said. usage: node setup.mjs <work folder>
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { join } from 'node:path'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') { console.error('Hosted machines only.'); process.exit(2) }
const work = process.argv[2], home = join(work, 'home'), side = join(work, 'standin'), windows = process.platform === 'win32'
for (const one of ['.local/bin', 'real', '.claude', 'tmp', '.config', 'AppData/Roaming', 'AppData/Local']) fs.mkdirSync(join(home, one), { recursive: true })
fs.mkdirSync(side, { recursive: true })
const real = join(home, 'real', windows ? 'claude.exe' : 'claude'), bin = join(home, '.local', 'bin')
fs.copyFileSync(process.env.CLAUDE_EXE, real); fs.chmodSync(real, 0o755)
fs.writeFileSync(join(side, 'whose.log'), ''); fs.writeFileSync(join(side, 'standin.log'), '')
if (windows) {
  // Windows starts only an .exe, so the one that answers "whose" is a small program of its own.
  const at = (path) => `@"${path}"`
  fs.writeFileSync(join(work, 'whose.cs'), `
using System; using System.Diagnostics; using System.IO; using System.Text; using System.Threading; using System.Runtime.InteropServices;
class Whose {
  [DllImport("kernel32.dll")] static extern IntPtr GetCommandLineW();
  static string Side(string name, string or) { try { return File.ReadAllText(Path.Combine(${at(side)}, name)).Trim(); } catch { return or; } }
  static void Log(string words) { for (int n = 0; n < 20; n++) try { File.AppendAllText(Path.Combine(${at(side)}, "whose.log"), DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ") + " " + words + "\\n"); return; } catch { Thread.Sleep(30); } }
  static int Main(string[] args) {
    if (string.Join(" ", args).Contains("auth status")) {
      string w = Side("whose", "a"); Log("ASKED WHOSE: " + w);
      Thread.Sleep(1000 * int.Parse(Side("whose-wait", "0")));
      Log("SAID WHOSE: " + w);
      string who = w == "none" ? "" : ",\\"email\\":\\"" + (w == "a-bare" ? "a" : w == "bare" ? "b" : w) + "@example.invalid\\"";
      if (w == "a" || w == "b") who += ",\\"orgId\\":\\"made-up-org-" + w + "\\"";
      Console.Write("{\\"loggedIn\\":true,\\"authMethod\\":\\"claude.ai\\",\\"apiProvider\\":\\"firstParty\\"" + who + "}");
      return 0;
    }
    // Everything after this program's own name goes on exactly as it came.
    string line = Marshal.PtrToStringUni(GetCommandLineW()); int end = line[0] == '"' ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    var p = Process.Start(new ProcessStartInfo(${at(real)}, end < 0 ? "" : line.Substring(end).TrimStart()) { UseShellExecute = false });
    p.WaitForExit(); return p.ExitCode;
  }
}`)
  execFileSync('C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe', ['/nologo', '/optimize', `/out:${join(bin, 'claude.exe')}`, join(work, 'whose.cs')], { stdio: 'inherit' })
} else {
  fs.writeFileSync(join(bin, 'claude'), `#!/bin/bash
case "$*" in *"auth status"*)
  W=$(cat "${side}/whose" 2>/dev/null || echo a); echo "$(date -u +%FT%TZ) ASKED WHOSE: $W" >> "${side}/whose.log"
  sleep "$(cat "${side}/whose-wait" 2>/dev/null || echo 0)"; echo "$(date -u +%FT%TZ) SAID WHOSE: $W" >> "${side}/whose.log"
  case $W in a-bare) E=a;; bare) E=b;; *) E=$W;; esac
  O=; [ "$W" = none ] || O=",\\"email\\":\\"$E@example.invalid\\""; case $W in a|b) O="$O,\\"orgId\\":\\"made-up-org-$W\\"";; esac
  echo "{\\"loggedIn\\":true,\\"authMethod\\":\\"claude.ai\\",\\"apiProvider\\":\\"firstParty\\"$O}"; exit 0;;
esac
exec "${real}" "$@"
`, { mode: 0o755 })
}
// A made-up certificate for the provider's names, trusted only by what this walk starts.
const openssl = (...args) => execFileSync('openssl', args, { cwd: side, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
fs.writeFileSync(join(side, 'ext.cnf'), 'subjectAltName=DNS:api.anthropic.com,DNS:platform.claude.com,DNS:console.anthropic.com\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n')
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Made-up walk CA')
openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=api.anthropic.com')
openssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'ext.cnf', '-out', 'leaf.pem')
for (const one of ['ca.key', 'leaf.csr', 'ext.cnf']) fs.rmSync(join(side, one))
// It answers for itself before the app is started.
fs.writeFileSync(join(side, 'whose'), 'b')
const says = execFileSync(join(bin, windows ? 'claude.exe' : 'claude'), ['--setting-sources=', 'auth', 'status', '--json'], { encoding: 'utf8' })
if (JSON.parse(says).email !== 'b@example.invalid') throw new Error(`the program that says whose it is says ${says}`)
console.log('Claude Code here:', execFileSync(join(bin, windows ? 'claude.exe' : 'claude'), ['--version'], { encoding: 'utf8' }).trim())
