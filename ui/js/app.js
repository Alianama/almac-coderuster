// Main UI: tabs, Monaco editor, search & replace, shortcuts, unsaved-file guards. The file tree is in explorer.js.
let root = null, editor = null, active = null
const tabs = [] // { path, kind: text|image|sheet|excel|word|drawio|diff, model?, saved?, preview?, frame?, dirty? }
const isDirty = t => t.model ? t.model.getAlternativeVersionId() !== t.saved : !!t.dirty
const textModels = () => tabs.filter(t => t.model).map(t => t.model)

// this window's start: its folder (last session), or mode "terminal" for a terminal-only window
const started = ask('init').then(st => {
  applyTheme(st.theme, false)
  if (st.mode === 'terminal') document.body.classList.add('terminal-mode')
  return st
})
require.config({ paths: { vs: 'vendor/monaco/vs' } })
require(['vs/editor/editor.main'], async () => {
  editor = monaco.editor.create($('#editor'), {
    model: null, automaticLayout: true, theme: editorThemeName(),
    fontFamily: cssVar('--font-code'), fontSize: 13, lineHeight: 20,
    minimap: { enabled: false }, smoothScrolling: true, cursorBlinking: 'smooth', renderLineHighlight: 'all',
    padding: { top: 10 }, fixedOverflowWidgets: true, scrollBeyondLastLine: false,
  })
  editor.onDidChangeCursorPosition(e => { $('#st-pos').textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}` })
  // go to definition / references in another file opens it as a tab
  monaco.editor.registerEditorOpener({ openCodeEditor: (_, uri, sel) => { openFile(uri.fsPath, sel); return true } })
  registerLspProviders()
  const st = await started
  if (st.mode === 'terminal') { root = st.cwd || null; $('#folder-name').textContent = root ? `Terminal · ${baseName(root)}` : 'Terminal'; return newTerminal(st.cwd) }
  if (st.folder) openFolder(st.folder).catch(() => reloadTree())
  else reloadTree()
})

async function openFolder(path) {
  path ||= await ask('pickFolder')
  if (!path) return
  await ask('readDir', { path }) // fails (and stops here) if the folder is gone
  root = path
  palFiles = null
  ask('setFolder', { path })
  refreshGit()
  lsp.reset(path, textModels())
  showPane('files')
  await reloadTree()
}

// ---- tabs & editor ----
function attachModel(t, model, saved) {
  t.model = model
  t.saved = saved ?? model.getAlternativeVersionId()
  model.onDidChangeContent(() => { renderTabs(); lsp.change(model); if (t.preview && t === active) renderViewer(t, $('#viewer')) })
  lsp.open(model)
}

// focus: false keeps the keyboard where it is (a click in the file tree, like VS Code)
async function openFile(path, sel, focus = true) {
  let t = tabs.find(t => t.path === path && t.kind !== 'diff')
  if (!t) {
    t = { path, kind: kindOf(path) }
    if (t.kind === 'text') {
      const uri = monaco.Uri.file(path)
      let model
      try { model = monaco.editor.getModel(uri) || monaco.editor.createModel(await ask('readFile', { path }), undefined, uri) }
      catch (e) { return status(e.message) }
      if (tabs.some(o => o.path === path)) return openFile(path, sel, focus) // opened twice while loading
      attachModel(t, model)
    }
    tabs.push(t)
  }
  show(t, focus)
  if (sel && t.model) {
    const range = sel.startLineNumber ? sel : { startLineNumber: sel.lineNumber, startColumn: sel.column, endLineNumber: sel.lineNumber, endColumn: sel.column + (sel.len || 0) }
    editor.setSelection(range)
    editor.revealRangeInCenter(range)
  }
}

function show(t, focus = true) {
  active = t
  const viewing = t && !isDocEditor(t) && (t.kind !== 'text' || t.preview)
  $('#welcome').hidden = !!t
  $('#editor').hidden = !t || viewing || isDocEditor(t)
  showDoc(t)
  $('#viewer').hidden = !viewing
  if (t?.model) editor.setModel(t.model)
  if (viewing) renderViewer(t, $('#viewer'))
  else {
    disposeDiff() // a hidden diff editor left alive fails on the next diff
    if (t && focus) editor.focus()
  }
  $('#st-lang').textContent = t?.model ? t.model.getLanguageId() : t ? t.kind : ''
  markActive()
  renderTabs()
  if (!$('#iac').hidden) renderIac()
}

function renderTabs() {
  $('#tabs').replaceChildren(...tabs.map(t => {
    const el = document.createElement('div')
    el.className = 'tab' + (t === active ? ' on' : '') + (isDirty(t) ? ' dirty' : '')
    el.setAttribute('role', 'tab')
    el.title = t.path
    el.innerHTML = '<span class="name"></span><button class="close" aria-label="Close tab">×</button>'
    el.prepend(iconImg(baseName(t.path)))
    el.querySelector('.name').textContent = baseName(t.path) + (t.preview ? ' (preview)' : t.kind === 'diff' ? (t.agent ? ' (Claude)' : t.staged ? ' (Index)' : ' (Working Tree)') : '')
    el.onmousedown = e => { if (e.button === 1) closeTab(t) }
    el.onclick = e => e.target.closest('.close') ? closeTab(t) : show(t)
    return el
  }))
  // at the right end of the tab bar: Markdown Preview / Edit switch, or Open File from a diff, like VS Code's buttons
  const md = active?.model && isMarkdown(active.path), diff = active?.kind === 'diff'
  if (md || diff) {
    const b = document.createElement('button')
    b.className = 'md-toggle'
    b.textContent = diff ? '⎘ Open File' : active.preview ? '✎ Edit' : '◉ Preview'
    b.title = diff ? 'Open File' : 'Toggle Markdown Preview (⇧⌘V)'
    b.onclick = diff ? () => openFile(active.path) : togglePreview
    $('#tabs').append(b)
  }
}

async function closeTab(t = active, force = false) {
  if (!t) return
  if (!force && isDirty(t) && !await ask('confirm', { text: `${baseName(t.path)} has unsaved changes. Close it without saving?` })) return
  const i = tabs.indexOf(t)
  if (i < 0) return
  tabs.splice(i, 1)
  if (t.model) { lsp.close(t.model); t.model.dispose() }
  t.frame?.remove()
  if (t === active) show(tabs[Math.min(i, tabs.length - 1)] || null)
  else renderTabs()
}

// a file or folder was renamed / moved: open tabs follow it, unsaved edits included
function pathsMoved(from, to) {
  for (const t of tabs.filter(t => isUnder(t.path, from))) {
    t.path = to + t.path.slice(from.length)
    if (!t.model) continue
    const old = t.model, dirty = isDirty(t)
    const model = monaco.editor.createModel(old.getValue(), undefined, monaco.Uri.file(t.path))
    lsp.close(old)
    old.dispose()
    attachModel(t, model, dirty ? -1 : undefined)
  }
  if (active) show(active)
}

async function save(t = active) {
  if (isDocEditor(t)) return saveDoc(t)
  if (!t?.model) return
  try {
    await ask('writeFile', { path: t.path, text: t.model.getValue() })
    t.saved = t.model.getAlternativeVersionId()
    lsp.save(t.model)
    renderTabs()
    refreshGit()
  } catch (e) { status(`Not saved: ${e.message}`) }
}

function togglePreview() {
  if (!active?.model || !isMarkdown(active.path)) return
  active.preview = !active.preview
  show(active)
}

// ---- search & replace (laid out like VS Code: Aa / ab / .* toggles, › opens Replace) ----
let searchSeq = 0, searchTimer
const pressed = id => $(id).getAttribute('aria-pressed') === 'true'
const searchArgs = () => ({ root, query: $('#q').value, regex: pressed('#q-re'), case: pressed('#q-case'), word: pressed('#q-word') })

async function runSearch() {
  clearTimeout(searchTimer)
  const seq = ++searchSeq, out = $('#results'), info = $('#search-info')
  if (!root) { info.textContent = 'Open a folder to search in it.'; return out.replaceChildren() }
  if (!$('#q').value) { info.textContent = ''; return out.replaceChildren() }
  info.textContent = 'Searching…'
  let hits
  try { hits = await ask('search', searchArgs()) } catch (e) { if (seq === searchSeq) { info.textContent = e.message; out.replaceChildren() } return }
  if (seq !== searchSeq) return
  const byFile = new Map()
  for (const h of hits) byFile.set(h.path, [...(byFile.get(h.path) ?? []), h])
  info.textContent = hits.length ? `${hits.length >= 2000 ? '2000+' : hits.length} results in ${byFile.size} files` : 'No results found.'
  out.replaceChildren(...[...byFile].flatMap(([path, list]) => {
    const head = document.createElement('div')
    head.className = 'hit-file'
    head.tabIndex = 0
    head.title = path
    head.innerHTML = '<span class="arrow">▾</span><span class="name"></span><span class="dir"></span><span class="count"></span>'
    head.insertBefore(iconImg(baseName(path)), head.children[1])
    head.querySelector('.name').textContent = baseName(path)
    head.querySelector('.dir').textContent = parentOf(path).slice(root.length + 1)
    head.querySelector('.count').textContent = list.length
    const rows = list.map(h => {
      const row = document.createElement('div')
      row.className = 'hit'
      row.tabIndex = 0
      const lead = h.text.length - h.text.trimStart().length, text = h.text.trimStart(), at = Math.max(0, h.col - 1 - lead)
      row.append(text.slice(0, at), Object.assign(document.createElement('mark'), { textContent: text.slice(at, at + h.len) }), text.slice(at + h.len))
      row.onclick = () => openFile(h.path, { lineNumber: h.line, column: h.col, len: h.len })
      row.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); row.click() } }
      return row
    })
    head.onclick = () => {
      const open = head.firstChild.textContent === '▸'
      head.firstChild.textContent = open ? '▾' : '▸'
      rows.forEach(r => r.classList.toggle('gone', !open))
    }
    head.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); head.click() } }
    return [head, ...rows]
  }))
}

async function replaceAll() {
  if (!root || !$('#q').value) return
  if (tabs.some(isDirty)) return status('Save your open files first: Replace All changes files on disk')
  const hits = await ask('search', searchArgs()).catch(e => (status(e.message), []))
  const files = new Set(hits.map(h => h.path))
  if (!files.size) return status('Nothing to replace')
  const text = `Replace ${hits.length} occurrence(s) in ${files.size} file(s) with "${$('#rep').value}"? Files change on disk.`
  if (!await ask('confirm', { text })) return
  try {
    const changed = await ask('replace', { ...searchArgs(), replacement: $('#rep').value })
    for (const t of tabs.filter(t => t.model && changed.includes(t.path))) {
      const fresh = await ask('readFile', { path: t.path })
      t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text: fresh }], () => null) // keeps undo
      t.saved = t.model.getAlternativeVersionId()
    }
    status(`Replaced in ${changed.length} file(s)`)
    renderTabs()
    runSearch()
  } catch (e) { status(e.message) }
}

function toggleReplace(open = $('#rep-row').hidden) {
  $('#rep-row').hidden = !open
  $('#rep-toggle').setAttribute('aria-expanded', open)
  if (open) $('#rep').focus()
}

// ---- wiring ----
function showPane(name) {
  $('#side').hidden = false
  document.querySelectorAll('#activity [data-pane]').forEach(b => { b.classList.toggle('on', b.dataset.pane === name); b.setAttribute('aria-selected', b.dataset.pane === name) })
  document.querySelectorAll('#side .pane').forEach(p => { p.hidden = p.id !== name })
  if (name === 'search') { $('#q').focus(); $('#q').select() }
  if (name === 'git') { loadGit(); $('#git-msg').focus() }
  if (name === 'iac') renderIac()
  if (name === 'agent') loadAgent()
  fitAll()
}

const inTerminal = () => !!document.activeElement?.closest('.xterm')
const toggleSidebar = () => { $('#side').hidden = !$('#side').hidden; fitAll() }
const saveAll = () => Promise.all(tabs.filter(isDirty).map(t => save(t)))
const runEditorAction = id => { editor?.focus(); editor?.getAction(id)?.run() }
const actions = {
  open: () => openFolder(), save: () => save(), saveAll, close: () => closeTab(), closeWindow: () => requestClose(false),
  newWindow: () => ask('newWindow', {}), recent: () => openPalette('recent'), quickOpen: () => openPalette('files'), palette: () => openPalette('commands'),
  files: () => showPane('files'), search: () => showPane('search'), git: () => showPane('git'), iac: () => showPane('iac'), agent: () => showPane('agent'),
  replace: () => { actions.search(); toggleReplace(true) }, sidebar: toggleSidebar,
  problems: () => showPanel('problems'), terminal: () => toggleTerminal(), newTerminal: () => newTerminal(), split: () => splitTerminal(),
  maxPanel: () => { showPanel(panelView()); maximizePanel() }, termWindow: () => ask('newWindow', { terminal: true, cwd: root || '' }),
  preview: togglePreview, newFile: () => newEntry(false), newFolder: () => newEntry(true),
  format: () => runEditorAction('editor.action.formatDocument'), gotoLine: () => { openPalette('files'); palInput.value = ':'; renderPalette() },
  theme: openThemeMenu,
}
// everything in the Command Palette (⌘⇧P): label, shortcut, action
const COMMANDS = [
  ['File: New File…', '', actions.newFile], ['File: New Folder…', '', actions.newFolder], ['File: Open Folder…', '⌘O', actions.open],
  ['File: Open Recent…', '⌃R', actions.recent], ['File: Save', '⌘S', actions.save], ['File: Save All', '⌥⌘S', actions.saveAll],
  ['View: Close Editor', '⌘W', actions.close], ['New Window', '⇧⌘N', actions.newWindow], ['Close Window', '⇧⌘W', actions.closeWindow],
  ['Go to File…', '⌘P', actions.quickOpen], ['Go to Line…', '⌃G', actions.gotoLine],
  ['View: Toggle Sidebar', '⌘B', actions.sidebar], ['View: Show Explorer', '⇧⌘E', actions.files], ['View: Show Search', '⇧⌘F', actions.search],
  ['Search: Replace in Files', '⇧⌘H', actions.replace], ['View: Show Problems', '⇧⌘M', actions.problems],
  ['View: Toggle Terminal', '⌘J', actions.terminal], ['Terminal: Create New Terminal', '⌃⇧`', actions.newTerminal], ['Terminal: Split Terminal', '⌘\\', actions.split],
  ['Terminal: Kill the Active Terminal', '', () => killPane()], ['Terminal: Open in New Window', '', actions.termWindow], ['View: Toggle Maximized Panel', '', actions.maxPanel],
  ['Format Document', '⇧⌥F', actions.format], ['Markdown: Toggle Preview', '⇧⌘V', actions.preview],
  ['Preferences: Color Theme', '', actions.theme], ['Explorer: Refresh', '', () => reloadTree()], ['Explorer: Collapse Folders', '', () => $('#collapse').click()],
  ['Developer: Reload Language Servers', '', () => root && lsp.reset(root, textModels())],
  ['View: Show Source Control', '⌃⇧G', actions.git], ['View: Show Cloud & IaC', '', actions.iac],
  ['File: Copy (to Finder, WhatsApp…)', '⌘C', () => copyEntry()], ['File: Paste Files from Clipboard', '⌘V', () => pasteEntry()],
  ...GIT_COMMANDS, ...IAC_COMMANDS, ...AGENT_COMMANDS,
]
const keys = {
  'meta+o': 'open', 'meta+s': 'save', 'meta+alt+s': 'saveAll', 'meta+w': 'close', 'meta+shift+w': 'closeWindow', 'meta+shift+n': 'newWindow',
  'ctrl+r': 'recent', 'meta+p': 'quickOpen', 'meta+shift+p': 'palette', 'ctrl+g': 'gotoLine', 'meta+b': 'sidebar',
  'meta+shift+e': 'files', 'meta+shift+f': 'search', 'meta+shift+h': 'replace', 'meta+shift+m': 'problems', 'ctrl+shift+g': 'git',
  'meta+j': 'terminal', 'ctrl+`': 'terminal', 'ctrl+shift+`': 'newTerminal', 'ctrl+shift+~': 'newTerminal', 'meta+\\': 'split', 'meta+shift+v': 'preview',
}
// capture phase: runs before Monaco and xterm take the key. Letters by physical key, so ⌥ combos don't turn into "ß".
// Inside an Excel / Word / draw.io editor ⌘B stays Bold.
function handleKey(e, inDocEditor = false) {
  const key = e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()
  const combo = [e.metaKey && 'meta', e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', key].filter(Boolean).join('+')
  const act = keys[combo]
  if (!act || (act === 'split' && !inTerminal()) || (inDocEditor && act === 'sidebar')) return
  e.preventDefault()
  e.stopPropagation()
  actions[act]()
}
addEventListener('keydown', e => handleKey(e), true)
on('menu', id => actions[id]?.())

// closing the window (or quitting): offer to keep unsaved files first
async function requestClose(quit) {
  const n = tabs.filter(isDirty).length
  const text = `${n} file(s) have unsaved changes. ${quit ? 'Quit' : 'Close this window'} without saving?`
  if (!n || await ask('confirm', { text })) ask('closeWindow')
  else if (quit) ask('quitCancelled')
}
on('close-request', arg => requestClose(!!arg?.quit))
// no WebKit "Reload / Inspect" menu; Monaco, xterm and text fields keep their own
addEventListener('contextmenu', e => { if (!e.target.closest('input, .monaco-editor, .xterm')) e.preventDefault() })

$('#open-folder').onclick = $('#open-folder-big').onclick = () => openFolder()
$('#new-file').onclick = () => newEntry(false)
$('#new-folder').onclick = () => newEntry(true)
$('#refresh').onclick = () => reloadTree()
$('#collapse').onclick = () => document.querySelectorAll('#tree .row.dir.open').forEach(r => toggleDir(r, undefined, false))
$('#theme-btn').onclick = openThemeMenu
$('#q').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 300) }
$('#q').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); runSearch() } }
$('#rep').onkeydown = e => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); replaceAll() } }
$('#rep-toggle').onclick = () => toggleReplace()
$('#rep-all').onclick = replaceAll
for (const id of ['#q-case', '#q-word', '#q-re']) $(id).onclick = () => { $(id).setAttribute('aria-pressed', !pressed(id)); runSearch() }
// like VS Code: clicking the view that is already open hides the sidebar
document.querySelectorAll('#activity [data-pane]').forEach(b => {
  b.onclick = () => b.classList.contains('on') && !$('#side').hidden ? toggleSidebar() : showPane(b.dataset.pane)
})
