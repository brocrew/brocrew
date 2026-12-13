/** Milliseconds since 1970 as a Windows FILETIME (100 ns since 1601). */
export function fileTimeOf(ms: number): bigint {
  return (BigInt(Math.trunc(ms)) + 11_644_473_600_000n) * 10_000n
}

/** PowerShell for ending a process whose creation time still matches the table reading. */
export function endWindowsProcessScript(
  target: string,
  born: string,
  { ended, replaced }: { ended?: string; replaced?: string } = {},
): string {
  const difference = `[Math]::Abs(${target}.StartTime.ToFileTimeUtc() - ${born})`
  const after = ended === undefined ? '' : `; ${ended}`
  const otherwise = replaced === undefined ? '' : ` else { ${replaced} }`
  return `if (${difference} -lt 10) { ${target}.Kill()${after} }${otherwise}`
}
