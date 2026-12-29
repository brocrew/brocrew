/** Whether what an agent names is an address, of any kind, and not a path. */
export const isAddress = (target: string): boolean => /^[a-z][a-z\d+.-]+:\/\//i.test(target)

/** Names a machine has for itself, which lead nowhere from another one. */
const ITSELF = /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\])$/

/** An address the person's browser can open, in its full spelling, or why it is not one. */
export function linkOf(
  target: string,
  fromAServer: boolean,
): { readonly path: string; readonly name: string } | { readonly why: string } {
  if (!/^https?:/i.test(target))
    return {
      why: 'Only addresses that start with http or https can be shown, so nothing was shown. For a file or folder, give its path.',
    }
  if (!URL.canParse(target))
    return {
      why: `${target} is not a complete web address, so nothing was shown. Give the full address.`,
    }
  const { href, host, hostname } = new URL(target)
  return fromAServer && ITSELF.test(hostname)
    ? {
        why: `${target} only works on the server, so nothing was shown. Show an address the person can open, or the file itself.`,
      }
    : { path: href, name: host }
}
