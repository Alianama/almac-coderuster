// Color themes: the Almac skins (from Almac Browser) and the original VS Code themes.
// UI colors live in css/themes.css ([data-theme]); the editor theme is built here from those colors plus a syntax palette.
// vscode: Monaco's own theme, unchanged; flat: VS Code's flat look instead of pixel borders.
const THEMES = [
  { id: 'classic', name: 'Almac Classic' }, // follows macOS light / dark
  { id: 'pastel', name: 'Pastel', light: true, syntax: { comment: '9b87a8', keyword: 'b04fd1', string: '2e8b57', number: 'd9480f', type: '0e7490', tag: 'be185d', attr: 'a16207', muted: '7a6488' } },
  { id: 'midnight', name: 'Midnight', syntax: { comment: '5f6ba0', keyword: '8ab4ff', string: '7ee0b5', number: 'ffb86b', type: '6fd3ff', tag: 'ff7a90', attr: 'ffd166', muted: '8f9bd0' } },
  { id: 'horror', name: 'Horror', syntax: { comment: '7a4a4a', keyword: 'ff4d4d', string: 'd9a3a3', number: 'ff8c42', type: 'e06666', tag: 'ff4d4d', attr: 'ffb3b3', muted: 'b07b7b' } },
  { id: 'gaming', name: 'Gaming', syntax: { comment: '6a5a9a', keyword: 'ff00c8', string: '00ffa3', number: 'ffe600', type: '00e5ff', tag: 'ff00c8', attr: 'ffe600', muted: 'a58fd8' } },
  { id: 'gameboy', name: 'Game Boy', light: true, syntax: { comment: '4f7a1f', keyword: '0f380f', string: '306230', number: '1e4d1e', type: '0f380f', tag: '0f380f', attr: '306230', muted: '306230' } },
  { id: 'terminal', name: 'Terminal', syntax: { comment: '2f7a40', keyword: '33ff66', string: 'a8ffb8', number: 'd4ff7d', type: '7dffd4', tag: '33ff66', attr: 'a8ffb8', muted: '3fae5a' } },
  { id: 'synthwave', name: 'Synthwave', syntax: { comment: '8a6aa8', keyword: 'ff71ce', string: '72f1b8', number: 'ff9f43', type: '36f9f6', tag: 'fe4450', attr: 'fede5d', muted: 'c79bd8' } },
  { id: 'dark-modern', name: 'VS Code Dark Modern', flat: true, vscode: 'vs-dark' },
  { id: 'light-modern', name: 'VS Code Light Modern', flat: true, light: true, vscode: 'vs' },
  { id: 'dark-plus', name: 'VS Code Dark+', flat: true, vscode: 'vs-dark' },
  { id: 'light-plus', name: 'VS Code Light+', flat: true, light: true, vscode: 'vs' },
  { id: 'hc-black', name: 'VS Code High Contrast', flat: true, vscode: 'hc-black' },
]
const CLASSIC_SYNTAX = {
  dark: { comment: '6b7194', keyword: 'b07cff', string: 'a7f070', number: 'ff9f43', type: '7eebd3', tag: 'ff6b7a', attr: 'ffc93c', muted: '9aa0bd' },
  light: { comment: '8a8f98', keyword: '7c3aed', string: '2f8f2f', number: 'c2410c', type: '0f766e', tag: 'be123c', attr: 'a16207', muted: '4b5563' },
}
let theme = THEMES[0]
const systemDark = matchMedia('(prefers-color-scheme: dark)')
const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

