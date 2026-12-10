import { join } from 'node:path'

/**
 * The cache folders of developer tools agents often run, at each tool's default place. A tool the
 * person doesn't have has no folder, so the page doesn't list it.
 */
export function toolCacheFolders(
  home: string,
  platform: NodeJS.Platform,
  localAppData = join(home, 'AppData', 'Local'),
): { name: string; path: string }[] {
  if (platform === 'win32')
    return [
      { name: 'Android', path: join(localAppData, 'Android', 'Sdk') },
      { name: 'npm', path: join(localAppData, 'npm-cache') },
      { name: 'Playwright', path: join(localAppData, 'ms-playwright') },
      { name: 'pnpm', path: join(localAppData, 'pnpm', 'store') },
      { name: 'pip', path: join(localAppData, 'pip', 'Cache') },
    ]
  if (platform === 'darwin')
    return [
      { name: 'Android', path: join(home, 'Library', 'Android', 'sdk') },
      { name: 'npm', path: join(home, '.npm') },
      { name: 'Playwright', path: join(home, 'Library', 'Caches', 'ms-playwright') },
      { name: 'pnpm', path: join(home, 'Library', 'pnpm', 'store') },
      { name: 'pip', path: join(home, 'Library', 'Caches', 'pip') },
    ]
  return [
    { name: 'Android', path: join(home, 'Android', 'Sdk') },
    { name: 'npm', path: join(home, '.npm') },
    { name: 'Playwright', path: join(home, '.cache', 'ms-playwright') },
    { name: 'pnpm', path: join(home, '.local', 'share', 'pnpm', 'store') },
    { name: 'pip', path: join(home, '.cache', 'pip') },
  ]
}
