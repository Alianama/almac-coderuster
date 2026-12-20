// Language Server Protocol client (Rust spawns the servers, see src/lsp.rs).
// A language can have several servers: the first gives completion, hover, definition and formatting; all of them give diagnostics.
// That is how linting works: linters run as language servers (ruff, tflint) and report when a file is opened, changed or saved.
// Rust's on-save check runs clippy. A missing server just stays off (listed in the status bar tooltip).
const LSP_FOR = { rust: ['rust'], typescript: ['ts'], javascript: ['ts'], python: ['python', 'ruff'], go: ['go'], c: ['c'], cpp: ['c'], hcl: ['terraform', 'tflint'], yaml: ['yaml'] }
const LSP_INIT = { rust: { check: { command: 'clippy' } } } // initializationOptions per server
const LSP_KINDS = ['Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module', 'Property', 'Unit', 'Value',
  'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter']
const lsp = { root: null, servers: {}, diags: new Map() } // diags: uri -> key -> markers (kept for files that aren't open too)

lsp.keysOf = lang => LSP_FOR[lang] ?? []
const toRange = r => ({ startLineNumber: r.start.line + 1, startColumn: r.start.character + 1, endLineNumber: r.end.line + 1, endColumn: r.end.character + 1 })
const toPos = p => ({ line: p.lineNumber - 1, character: p.column - 1 })
const lspText = c => typeof c === 'string' ? c : c?.language ? '```' + c.language + '\n' + c.value + '\n```' : c?.value ?? ''
function showLsp() {
  const all = Object.entries(lsp.servers), on = all.filter(([, s]) => s.state !== 'off')
  $('#st-lsp').textContent = on.map(([k, s]) => s.state === 'ready' ? k : `${k}: ${s.state}`).join(' · ')
  $('#st-lsp').title = all.map(([k, s]) => `${k}: ${s.state}`).join('\n')
}

function server(key) {
  if (lsp.servers[key]) return lsp.servers[key]
  const s = lsp.servers[key] = { seq: 0, pending: new Map(), state: 'starting' }
  showLsp()
  s.send = m => ask('lspSend', { key, msg: JSON.stringify({ jsonrpc: '2.0', ...m }) }).catch(() => {})
  s.request = (method, params) => new Promise((res, rej) => { const id = ++s.seq; s.pending.set(id, [res, rej]); s.send({ id, method, params }) })
  const rootUri = monaco.Uri.file(lsp.root).toString()
  s.ready = ask('lspStart', { key, root: lsp.root })
    .then(() => s.request('initialize', {
      processId: null, rootUri, workspaceFolders: [{ uri: rootUri, name: baseName(lsp.root) }], initializationOptions: LSP_INIT[key],
      capabilities: { textDocument: {
        synchronization: { didSave: true },
        completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'] } },
        hover: { contentFormat: ['markdown', 'plaintext'] }, definition: {}, formatting: {}, publishDiagnostics: {},
      }, workspace: { workspaceFolders: true, configuration: true } },
    }))
    .then(r => {
      s.caps = r?.capabilities ?? {}
      s.send({ method: 'initialized', params: {} })
      s.state = 'ready'
      // the server knows the whole project: switch off Monaco's single-file TypeScript checks so errors aren't doubled
      const ts = monaco.languages.typescript ?? monaco.typescript
      if (key === 'ts' && ts) for (const d of [ts.typescriptDefaults, ts.javascriptDefaults]) d?.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: true })
    })
    .catch(() => { s.state = 'off' })
    .finally(showLsp)
  return s
}

// notifications go to every server of the language; ones sent in order stay in order
const notify = (model, method, params) => {
  if (!lsp.root) return
  for (const key of lsp.keysOf(model.getLanguageId())) {
    const s = server(key)
    s.ready.then(() => s.state === 'ready' && s.send({ method, params }))
  }
}
const docId = model => ({ uri: model.uri.toString() })
lsp.open = model => {
  notify(model, 'textDocument/didOpen', { textDocument: { ...docId(model), languageId: model.getLanguageId(), version: model.getVersionId(), text: model.getValue() } })
  applyDiags(model.uri.toString())
}
// shortcut: sends the whole file on every change; fine for source files, switch to incremental edits if huge files lag
lsp.change = model => notify(model, 'textDocument/didChange', { textDocument: { ...docId(model), version: model.getVersionId() }, contentChanges: [{ text: model.getValue() }] })
lsp.save = model => notify(model, 'textDocument/didSave', { textDocument: docId(model), text: model.getValue() })
lsp.close = model => notify(model, 'textDocument/didClose', { textDocument: docId(model) })

// a new folder: stop the old servers, start fresh ones as files open
lsp.reset = (root, models) => {
  for (const key of Object.keys(lsp.servers)) ask('lspStop', { key })
  lsp.servers = {}
  lsp.diags.clear()
  lsp.root = root
  showLsp()
  renderProblems()
  models.forEach(lsp.open)
}

