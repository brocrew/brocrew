import type { GivenPolicy as PortablePolicy } from '@brobot2/runtime/provider-module'
import type { DesktopProviderValues } from './desktop-values'
export type GivenPolicy = PortablePolicy<DesktopProviderValues>

/** BroCrew's and each granted server's tools among names an adapter reports as `mcp__…`. */
export function mcpNamesOfEach(
  server: string,
  published: readonly string[] | null,
  externalServers: readonly string[],
): Pick<ReturnType<GivenPolicy['toolNames']>, 'published' | 'external'> {
  return {
    published: published?.filter((name) => name.startsWith(`mcp__${server}__`)) ?? null,
    external: externalServers.map((name) => {
      const prefix = `mcp__${name}__`
      return {
        name,
        tools:
          published
            ?.filter((tool) => tool.startsWith(prefix))
            .map((tool) => tool.slice(prefix.length)) ?? null,
      }
    }),
  }
}
