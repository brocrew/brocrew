// The page may not ask the system clipboard, so the text is copied by selecting it, as a person would.
window.copyText = (text) => {
  const holder = document.createElement('textarea')
  holder.value = text
  holder.setAttribute('readonly', '')
  holder.style.cssText = 'position:fixed;top:0;opacity:0'
  document.body.append(holder)
  holder.select()
  try {
    return document.execCommand('copy')
  } finally {
    holder.remove()
  }
}