async function lspRequest(model, method, params) {
  const s = lsp.root && lsp.servers[lsp.keysOf(model.getLanguageId())[0]]
  if (!s) return null
  await s.ready
  return s.state === 'ready' ? s.request(method, { textDocument: docId(model), ...params }).catch(() => null) : null
}

// ---- diagnostics: editor markers + the Problems panel ----
function applyDiags(uri) {
  const model = monaco.editor.getModel(monaco.Uri.parse(uri))
  if (!model) return
  for (const [key, markers] of Object.entries(lsp.diags.get(uri) ?? {})) monaco.editor.setModelMarkers(model, 'lsp:' + key, markers)
}
function setDiags(key, uri, diagnostics) {
  const byKey = lsp.diags.get(uri) ?? {}
  byKey[key] = diagnostics.map(d => ({ ...toRange(d.range), message: d.message, source: d.source ?? key, code: typeof d.code === 'object' ? d.code?.value : d.code, severity: [8, 8, 4, 2, 1][d.severity ?? 1] }))
  lsp.diags.set(uri, byKey)
  const model = monaco.editor.getModel(monaco.Uri.parse(uri))
  if (model) monaco.editor.setModelMarkers(model, 'lsp:' + key, byKey[key])
  clearTimeout(setDiags.t)
  setDiags.t = setTimeout(renderProblems, 100)
}

on('lsp', ({ key, msg }) => {
  const s = lsp.servers[key], m = JSON.parse(msg)
  if (!s) return
  if (m.id != null && !m.method) {
    const p = s.pending.get(m.id)
    s.pending.delete(m.id)
    if (p) m.error ? p[1](new Error(m.error.message)) : p[0](m.result)
  } else if (m.method === 'textDocument/publishDiagnostics') {
    setDiags(key, m.params.uri, m.params.diagnostics)
  } else if (m.method === 'window/showMessage' && m.params.type <= 2) {
    status(`${key}: ${m.params.message}`)
  } else if (m.id != null) {
    // requests from the server (configuration, progress...): answer with empty defaults
    s.send({ id: m.id, result: m.method === 'workspace/configuration' ? m.params.items.map(() => null) : null })
  }
})
on('lsp-exit', key => {
  const s = lsp.servers[key]
  if (!s) return
  s.state = 'stopped'
  s.pending.forEach(p => p[1](new Error('server stopped')))
  showLsp()
})

function registerLspProviders() {
  const K = monaco.languages.CompletionItemKind
  for (const lang of Object.keys(LSP_FOR)) {
    monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters: ['.', ':', '>', '/', '"', "'", '<', '@'],
      async provideCompletionItems(model, pos) {
        const r = await lspRequest(model, 'textDocument/completion', { position: toPos(pos) })
        if (!r) return null
        const word = model.getWordUntilPosition(pos)
        const range = new monaco.Range(pos.lineNumber, word.startColumn, pos.lineNumber, word.endColumn)
        return { suggestions: (Array.isArray(r) ? r : r.items || []).map(i => {
          const edit = i.textEdit?.range ?? i.textEdit?.insert
          return {
            label: i.label, kind: K[LSP_KINDS[i.kind - 1]] ?? K.Text, detail: i.detail, sortText: i.sortText, filterText: i.filterText,
            documentation: i.documentation && { value: lspText(i.documentation) },
            insertText: i.textEdit?.newText ?? i.insertText ?? i.label,
            insertTextRules: i.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : 0,
            range: edit ? toRange(edit) : range,
          }
        }) }
      },
    })
    monaco.languages.registerHoverProvider(lang, {
      async provideHover(model, pos) {
        const r = await lspRequest(model, 'textDocument/hover', { position: toPos(pos) })
        if (!r?.contents) return null
        return { contents: [r.contents].flat().map(c => ({ value: lspText(c) })), range: r.range && toRange(r.range) }
      },
    })
    monaco.languages.registerDefinitionProvider(lang, {
      async provideDefinition(model, pos) {
        const r = await lspRequest(model, 'textDocument/definition', { position: toPos(pos) })
        const locs = [r ?? []].flat().map(l => ({ uri: monaco.Uri.parse(l.uri ?? l.targetUri), range: toRange(l.range ?? l.targetSelectionRange) }))
        // Monaco can only jump to a file it has a model for: load the target files first
        await Promise.all(locs.map(l => monaco.editor.getModel(l.uri) || ask('readFile', { path: l.uri.fsPath })
          .then(text => monaco.editor.getModel(l.uri) || monaco.editor.createModel(text, undefined, l.uri)).catch(() => {})))
        return locs
      },
    })
    // Format Document (⇧⌥F) through the language server (rustfmt, gofmt, prettier in tsserver...)
    monaco.languages.registerDocumentFormattingEditProvider(lang, {
      async provideDocumentFormattingEdits(model, options) {
        const r = await lspRequest(model, 'textDocument/formatting', { options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } })
        return (r ?? []).map(e => ({ range: toRange(e.range), text: e.newText }))
      },
    })
  }
}
