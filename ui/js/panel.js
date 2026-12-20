// Bottom panel: Terminal and Problems views, maximize. The terminals themselves are in terminal.js.
function showPanel(view = 'terminal') {
  $('#panel').hidden = $('#panel-resize').hidden = false
  document.querySelectorAll('.panel-views [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === view))
  $('#term-view').hidden = view !== 'terminal'
  $('#problems').hidden = view !== 'problems'
  $('.term-actions').hidden = view !== 'terminal'
  if (view === 'problems') renderProblems()
}
const panelView = () => $('#problems').hidden ? 'terminal' : 'problems'
function hidePanel() {
  $('#panel').hidden = $('#panel-resize').hidden = true
  maximizePanel(false)
  editor?.focus()
}
function maximizePanel(on = !$('#work').classList.contains('max-panel')) {
  $('#work').classList.toggle('max-panel', on)
  $('#panel-max').setAttribute('aria-pressed', on)
  $('#panel-max').title = on ? 'Restore Panel Size' : 'Maximize Panel'
  fitAll()
}

// ---- Problems: every diagnostic the language servers and linters reported, by file ----
const SEV = { 8: ['error', '⊗'], 4: ['warning', '⚠'], 2: ['info', 'ⓘ'], 1: ['hint', '·'] }
function renderProblems() {
  const files = [...lsp.diags].map(([uri, byKey]) => [monaco.Uri.parse(uri).fsPath, Object.values(byKey).flat()]).filter(([, l]) => l.length)
  const count = sev => files.reduce((n, [, l]) => n + l.filter(m => m.severity === sev).length, 0)
  const errors = count(8), warnings = count(4)
  $('#st-problems').textContent = `⊗ ${errors}  ⚠ ${warnings}`
  $('#st-problems').classList.toggle('has-errors', errors > 0)
  $('#prob-count').textContent = errors + warnings
  $('#prob-count').hidden = !(errors + warnings)
  if ($('#problems').hidden) return
  if (!files.length) return $('#problems').replaceChildren(Object.assign(document.createElement('p'), { className: 'muted empty', textContent: 'No problems have been detected in the workspace.' }))
  files.sort((a, b) => a[0].localeCompare(b[0]))
  $('#problems').replaceChildren(...files.flatMap(([path, list]) => {
    const head = document.createElement('div')
    head.className = 'hit-file'
    head.innerHTML = '<span class="name"></span><span class="dir"></span><span class="count"></span>'
    head.prepend(iconImg(baseName(path)))
    head.querySelector('.name').textContent = baseName(path)
    head.querySelector('.dir').textContent = root && path.startsWith(root) ? parentOf(path).slice(root.length + 1) : parentOf(path)
    head.querySelector('.count').textContent = list.length
    return [head, ...list.sort((a, b) => b.severity - a.severity || a.startLineNumber - b.startLineNumber).map(m => {
      const row = document.createElement('div')
      row.className = 'problem ' + (SEV[m.severity] ?? SEV[1])[0]
      row.tabIndex = 0
      row.innerHTML = '<span class="sev"></span><span class="msg"></span><span class="src muted"></span>'
      row.querySelector('.sev').textContent = (SEV[m.severity] ?? SEV[1])[1]
      row.querySelector('.msg').textContent = m.message
      row.querySelector('.src').textContent = `${m.source ?? ''}${m.code ? `(${m.code})` : ''} [Ln ${m.startLineNumber}, Col ${m.startColumn}]`
      row.onclick = () => openFile(path, { lineNumber: m.startLineNumber, column: m.startColumn })
      row.onkeydown = e => { if (e.key === 'Enter') row.click() }
      return row
    })]
  }))
}

document.querySelectorAll('.panel-views [data-view]').forEach(b => { b.onclick = () => showPanel(b.dataset.view) })
$('#panel-max').onclick = () => maximizePanel()
$('#term-close').onclick = hidePanel
$('#st-problems').onclick = () => !$('#panel').hidden && panelView() === 'problems' ? hidePanel() : showPanel('problems')
