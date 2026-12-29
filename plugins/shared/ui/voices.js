/** One row for each agent with a voice: its name, what `cells` puts beside it, and Remove. */
window.agentRows = function agentRows(assignments, cells, remove) {
  return assignments.map((one) => {
    const { slug, name } = one
    const row = document.createElement('tr')
    row.insertCell().textContent = name === slug ? slug : `${name} (${slug})`
    for (const parts of cells(one)) row.insertCell().append(...parts)
    const button = Object.assign(document.createElement('button'), {
      type: 'button',
      textContent: 'Remove',
    })
    button.setAttribute('aria-label', `Remove voice for ${name} (${slug})`)
    button.addEventListener('click', () => remove(slug))
    row.insertCell().append(button)
    return row
  })
}

/** The list a voice is picked from, in `list`; `play` can be pressed once one is picked. */
window.voiceList = function voiceList(list, play) {
  let chosen = ''
  function press(id) {
    chosen = id
    for (const one of list.querySelectorAll('button'))
      one.setAttribute('aria-pressed', String(one.value === id))
    play.disabled = id === ''
  }
  return {
    chosen: () => chosen,
    show(voices) {
      if (!voices.some(({ id }) => id === chosen)) chosen = ''
      list.replaceChildren(
        ...voices.map(({ id, name, detail }) => {
          const item = document.createElement('li')
          const pick = document.createElement('button')
          pick.type = 'button'
          pick.value = id
          pick.append(name)
          if (detail) {
            const labels = document.createElement('small')
            labels.textContent = detail
            pick.append(document.createElement('br'), labels)
          }
          pick.addEventListener('click', () => press(id))
          item.append(pick)
          return item
        }),
      )
      press(chosen)
    },
  }
}
