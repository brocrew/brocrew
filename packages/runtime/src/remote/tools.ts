import { z } from 'zod'
import type { RemoteLink } from '@brobot2/shared/remote-link'
import { beyondItsRailsOf, type AgentToolDefinition, type AgentToolset } from '../agent-tools'

export interface RemoteTools {
  readonly server: string
  readonly instructions?: string
  readonly tools: readonly {
    name: string
    description: string
    input: z.core.JSONSchema.JSONSchema
    beyondItsRails: AgentToolDefinition['beyondItsRails']
    classifiesArguments?: boolean
    handlerOwnsMissingInput?: boolean
  }[]
}

/** Runs a BroCrew tool call that arrives from the server, around the tool itself. */
export type AroundToolCall = (
  name: string,
  args: Record<string, unknown>,
  run: (args: Record<string, unknown>) => Promise<unknown>,
) => Promise<unknown>

export function offerTools(
  link: RemoteLink,
  key: string,
  tools: AgentToolset | undefined,
  around?: AroundToolCall,
): {
  offered: RemoteTools | undefined
  dispose(): void
} {
  if (!tools) return { offered: undefined, dispose() {} }
  const lookup = (name: string) => {
    const tool = tools.tools.find((one) => one.name === name)
    if (!tool) throw new Error(`No such BroCrew tool: ${name}`)
    return tool
  }
  const removeCall = link.handle(`tool:${key}`, (raw) => {
    const { name, args } = raw as { name: string; args: Record<string, unknown> }
    const tool = lookup(name)
    return around === undefined ? tool.call(args) : around(name, args, (given) => tool.call(given))
  })
  const removeClassify = link.handle(`classify:${key}`, (raw) => {
    const { name, args } = raw as { name: string; args: unknown }
    return beyondItsRailsOf(lookup(name), args)
  })
  return {
    offered: {
      server: tools.server,
      instructions: tools.instructions,
      tools: tools.tools.map((one) => ({
        name: one.name,
        description: one.description,
        input: z.toJSONSchema(z.looseObject(one.input)),
        beyondItsRails: one.beyondItsRails,
        ...(one.beyondItsRailsWhen ? { classifiesArguments: true } : {}),
        handlerOwnsMissingInput: one.handlerOwnsMissingInput,
      })),
    },
    dispose() {
      removeCall()
      removeClassify()
    },
  }
}

/** Both classification and execution stay with the same host handlers. */
export function toolsOnServer(
  link: RemoteLink,
  key: string,
  offered: RemoteTools | undefined,
): AgentToolset | undefined {
  if (!offered) return undefined
  return {
    ...offered,
    tools: offered.tools.map((one) => ({
      ...one,
      input: (z.fromJSONSchema(one.input) as z.ZodObject).shape,
      ...(one.classifiesArguments
        ? {
            beyondItsRailsWhen: (args: Readonly<Record<string, unknown>>) =>
              link.ask<AgentToolDefinition['beyondItsRails']>(`classify:${key}`, {
                name: one.name,
                args,
              }),
          }
        : {}),
      call: (args) => link.ask(`tool:${key}`, { name: one.name, args }),
    })),
  }
}
