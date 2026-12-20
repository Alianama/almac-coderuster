// Shared by the editor pages: talks to the Coderuster window around them (ui/js/docs.js) with postMessage.
const host = (event, data = {}) => parent.postMessage({ event, ...data }, location.origin)
const fromBase64 = b => Uint8Array.from(atob(b), c => c.charCodeAt(0))
const toBase64 = data => new Promise((res, rej) => {
  const r = new FileReader()
  r.onload = () => res(r.result.slice(r.result.indexOf(',') + 1))
  r.onerror = () => rej(r.error)
  r.readAsDataURL(new Blob([data]))
})
const handlers = {}
addEventListener('message', async e => {
  if (e.source !== parent || !e.data?.action) return
  try { await handlers[e.data.action]?.(e.data) }
  catch (err) { console.error(err); host('error', { id: e.data.id, message: String(err?.message ?? err) }) }
})
addEventListener('DOMContentLoaded', () => host('ready'))
