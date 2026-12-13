import { argsValidator, type ArgsSchema } from '../../../shared/argument-validation.js'
import { scalarArgError } from '../../../shared/scalar-arguments.js'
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
export const validateArgs = argsValidator<PropSchema>(scalarArgError)
