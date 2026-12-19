import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import SheetShell from '../../src/renderer/src/components/SheetShell.vue'
import ProviderDrawer from '../../src/renderer/src/components/ProviderDrawer.vue'
import { mount, windowCleanup } from './harness'

afterEach(windowCleanup())

/** The shell's rules as main had them, under other class names, so one page holds both. */
const OLD = `
.old-shell { --sheet-width: 560px; --sheet-max-height: 88vh; --sheet-body-min-height: 0;
  --sheet-body-padding: var(--space-8) var(--space-9);
  display: flex; width: min(var(--sheet-width, 560px), 92vw); max-height: var(--sheet-max-height, 88vh);
  flex-direction: column; overflow: hidden; border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-lg); background: var(--panel); box-shadow: var(--shadow); }
.old-header { display: flex; min-height: var(--surface-header-h); flex: 0 0 auto; align-items: center;
  padding: var(--space-5) var(--space-7) var(--space-5) var(--space-9);
  border-bottom: var(--border-width) solid var(--line); gap: var(--space-6); }
.old-glyph { display: grid; width: 34px; height: 34px; flex: 0 0 auto;
  border: var(--border-width) solid var(--line-strong); border-radius: var(--radius-md);
  background: var(--panel-2); color: var(--muted);
  font: var(--fw-bold) var(--type-caption) / 1 var(--font-mono); place-items: center; }
.old-shell.old-drawer { --sheet-width: 36rem; --sheet-max-height: 100%; height: 100%;
  margin-left: auto; border-radius: 0; }
`

const style = document.createElement('style')
style.textContent = OLD
document.head.appendChild(style)

function reference(parent: HTMLElement, drawer: boolean, inline: string): HTMLElement {
  const shell = document.createElement('section')
  shell.className = drawer ? 'old-shell old-drawer' : 'old-shell'
  shell.setAttribute('style', inline)
  shell.innerHTML =
    '<div class="old-header"><div class="old-glyph">F</div><div><strong>T</strong><small>S</small></div></div><div style="height:1400px;flex:none">B</div>'
  parent.appendChild(shell)
  return shell
}

function differences(a: Element, b: Element, label: string): string[] {
  const x = getComputedStyle(a)
  const y = getComputedStyle(b)
  const out: string[] = []
  for (let i = 0; i < x.length; i++) {
    const name = x.item(i)
    if (x.getPropertyValue(name) !== y.getPropertyValue(name))
      out.push(`${label} ${name}: ${x.getPropertyValue(name)} | ${y.getPropertyValue(name)}`)
  }
  return out
}

function compare(real: HTMLElement, ref: HTMLElement): string[] {
  return [
    ...differences(real, ref, 'shell'),
    ...differences(real.querySelector('.sheet-header')!, ref.querySelector('.old-header')!, 'header'),
    ...differences(real.querySelector('.sheet-glyph')!, ref.querySelector('.old-glyph')!, 'glyph'),
  ]
}

describe('1408 temp: the sheet shell draws as it did', () => {
  it.each([
    ['default', ''],
    ['wide, set by its caller', '--sheet-width: 780px'],
    ['tall, set by its caller', '--sheet-width: 660px; --sheet-body-padding: 0; height: min(780px, 88vh)'],
  ])('%s', async (_name, inline) => {
    const Consumer = defineComponent({
      setup: () => () =>
        h(
          SheetShell,
          { glyph: 'F', style: inline },
          {
            header: () => [h('strong', 'T'), h('small', 'S')],
            body: () => h('div', { style: 'height:1400px; flex:none' }, 'B'),
          },
        ),
    })
    const m = mount(Consumer, {})
    m.host.style.display = 'block'
    await nextTick()
    const real = m.host.querySelector<HTMLElement>('.sheet-shell')!
    const ref = reference(m.host, false, inline)
    expect(compare(real, ref)).toEqual([])
    expect(real.getBoundingClientRect().width).toBe(ref.getBoundingClientRect().width)
    expect(real.getBoundingClientRect().height).toBe(ref.getBoundingClientRect().height)
  })

  it('the provider drawer', async () => {
    const m = mount(ProviderDrawer, { glyph: 'F', title: 'T', subtitle: 'S' })
    await nextTick()
    const real = document.querySelector<HTMLElement>('.sheet-shell.drawer')!
    expect(real).not.toBeNull()
    const parent = real.parentElement!
    const box = parent.getBoundingClientRect()
    const pc = getComputedStyle(parent)
    const holder = document.createElement('div')
    holder.setAttribute(
      'style',
      `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;` +
        `display:${pc.display};flex-direction:${pc.flexDirection};justify-content:${pc.justifyContent};align-items:${pc.alignItems}`,
    )
    document.body.appendChild(holder)
    const ref = reference(holder, true, '')
    expect(compare(real, ref)).toEqual([])
    expect(real.getBoundingClientRect().width).toBe(ref.getBoundingClientRect().width)
    expect(real.getBoundingClientRect().height).toBe(ref.getBoundingClientRect().height)
    holder.remove()
    void m
  })

  it('control: a changed header gap is seen', async () => {
    const Consumer = defineComponent({
      setup: () => () => h(SheetShell, { glyph: 'F' }, { header: () => h('strong', 'T') }),
    })
    const m = mount(Consumer, {})
    const real = m.host.querySelector<HTMLElement>('.sheet-shell')!
    const ref = reference(m.host, false, '')
    ref.querySelector<HTMLElement>('.old-header')!.style.gap = '1px'
    expect(compare(real, ref).some((one) => one.startsWith('header column-gap'))).toBe(true)
  })
})
