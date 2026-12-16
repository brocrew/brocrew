import { defineComponent, h, nextTick, type Component } from 'vue'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { throughTheClient } from '../../test/dom/through-the-client'
import type { Mounted } from '../../test/dom/harness'
import type { LookStage } from '../capture'
import { wearTheme } from './themes'

/**
 * 🎨 Shared by the phone-reuse scenes: the two themes each picture is taken in, and the phone shell
 * mounted the way the phone's own page mounts it. Made-up data only.
 */
export const THEMES = ['brocrew', 'crew-night'] as const
export type ThemeId = (typeof THEMES)[number]

export const PHONE_WIDTH = 390

export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
}

/** A phone page slides in; picture it once it has arrived. */
export async function arrived(): Promise<void> {
  await settle()
  await new Promise((done) => setTimeout(done, 350))
}

export const PHONE_DEFAULTS = {
  mac: 'Mac',
  connected: true,
  coverageComplete: true,
  minute: 0,
  waitingCount: 0,
  conversations: [],
  running: [],
  conversation: null,
  conversationReady: true,
}

/** The phone shell with `props` over {@link PHONE_DEFAULTS}, its slots filled by `slots`. */
export function mountPhone(
  stage: LookStage,
  props: () => Record<string, unknown>,
  slots: Record<string, (...args: never[]) => unknown> = {},
  bridge: unknown = { processMemory: async () => null },
  width = PHONE_WIDTH,
): Mounted {
  return stage.mount(
    throughTheClient(
      defineComponent({
        setup: () => () => h(PhoneCompanion, { ...PHONE_DEFAULTS, ...props() }, slots),
      }),
      bridge,
    ),
    {},
    { width, height: stage.height },
  )
}

export async function openConversations(phone: Mounted): Promise<void> {
  phone.host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await arrived()
}

export async function openStatus(phone: Mounted): Promise<void> {
  phone.host.querySelector<HTMLElement>('.phone-status-link')!.click()
  await arrived()
}

export async function openNew(phone: Mounted): Promise<void> {
  await openConversations(phone)
  phone.host.querySelector<HTMLElement>('.phone-new')!.click()
  await arrived()
}

/** Each theme in turn; anything a step mounts is removed before the next. */
export async function inEachTheme(
  step: (theme: ThemeId) => Promise<void>,
  only: readonly ThemeId[] = THEMES,
): Promise<void> {
  for (const theme of only) {
    wearTheme(theme)
    await step(theme)
  }
}

/** A component under the window client, for the Mac's side of a picture. */
export function onTheMac(component: Component, bridge: unknown = {}): Component {
  return throughTheClient(component, bridge)
}

type Box = { x: number; y: number; width: number; height: number }

/** `box` grown by `by` on each side, kept on the page. */
export function padded(box: Box, by = 8): Box {
  const x = Math.max(0, box.x - by)
  const y = Math.max(0, box.y - by)
  return { x, y, width: box.x + box.width + by - x, height: box.y + box.height + by - y }
}

/** The box of `el`, or of `instead` where `el` is missing or draws nothing: the picture then shows
 * what is there rather than failing. */
export function boxOrWhole(el: Element | null | undefined, instead: Element): Box {
  if (el) {
    const box = el.getBoundingClientRect()
    if (box.width > 0 && box.height > 0) return { x: box.x, y: box.y, width: box.width, height: box.height }
  }
  const whole = instead.getBoundingClientRect()
  return { x: whole.x, y: whole.y, width: whole.width, height: whole.height }
}
