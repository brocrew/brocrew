function run() {
  const p = Application('System Events').processes.byName('BroCrew')
  p.frontmost = true; delay(1)
  p.menuBars[0].menuBarItems.byName('BroCrew').click(); delay(1)
  const items = p.menuBars[0].menuBarItems.byName('BroCrew').menus[0].menuItems
  const quit = items.name().find((n) => n && n.startsWith('Quit'))
  items.byName(quit).click()
  return `menu: ${quit}`
}
