// UI <-> Rust over wry IPC. ask(type, arg) -> Promise; on(channel, fn) for messages Rust pushes (terminal output, LSP, menu).
const handlers = {}, pending = new Map()
let askSeq = 0
window.__emit = (ch, arg) => (handlers[ch] || []).forEach(fn => { try { fn(arg) } catch (e) { console.error(e) } })
window.__reply = (id, ok, v) => { const p = pending.get(id); pending.delete(id); if (p) ok ? p[0](v) : p[1](new Error(v)) }
const ask = (type, arg = {}) => new Promise((res, rej) => {
  const id = ++askSeq
  pending.set(id, [res, rej])
  window.ipc.postMessage(JSON.stringify({ k: 'ask', id, type, arg }))
})
const on = (ch, fn) => (handlers[ch] ||= []).push(fn)
const $ = s => document.querySelector(s)
const baseName = p => p.split('/').pop()
const status = text => { $('#st-msg').textContent = text; clearTimeout(status.t); status.t = setTimeout(() => $('#st-msg').textContent = '', 6000) }

// the title bar moves the window (WebKit has no -webkit-app-region)
addEventListener('mousedown', e => {
  if (e.button === 0 && e.target.closest('#titlebar') && !e.target.closest('button'))
    window.ipc.postMessage(JSON.stringify({ k: e.detail === 2 ? 'zoom' : 'drag' }))
})
