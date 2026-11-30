import { PluginSupervisorError } from '../supervisor/protocol'

export const refuse = (): never => {
  throw new PluginSupervisorError('unavailable')
}
export const pending = (): never => {
  throw new PluginSupervisorError('cleanup-pending')
}
