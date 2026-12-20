// File tree: lazy folders, icons, new file / folder, rename, delete (to the Trash), drag to move, right-click menu, arrow keys.
const parentOf = p => p.slice(0, p.lastIndexOf('/'))
const isUnder = (p, dir) => p === dir || p.startsWith(dir + '/')
const rowOf = path => [...document.querySelectorAll('#tree .row')].find(r => r.dataset.path === path)
let selected = null

async function reloadTree() {
  palFiles = null // Go to File lists the folder again
  refreshGit()
  document.body.classList.toggle('has-folder', !!root)
  $('#root-name').textContent = root ? baseName(root) : 'No folder'
  $('#folder-name').textContent = root ? baseName(root) : ''
  if (!root) return $('#tree').replaceChildren()
  await iconsReady
  const open = new Set([...document.querySelectorAll('#tree .row.dir.open')].map(r => r.dataset.path))
  const tree = document.createElement('div')
  await renderDir(root, tree, 0, open)
  $('#tree').replaceChildren(...tree.childNodes)
  markActive()
}

async function renderDir(dir, into, depth, reopen = new Set()) {
  for (const it of await ask('readDir', { path: dir })) {
    const path = `${dir}/${it.name}`
    const row = document.createElement('div')
    row.className = 'row' + (it.dir ? ' dir' : '')
    Object.assign(row.dataset, { path, depth })
    row.tabIndex = -1
    row.draggable = true
    row.setAttribute('role', 'treeitem')
    row.style.paddingLeft = `${8 + depth * 12}px`
    row.innerHTML = `<span class="arrow">${it.dir ? '▸' : ''}</span><span class="name"></span>`
    row.insertBefore(iconImg(it.name, it.dir, false), row.lastChild)
    row.lastChild.textContent = it.name
    into.append(row)
    if (!it.dir) { row.onclick = () => { select(path); openFile(path, null, false) }; row.ondblclick = () => editor?.focus(); continue }
    const kids = document.createElement('div')
    kids.className = 'kids'
    kids.hidden = true
    into.append(kids)
    row.onclick = () => { select(path); return toggleDir(row, reopen) }
    if (reopen.has(path)) await toggleDir(row, reopen)
  }
}

async function toggleDir(row, reopen, open = !row.classList.contains('open')) {
  const kids = row.nextElementSibling
  if (open && !kids.childElementCount) await renderDir(row.dataset.path, kids, +row.dataset.depth + 1, reopen).catch(e => status(e.message))
  kids.hidden = !open
  row.classList.toggle('open', open)
  row.querySelector('.arrow').textContent = open ? '▾' : '▸'
  row.querySelector('.ficon').src = iconFor(baseName(row.dataset.path), true, open)
}

function select(path) {
  selected = path
  document.querySelectorAll('#tree .row').forEach(r => {
    r.classList.toggle('sel', r.dataset.path === path)
    r.tabIndex = r.dataset.path === path ? 0 : -1
  })
}
function markActive() {
  document.querySelectorAll('#tree .row').forEach(r => r.classList.toggle('on', r.dataset.path === active?.path))
}

// the folder new entries go into: the selected folder, the selected file's folder, or the root
async function targetDir(dir) {
  dir ??= selected && rowOf(selected) ? (rowOf(selected).classList.contains('dir') ? selected : parentOf(selected)) : root
  if (dir === root) return { dir, kids: $('#tree'), depth: 0 }
  const row = rowOf(dir)
  await toggleDir(row, undefined, true)
  return { dir, kids: row.nextElementSibling, depth: +row.dataset.depth + 1 }
}

// a name field inside the tree; Enter or leaving the field commits, Escape cancels
function nameInput(container, before, depth, initial, onCommit, onEnd) {
  const row = document.createElement('div')
  row.className = 'row editing'
  row.style.paddingLeft = `${8 + depth * 12 + 15}px`
  const input = Object.assign(document.createElement('input'), { value: initial, spellcheck: false, className: 'rename' })
  row.append(input)
  container.insertBefore(row, before)
  input.focus()
  input.setSelectionRange(0, initial.lastIndexOf('.') > 0 ? initial.lastIndexOf('.') : initial.length)
  let done = false
  const finish = async ok => {
    if (done) return
    done = true
    const name = input.value.trim()
    row.remove()
    onEnd?.()
    if (!ok || !name || name === initial) return
    if (name.includes('/')) return status('A name can’t contain "/"')
    await onCommit(name)
  }
  input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false) }
  input.onblur = () => finish(true)
}

