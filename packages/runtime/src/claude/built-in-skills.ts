import type { BuiltInSkillsContext } from '../runtime'

export function claudeBuiltInSkillOptions(context: BuiltInSkillsContext, sharedRoot?: string) {
  return {
    plugins: [
      { type: 'local' as const, path: context.root },
      ...(sharedRoot ? [{ type: 'local' as const, path: sharedRoot }] : []),
    ],
  }
}
