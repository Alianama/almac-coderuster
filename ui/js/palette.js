// Quick Open like VS Code: ⌘P files, ">" (⌘⇧P) commands, ⌃R recent folders, ":" go to line.
let palFiles = null, palItems = [], palSel = 0, palKind = 'files', palProvider = null
const palette = $('#palette'), palInput = $('#pal-input'), palList = $('#pal-list')

// subsequence match; higher is better: consecutive letters and hits in the file name count more
function fuzzy(query, text) {
  if (!query) return 1
  const q = query.toLowerCase(), t = text.toLowerCase(), nameAt = t.lastIndexOf('/') + 1
  let score = 0, ti = 0, prev = -2
  for (const ch of q) {
    const i = t.indexOf(ch, ti)
    if (i < 0) return -1
    score += (i === prev + 1 ? 5 : 1) + (i >= nameAt ? 3 : 0)
    prev = i
    ti = i + 1
  }
  return score - t.length / 100
}

// kind 'list': a one-off picker; provider(query) gives the items ({ label, detail?, run, score? })
async function openPalette(kind = 'files', provider, placeholder) {
  palProvider = provider
  palette.hidden = false
  palInput.value = kind === 'commands' ? '>' : ''
  palInput.placeholder = { files: 'Search files by name (> for commands, : for a line)', recent: 'Open a recent folder (⌘Enter: in a new window)', list: placeholder }[kind] ?? ''
  palKind = kind
  palInput.focus()
  if (kind === 'files' && root && !palFiles) {
    renderPalette()
    palFiles = await ask('listFiles', { root }).catch(() => [])
  }
  if (kind === 'recent') palRecent = ((await ask('init')).recent ?? []).filter(f => f !== root)
  renderPalette()
}
let palRecent = []
const closePalette = () => { palette.hidden = true; if (active?.model) editor.focus() }

function renderPalette() {
  const v = palInput.value
  if (palKind !== 'recent' && palKind !== 'list') palKind = v.startsWith('>') ? 'commands' : v.startsWith(':') ? 'line' : 'files'
  const q = v.replace(/^[>:]\s*/, '')
  if (palKind === 'commands') {
    palItems = COMMANDS.map(([label, keys, run]) => ({ label, detail: keys, run, score: fuzzy(q, label) }))
  } else if (palKind === 'line') {
    const line = parseInt(q, 10)
    palItems = [{ label: active?.model ? (line ? `Go to line ${line}` : `Type a line number between 1 and ${active.model.getLineCount()}`) : 'Open a file first', score: 1,
      run: () => line && active?.model && openFile(active.path, { lineNumber: Math.min(line, active.model.getLineCount()), column: 1 }) }]
  } else if (palKind === 'list') {
    palItems = palProvider(q).filter(Boolean).map(i => ({ score: fuzzy(q, i.label), ...i }))
  } else if (palKind === 'recent') {
    palItems = palRecent.map(f => ({ label: baseName(f), detail: f, icon: iconFor(baseName(f), true), run: e => e?.metaKey ? ask('newWindow', { folder: f }) : openFolder(f), score: fuzzy(q, f) }))
  } else {
    // open tabs first, then every file of the folder
    const paths = [...new Set([...tabs.map(t => t.path).reverse(), ...(palFiles ?? [])])]
    palItems = paths.map(p => {
      const rel = root && p.startsWith(root + '/') ? p.slice(root.length + 1) : p
      return { label: baseName(p), detail: parentOf(rel), icon: iconFor(baseName(p)), run: () => openFile(p), score: fuzzy(q, rel) }
    })
    if (!root && !tabs.length) palItems = [{ label: 'Open a folder to search its files', run: () => openFolder(), score: 1 }]
    else if (palFiles === null) palItems.push({ label: 'Loading files…', score: 0, run: () => {} })
  }
  palItems = palItems.filter(i => i.score >= 0)
  if (q && palKind !== 'line') palItems.sort((a, b) => b.score - a.score)
  palItems = palItems.slice(0, 60)
  palSel = 0
  palList.replaceChildren(...palItems.map((it, i) => {
    const row = document.createElement('div')
    row.className = 'pal-item'
    row.setAttribute('role', 'option')
    row.id = 'pal-' + i
    row.innerHTML = '<span class="label"></span><span class="detail"></span>'
    if (it.icon) row.prepend(Object.assign(document.createElement('img'), { className: 'ficon', src: it.icon, alt: '' }))
    row.querySelector('.label').textContent = it.label
    row.querySelector('.detail').textContent = it.detail ?? ''
    row.onmousemove = () => selectPal(i)
    row.onclick = e => runPal(i, e)
    return row
  }))
  selectPal(0)
}

function selectPal(i) {
  palSel = Math.max(0, Math.min(i, palItems.length - 1))
  palList.querySelectorAll('.pal-item').forEach((r, j) => r.setAttribute('aria-selected', j === palSel))
  palList.children[palSel]?.scrollIntoView({ block: 'nearest' })
  palInput.setAttribute('aria-activedescendant', 'pal-' + palSel)
}
function runPal(i, e) {
  const it = palItems[i]
  if (!it) return
  closePalette()
  it.run(e)
}

palInput.oninput = renderPalette
palInput.onkeydown = e => {
  const move = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key]
  if (move) { e.preventDefault(); selectPal(palSel + move) }
  else if (e.key === 'Enter') { e.preventDefault(); runPal(palSel, e) }
  else if (e.key === 'Escape') { e.preventDefault(); closePalette() }
}
palInput.onblur = () => setTimeout(() => { if (!palette.contains(document.activeElement)) palette.hidden = true }, 100)
