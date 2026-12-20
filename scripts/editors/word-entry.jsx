// The Word editor (eigenpal docx-editor, Apache-2.0) as a browser module: window.DocxApp. Built by scripts/vendor.sh as an ES
// module, so its fonts and layout engine load from the files next to it (no network).
import { createElement as h, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { DocxEditor, useFonts } from '@docx-editor.dev/react'
import { packagedFonts } from '@docx-editor.dev/fonts'
import { setHarfBuzzWasmUrl } from '@docx-editor.dev/core/layout'
import '@docx-editor.dev/core/styles/editor.css'

setHarfBuzzWasmUrl(new URL('./harfbuzz.wasm', import.meta.url).href)

window.DocxApp = {
  // returns the editor's ref: ref.current.save() gives the .docx bytes
  mount(el, { bytes, title, onChange, onSave }) {
    const ref = createRef()
    function App() {
      const fonts = useFonts(packagedFonts())
      return h(DocxEditor, { ref, document: bytes, fonts, mode: 'edit', title, onChange, onSave })
    }
    createRoot(el).render(h(App))
    return ref
  },
}
dispatchEvent(new Event('docx-ready'))
