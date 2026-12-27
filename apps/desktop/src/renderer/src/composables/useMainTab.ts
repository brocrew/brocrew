import { inject, provide, ref, type InjectionKey, type Ref } from 'vue'

/** The tabs a conversation's main area shows. */
export type MainTab = 'conversation' | 'tasks' | 'graph' | 'files' | 'waiting'

const MAIN_TAB: InjectionKey<Ref<MainTab>> = Symbol('main tab')

/**
 * The tab a conversation shows, held by the screen so Back and Forward can keep it with the place.
 * A surface that provides none (a test mounting one pane) gets a tab of its own.
 */
export function provideMainTab(tab: Ref<MainTab>): void {
  provide(MAIN_TAB, tab)
}

export function useMainTab(): Ref<MainTab> {
  return inject(MAIN_TAB, () => ref<MainTab>('conversation'), true)
}

/** The tabs of the Team page. */
export type TeamTab = 'roster' | 'forest' | 'profile-graph'

const TEAM_TAB: InjectionKey<Ref<TeamTab>> = Symbol('team tab')

/** The tab the Team page shows, held by the screen as a conversation's is. */
export function provideTeamTab(tab: Ref<TeamTab>): void {
  provide(TEAM_TAB, tab)
}

export function useTeamTab(): Ref<TeamTab> {
  return inject(TEAM_TAB, () => ref<TeamTab>('roster'), true)
}
