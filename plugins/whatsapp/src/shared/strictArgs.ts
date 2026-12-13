import { argsValidator, type ArgsSchema } from '../../../shared/argument-validation.js'
import { stringArgError, numberArgError } from '../../../shared/scalar-arguments.js'
export type PropSchema =
  | {
      type: 'string'
      description?: string
      minLength?: number
      maxLength?: number
    }
  | {
      type: 'number' | 'integer'
      description?: string
      minimum?: number
      maximum?: number
    }
export type FlatSchema = ArgsSchema<PropSchema>
export const validateArgs = argsValidator<PropSchema>((key, p, v) =>
  p.type === 'string' ? stringArgError(key, p, v) : numberArgError(key, p, v),
)