async function newEntry(isDir, dir) {
  if (!root) return openFolder()
  showPane('files')
  const t = await targetDir(dir)
  nameInput(t.kids, t.kids.firstChild, t.depth, '', async name => {
    const path = `${t.dir}/${name}`
    try { await ask(isDir ? 'createDir' : 'createFile', { path }) } catch (e) { return status(e.message) }
    await reloadTree()
    select(path)
    if (!isDir) openFile(path)
  })
}

function renameEntry(path = selected) {
  const row = path && rowOf(path)
  if (!row) return
  row.hidden = true
  nameInput(row.parentNode, row, +row.dataset.depth, baseName(path), name => moveEntry(path, `${parentOf(path)}/${name}`), () => { row.hidden = false })
}

async function moveEntry(from, to) {
  try { await ask('rename', { from, to }) } catch (e) { return status(e.message) }
  pathsMoved(from, to)
  await reloadTree()
  select(to)
}

async function deleteEntry(path = selected) {
  if (!path) return
  const unsaved = tabs.filter(t => isUnder(t.path, path) && isDirty(t)).length
  const text = `Move "${baseName(path)}" to the Trash?` + (unsaved ? ` ${unsaved} open file(s) in it have unsaved changes, which will be lost.` : '')
  if (!await ask('confirm', { text })) return
  try { await ask('trash', { path }) } catch (e) { return status(e.message) }
  for (const t of tabs.filter(t => isUnder(t.path, path))) closeTab(t, true)
  selected = null
  reloadTree()
}

// ---- copy / paste files with Finder, WhatsApp, Mail...: real files on the macOS clipboard ----
async function copyEntry(path = selected) {
  if (!path) return
  try { await ask('clipCopy', { paths: [path] }); status(`Copied ${baseName(path)}`) } catch (e) { status(e.message) }
}
async function pasteEntry(dir) {
  if (!root) return
  dir ??= (await targetDir()).dir
  try {
    const made = await ask('clipPaste', { dir })
    await reloadTree()
    if (made[0]) { await revealPath(made[0]); status(`Pasted ${made.length} item(s)`) }
  } catch (e) { status(e.message) }
}
// expand the folders down to a path and select it
async function revealPath(path) {
  const chain = []
  for (let d = parentOf(path); d && d.length > root.length; d = parentOf(d)) chain.unshift(d)
  for (const d of chain) { const r = rowOf(d); if (r && !r.classList.contains('open')) await toggleDir(r) }
  select(path)
  rowOf(path)?.focus()
}
// ⌘C / ⌘V reach the page as copy / paste events when the Edit menu handles the keys
for (const type of ['copy', 'paste']) document.addEventListener(type, e => {
  if (!document.activeElement?.closest('#tree')) return
  e.preventDefault()
  type === 'copy' ? copyEntry() : pasteEntry()
})

// ---- drag a row onto a folder (or the empty tree) to move it ----
let dragPath = null
const dropDir = e => {
  const row = e.target.closest('#tree .row')
  return row ? (row.classList.contains('dir') ? row.dataset.path : parentOf(row.dataset.path)) : root
}
$('#tree').addEventListener('dragstart', e => {
  dragPath = e.target.closest('.row')?.dataset.path
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', dragPath)
})
$('#tree').addEventListener('dragover', e => {
  if (!dragPath) return
  e.preventDefault()
  const dir = dropDir(e)
  document.querySelectorAll('#tree .drop').forEach(r => r.classList.toggle('drop', r.dataset.path === dir))
  if (dir !== root) rowOf(dir)?.classList.add('drop')
  $('#tree').classList.toggle('drop-root', dir === root)
})
$('#tree').addEventListener('dragend', () => {
  dragPath = null
  document.querySelectorAll('#tree .drop').forEach(r => r.classList.remove('drop'))
  $('#tree').classList.remove('drop-root')
})
$('#tree').addEventListener('drop', async e => {
  e.preventDefault()
  const from = dragPath, dir = dropDir(e)
  $('#tree').dispatchEvent(new Event('dragend'))
  if (!from || parentOf(from) === dir) return
  if (await ask('confirm', { text: `Move "${baseName(from)}" into "${baseName(dir)}"?` })) moveEntry(from, `${dir}/${baseName(from)}`)
})

