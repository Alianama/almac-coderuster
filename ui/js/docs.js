// Full editors for office and diagram files, each in its own frame that stays alive while its tab is open:
// .xlsx in Univer (editors/sheet.html), .docx in eigenpal's docx-editor (editors/word.html), draw.io files in the official draw.io app (embed mode).
const DOC_PAGES = { excel: 'editors/sheet.html', word: 'editors/word.html', drawio: 'vendor/drawio/index.html' }
const isDocEditor = t => !!t && t.kind in DOC_PAGES
const darkTheme = () => { const [r, g, b] = cssVar('--panel').match(/\w\w/g).map(h => parseInt(h, 16)); return r * .3 + g * .59 + b * .11 < 110 }
let frameSeq = 0
const pendingFrames = new Map()

function mountDoc(t) {
  const f = document.createElement('iframe')
  f.className = 'doc-frame'
  f.title = baseName(t.path)
  f.src = DOC_PAGES[t.kind] + (t.kind !== 'drawio' ? '' : '?' + new URLSearchParams({
    embed: 1, proto: 'json', spin: 1, noExitBtn: 1, noSaveBtn: 1, saveAndExit: 0, modified: 'unsavedChanges',
    offline: 1, stealth: 1, pwa: 0, lang: navigator.language.startsWith('id') ? 'id' : 'en', dark: darkTheme() ? 1 : 0,
  }))
  // same origin: the window's shortcuts (⌘S, ⌘W, ⌘P…) work while the editor has the keyboard
  f.onload = () => f.contentWindow.addEventListener('keydown', e => handleKey(e, true), true)
  t.frame = f
  $('#docs').append(f)
}

function showDoc(t) {
  if (isDocEditor(t) && !t.frame) mountDoc(t)
  $('#docs').hidden = !isDocEditor(t)
  for (const f of $('#docs').children) f.hidden = f !== t?.frame
}

const post = (t, msg) => t.frame.contentWindow.postMessage(t.kind === 'drawio' ? JSON.stringify(msg) : msg, location.origin)
function askFrame(t, action) {
  const id = ++frameSeq
  return new Promise((resolve, reject) => { pendingFrames.set(id, { resolve, reject }); post(t, { action, id }) })
}
function markDirty(t) {
  if (t.dirty) return
  t.dirty = true
  renderTabs()
}

addEventListener('message', async e => {
  const t = tabs.find(t => t.frame?.contentWindow === e.source)
  if (!t) return
  let m = e.data
  if (typeof m === 'string') try { m = JSON.parse(m) } catch { return }
  try {
    switch (m.event) {
      // draw.io's embed protocol
      case 'init': post(t, { action: 'load', xml: await ask('readFile', { path: t.path }), autosave: 1, title: baseName(t.path) }); break
      case 'load': t.loaded = true; break
      case 'autosave': if (t.loaded) { t.xml = m.xml; markDirty(t) } break
      case 'save': t.xml = m.xml; save(t); break
      // the Excel / Word pages (editors/frame.js)
      case 'ready': post(t, { action: 'load', data: await ask('readBase64', { path: t.path }), name: baseName(t.path), dark: darkTheme() }); break
      case 'dirty': markDirty(t); break
      case 'save-request': save(t); break
      case 'data': pendingFrames.get(m.id)?.resolve(m.data); pendingFrames.delete(m.id); break
      case 'error':
        if (pendingFrames.has(m.id)) { pendingFrames.get(m.id).reject(new Error(m.message)); pendingFrames.delete(m.id) }
        else status(`${baseName(t.path)}: ${m.message}`)
    }
  } catch (err) { status(`${baseName(t.path)}: ${err.message}`) }
})

async function saveDoc(t) {
  const name = baseName(t.path)
  try {
    if (t.kind === 'drawio') {
      if (t.xml == null) return
      await ask('writeFile', { path: t.path, text: t.xml })
      post(t, { action: 'status', modified: false })
    } else {
      // the editors understand most, not all, of an Office file: say so once, and keep the original
      if (!t.backup) {
        const text = `Save ${name}? Coderuster writes the file again from its editor: anything the editor does not support ` +
          `(${t.kind === 'excel' ? 'charts, pictures, pivot tables, comments, conditional formatting' : 'some advanced layout and fields'}) can be lost. ` +
          'A copy of the original is kept in the backups folder first.'
        if (!await ask('confirm', { text })) return
        t.backup = await ask('backup', { path: t.path })
      }
      await ask('writeBase64', { path: t.path, data: await askFrame(t, 'save') })
    }
    t.dirty = false
    renderTabs()
    refreshGit()
    status(`Saved ${name}` + (t.backup ? ` · original kept in ${t.backup}` : ''))
  } catch (e) { status(`Not saved: ${e.message}`) }
}

addEventListener('themechange', () => tabs.filter(t => t.kind === 'excel' && t.frame).forEach(t => post(t, { action: 'theme', dark: darkTheme() })))
