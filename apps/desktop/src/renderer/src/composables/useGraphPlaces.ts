import { inject, provide, type InjectionKey } from 'vue'

/** How a graph stood on screen, told by one card, since the others may have moved meanwhile. */
export interface GraphPlace {
  /** The conversations of that card; `null` for the current conversation's. */
  readonly of: readonly string[] | null
  readonly at: { readonly x: number; readonly y: number } | null
  readonly zoom: number
}

const PLACES: InjectionKey<Map<string, GraphPlace>> = Symbol('graph places')

/**
 * How the person left each graph, by its conversation, for as long as the window is open. A surface
 * that provides none (a test mounting one graph) opens each as new.
 */
export function provideGraphPlaces(): void {
  provide(PLACES, new Map())
}

export function useGraphPlaces(): Map<string, GraphPlace> | null {
  return inject(PLACES, null)
}
