// Built-in viewers, no extensions needed: Markdown preview, older spreadsheet formats, images, git diffs. All read-only.
// .xlsx, .docx and draw.io files open in full editors instead (docs.js).
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp' }
// macro workbooks and older formats stay read-only: the editor would save them as plain .xlsx and drop the macros
const SHEET_EXT = ['xlsm', 'xlsb', 'xls', 'ods']

function kindOf(path) {
  const name = baseName(path).toLowerCase(), ext = name.split('.').pop()
  if (name.endsWith('.drawio') || name.endsWith('.dio') || name.endsWith('.drawio.xml')) return 'drawio'
  if (ext === 'xlsx') return 'excel'
  if (ext === 'docx') return 'word'
  if (SHEET_EXT.includes(ext)) return 'sheet'
  if (IMAGE_TYPES[ext]) return 'image'
  return 'text'
}
const isMarkdown = path => /\.(md|markdown|mdx)$/i.test(path)

async function renderViewer(tab, el) {
  disposeDiff()
  el.replaceChildren()
  try {
    if (tab.kind === 'diff') return diffView(tab, el)
    if (tab.preview) return markdownPreview(tab.model.getValue(), el)
    if (tab.kind === 'image') return imageView(tab.path, el)
    if (tab.kind === 'sheet') return sheetView(tab.path, el)
  } catch (e) {
    el.append(Object.assign(document.createElement('p'), { className: 'viewer-error', textContent: e.message }))
  }
}

// the preview takes the theme's colours when it is drawn: draw it again when the theme changes
addEventListener('themechange', () => { if (active?.preview) renderViewer(active, $('#viewer')) })

// git diff (Source Control): Monaco's side-by-side diff, read-only
let diffEditor = null
function diffView(tab, el) {
  const lang = monaco.languages.getLanguages().find(l => l.extensions?.some(e => tab.path.toLowerCase().endsWith(e)))?.id
  const box = Object.assign(document.createElement('div'), { className: 'diff-view' })
  el.append(box)
  diffEditor = monaco.editor.createDiffEditor(box, { readOnly: true, originalEditable: false, automaticLayout: true, fontFamily: cssVar('--font-code'), fontSize: 13, minimap: { enabled: false }, scrollBeyondLastLine: false })
  diffEditor.setModel({ original: monaco.editor.createModel(tab.diff.original, lang), modified: monaco.editor.createModel(tab.diff.modified, lang) })
}
function disposeDiff() {
  if (!diffEditor) return
  const m = diffEditor.getModel()
  diffEditor.dispose()
  m?.original.dispose()
  m?.modified.dispose()
  diffEditor = null
}

// a sandboxed frame without scripts: HTML inside the Markdown can't run code or reach window.ipc
function markdownPreview(text, el) {
  const css = getComputedStyle(document.body)
  const frame = document.createElement('iframe')
  frame.className = 'md-frame'
  frame.sandbox = 'allow-popups allow-popups-to-escape-sandbox'
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>
    html { background: ${css.getPropertyValue('--panel')} }
    body { font: 15px/1.6 -apple-system, system-ui, sans-serif; color: ${css.getPropertyValue('--text')}; max-width: 860px; margin: 32px auto; padding: 0 28px; }
    a { color: ${css.getPropertyValue('--accent')} } img { max-width: 100% }
    code, pre { font: 13px/1.5 ui-monospace, Menlo, monospace; background: ${css.getPropertyValue('--field')}; border-radius: 6px }
    code { padding: 1px 5px } pre { padding: 12px 14px; overflow: auto } pre code { padding: 0; background: none }
    table { border-collapse: collapse } td, th { border: 1px solid ${css.getPropertyValue('--line')}; padding: 4px 10px }
    blockquote { margin: 0; padding-left: 14px; border-left: 3px solid ${css.getPropertyValue('--accent')}; opacity: .85 }
    </style>${marked.parse(text)}`
  el.append(frame)
}

async function imageView(path, el) {
  const b64 = await ask('readBase64', { path })
  const img = Object.assign(document.createElement('img'), { className: 'image-view', alt: baseName(path) })
  img.src = `data:${IMAGE_TYPES[path.split('.').pop().toLowerCase()]};base64,${b64}`
  el.append(img)
}

async function sheetView(path, el) {
  const sheets = await ask('readSheets', { path })
  const bar = Object.assign(document.createElement('div'), { className: 'sheet-tabs' })
  const wrap = Object.assign(document.createElement('div'), { className: 'sheet-wrap' })
  const show = (s, btn) => {
    bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === btn))
    const table = document.createElement('table')
    table.className = 'sheet'
    s.rows.forEach((r, i) => {
      const tr = table.insertRow()
      tr.insertCell().outerHTML = `<th>${i + 1}</th>`
      r.forEach(v => { tr.insertCell().textContent = v })
    })
    wrap.replaceChildren(table)
    if (s.cut) wrap.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Showing the first 5,000 rows.' }))
  }
  sheets.forEach((s, i) => {
    const b = Object.assign(document.createElement('button'), { textContent: s.name, onclick: () => show(s, b) })
    bar.append(b)
    if (i === 0) show(s, b)
  })
  el.append(wrap, bar)
}