function editorThemeName() {
  const t = theme, light = t.id === 'classic' ? !systemDark.matches : !!t.light
  const c = t.syntax ?? CLASSIC_SYNTAX[light ? 'light' : 'dark']
  const colors = {
    'editor.background': cssVar('--panel'), 'editor.foreground': cssVar('--text'),
    'editor.lineHighlightBackground': cssVar('--active'), 'editor.lineHighlightBorder': cssVar('--active'),
    'editorLineNumber.foreground': cssVar('--muted') + '99', 'editorLineNumber.activeForeground': cssVar('--accent'),
    'editorCursor.foreground': cssVar('--accent'), 'editor.selectionBackground': cssVar('--accent') + '44',
    'editorWidget.background': cssVar('--panel'), 'editorWidget.border': cssVar('--border'),
    'editorSuggestWidget.background': cssVar('--panel'), 'editorSuggestWidget.selectedBackground': cssVar('--accent') + '44',
    'editorIndentGuide.background1': cssVar('--line'),
  }
  if (t.vscode) {
    if (!t.id.endsWith('modern')) return t.vscode // Dark+, Light+, High Contrast: Monaco ships them as they are
    monaco.editor.defineTheme(t.id, { base: t.vscode, inherit: true, rules: [], colors: { 'editor.background': cssVar('--panel'), 'editor.lineHighlightBorder': cssVar('--line') } })
    return t.id
  }
  monaco.editor.defineTheme('almac-' + t.id, { base: light ? 'vs' : 'vs-dark', inherit: true, colors, rules: [
    { token: 'comment', foreground: c.comment, fontStyle: 'italic' }, { token: 'keyword', foreground: c.keyword },
    { token: 'string', foreground: c.string }, { token: 'number', foreground: c.number }, { token: 'regexp', foreground: c.number },
    { token: 'type', foreground: c.type }, { token: 'type.identifier', foreground: c.type }, { token: 'constant', foreground: c.number },
    { token: 'tag', foreground: c.tag }, { token: 'attribute.name', foreground: c.attr }, { token: 'delimiter', foreground: c.muted },
  ] })
  return 'almac-' + t.id
}

function applyTheme(id, save = true) {
  theme = THEMES.find(t => t.id === id) ?? THEMES[0]
  const root = document.documentElement
  if (theme.id === 'classic') delete root.dataset.theme
  else root.dataset.theme = theme.id
  root.classList.toggle('flat', !!theme.flat)
  root.style.colorScheme = theme.id === 'classic' ? 'light dark' : theme.light ? 'light' : 'dark'
  if (window.monaco) monaco.editor.setTheme(editorThemeName())
  $('#theme-btn').textContent = theme.name
  dispatchEvent(new Event('themechange'))
  if (save) ask('setTheme', { theme: theme.id })
}
systemDark.addEventListener('change', () => theme.id === 'classic' && applyTheme('classic', false))

function openThemeMenu() {
  const menu = $('#theme-menu')
  if (!menu.hidden) return closeThemeMenu()
  const before = theme.id
  menu.replaceChildren(...THEMES.map(t => {
    const b = document.createElement('button')
    b.setAttribute('role', 'menuitemradio')
    b.setAttribute('aria-checked', t.id === theme.id)
    b.innerHTML = '<span class="swatch"><i></i><i></i><i></i></span><span></span>'
    b.firstChild.dataset.theme = t.id // the swatch uses that theme's own colors
    b.lastChild.textContent = t.name
    b.onmouseenter = b.onfocus = () => applyTheme(t.id, false) // live preview
    b.onclick = () => { applyTheme(t.id); closeThemeMenu(false) }
    return b
  }))
  menu.hidden = false
  menu.onkeydown = e => {
    if (e.key === 'Escape') { applyTheme(before, false); closeThemeMenu() }
    const items = [...menu.children], i = items.indexOf(document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus() }
  }
  menu.dataset.before = before
  menu.querySelector('[aria-checked="true"]').focus()
}
function closeThemeMenu(restore = true) {
  const menu = $('#theme-menu')
  if (menu.hidden) return
  if (restore && menu.dataset.before && theme.id !== menu.dataset.before) applyTheme(menu.dataset.before, false)
  menu.hidden = true
  $('#theme-btn').focus()
}
addEventListener('mousedown', e => { if (!e.target.closest('#theme-menu, #theme-btn')) closeThemeMenu() })
