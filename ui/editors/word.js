// Word documents (.docx) in eigenpal's docx-editor: pages, menus and toolbar like Word. Saving keeps the parts of the file
// it does not edit, so untouched content survives.
let editorRef = null, loading = true
const ready = new Promise(res => window.DocxApp ? res() : addEventListener('docx-ready', res, { once: true }))

handlers.load = async ({ data, name }) => {
  await ready
  editorRef = DocxApp.mount(document.getElementById('app'), {
    bytes: fromBase64(data),
    title: name,
    onChange: () => { if (!loading) host('dirty') },
    onSave: () => host('save-request'), // File › Save in the editor's own menu
  })
  setTimeout(() => { loading = false }, 1500)
  host('loaded')
}
handlers.save = async ({ id }) => {
  const bytes = await editorRef.current.save()
  if (!bytes) throw new Error('the editor could not write the document')
  host('data', { id, data: await toBase64(bytes) })
}
