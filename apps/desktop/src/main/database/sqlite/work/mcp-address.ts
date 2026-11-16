export function mcpAddressKey(url: string): string {
  try {
    const at = new URL(url.trim())
    const host =
      at.hostname === 'localhost' || at.hostname === '[::1]' || /^127\./u.test(at.hostname)
        ? 'loopback'
        : at.hostname
    const port = at.port !== '' ? at.port : at.protocol === 'https:' ? '443' : '80'
    return `${at.protocol}//${host}:${port}${at.pathname}${at.search}`
  } catch {
    return url
  }
}