// ---- right-click menu ----
function treeMenu(e) {
  e.preventDefault()
  const row = e.target.closest('#tree .row')
  if (row) select(row.dataset.path)
  const path = row?.dataset.path ?? root, isDir = !row || row.classList.contains('dir')
  if (!root) return
  showMenu(e.clientX, e.clientY, [
    isDir && ['New File…', '', () => newEntry(false, path)],
    isDir && ['New Folder…', '', () => newEntry(true, path)],
    isDir && ['Open in Terminal', '', () => newTerminal(path)],
    isDir && '-',
    row && ['Copy', '⌘C', () => copyEntry(path)],
    ['Paste', '⌘V', () => pasteEntry(isDir ? path : parentOf(path))],
    '-',
    row && ['Rename…', 'F2', () => renameEntry(path)],
    row && ['Move to Trash', '⌘⌫', () => deleteEntry(path)],
    row && '-',
    ['Copy Path', '⌥⌘C', () => ask('copyText', { text: path })],
    ['Copy Relative Path', '⌥⇧⌘C', () => ask('copyText', { text: path.slice(root.length + 1) || '.' })],
    ['Reveal in Finder', '⌥⌘R', () => ask('reveal', { path })],
  ])
}
$('#files').addEventListener('contextmenu', treeMenu)

function showMenu(x, y, items) {
  const m = $('#ctx-menu')
  m.replaceChildren(...items.filter(Boolean).map(it => {
    if (it === '-') return Object.assign(document.createElement('hr'), {})
    const b = document.createElement('button')
    b.setAttribute('role', 'menuitem')
    b.innerHTML = '<span></span><kbd></kbd>'
    b.firstChild.textContent = it[0]
    b.lastChild.textContent = it[1]
    b.onclick = () => { hideMenu(); it[2]() }
    return b
  }))
  m.hidden = false
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 6) + 'px'
  m.style.top = Math.min(y, innerHeight - m.offsetHeight - 6) + 'px'
  m.querySelector('button').focus()
  m.onkeydown = e => {
    const all = [...m.querySelectorAll('button')], i = all.indexOf(document.activeElement)
    if (e.key === 'Escape') hideMenu()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus() }
  }
}
const hideMenu = () => { $('#ctx-menu').hidden = true }
addEventListener('mousedown', e => { if (!e.target.closest('#ctx-menu')) hideMenu() })
addEventListener('blur', hideMenu)

// ---- keyboard in the tree: arrows move, → / ← open and close folders, Enter opens, F2 renames, ⌘⌫ deletes ----
$('#tree').addEventListener('keydown', e => {
  const row = e.target.closest('.row')
  if (!row || row.classList.contains('editing')) return
  const rows = [...document.querySelectorAll('#tree .row')].filter(r => r.offsetParent)
  const go = r => { if (r) { select(r.dataset.path); r.focus() } }
  const isDir = row.classList.contains('dir'), open = row.classList.contains('open')
  const keys = {
    ArrowDown: () => go(rows[rows.indexOf(row) + 1]),
    ArrowUp: () => go(rows[rows.indexOf(row) - 1]),
    ArrowRight: () => isDir && !open && toggleDir(row),
    ArrowLeft: () => isDir && open ? toggleDir(row) : go(rowOf(parentOf(row.dataset.path))),
    Enter: () => row.click(),
    F2: () => renameEntry(row.dataset.path),
    Backspace: () => e.metaKey && deleteEntry(row.dataset.path),
    c: () => e.metaKey && copyEntry(row.dataset.path),
    v: () => e.metaKey && pasteEntry(),
  }
  if (keys[e.key] && (e.metaKey || e.key.length > 1)) { e.preventDefault(); keys[e.key]() }
})
