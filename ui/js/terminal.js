// Terminals (⌘J): several terminals, listed on the right of the panel like VS Code; each can be split into side-by-side panes. Each pane is a login shell in a PTY (src/term.rs),
// started in the open folder, so aws, gcloud, terraform, kubectl... work as in Terminal.
const groups = [] // { el, panes: [pane] }; pane = { id, term, fit, el, title, group }
let activeGroup = null, focusedPane = null, termCount = 0

const termTheme = () => ({ background: cssVar('--panel'), foreground: cssVar('--text'), cursor: cssVar('--accent'), cursorAccent: cssVar('--panel'), selectionBackground: cssVar('--accent') + '55' })
const panelOpen = () => !$('#panel').hidden

async function toggleTerminal(show = !panelOpen() || panelView() !== 'terminal') {
  if (!show) return hidePanel()
  showPanel('terminal')
  if (!groups.length) return newTerminal()
  fitAll()
  focusedPane?.term.focus()
}

async function newPane(group, cwd = root || '') {
  const el = document.createElement('div')
  el.className = 'term-pane'
  group.el.append(el)
  const term = new Terminal({ fontFamily: cssVar('--font-code'), fontSize: 12, cursorBlink: true, theme: termTheme(), scrollback: 5000 })
  const fit = new FitAddon.FitAddon()
  term.loadAddon(fit)
  term.open(el)
  fit.fit()
  const pane = { id: null, term, fit, el, group, title: `zsh ${++termCount}` }
  group.panes.push(pane)
  el.addEventListener('focusin', () => { if (focusedPane !== pane) { focusPane(pane); renderTermTabs() } })
  term.onTitleChange(t => { pane.title = t.split(/[:@]/).pop().trim() || pane.title; renderTermTabs() })
  term.onData(data => pane.id && ask('termWrite', { id: pane.id, data }))
  term.onResize(({ cols, rows }) => pane.id && ask('termResize', { id: pane.id, cols, rows }))
  // ⌘K clears like Terminal.app; the rest of the panel keys are in app.js
  term.attachCustomKeyEventHandler(e => !(e.type === 'keydown' && e.metaKey && e.key === 'k' && (term.clear(), true)))
  try { pane.id = await ask('termStart', { cwd, cols: term.cols, rows: term.rows }) }
  catch (e) { term.write(`\x1b[31m${e.message}\x1b[0m\r\n`) }
  focusPane(pane)
  term.focus()
  return pane
}

async function newTerminal(cwd) {
  showPanel('terminal')
  const el = document.createElement('div')
  el.className = 'term-group'
  $('#term-groups').append(el)
  const group = { el, panes: [] }
  groups.push(group)
  showGroup(group)
  await newPane(group, cwd)
  renderTermTabs()
}

async function splitTerminal() {
  if (!activeGroup) return newTerminal()
  await newPane(activeGroup, undefined)
  fitAll()
  renderTermTabs()
}

function killPane(pane = focusedPane) {
  if (!pane) return
  if (pane.id) ask('termKill', { id: pane.id })
  pane.term.dispose()
  pane.el.remove()
  const g = pane.group
  g.panes.splice(g.panes.indexOf(pane), 1)
  if (!g.panes.length) {
    groups.splice(groups.indexOf(g), 1)
    g.el.remove()
    if (activeGroup === g) showGroup(groups.at(-1) ?? null)
  }
  if (focusedPane === pane) focusPane(activeGroup?.panes.at(-1) ?? null)
  // a terminal window closes with its last terminal; the panel just hides
  if (!groups.length) document.body.classList.contains('terminal-mode') ? ask('closeWindow') : hidePanel()
  fitAll()
  renderTermTabs()
}

function showGroup(g) {
  activeGroup = g
  groups.forEach(x => { x.el.hidden = x !== g })
  if (g) { fitAll(); focusPane(g.panes.at(-1)); focusedPane?.term.focus() }
  renderTermTabs()
}

function focusPane(p) {
  focusedPane = p ?? null
  document.querySelectorAll('.term-pane').forEach(el => el.classList.toggle('focus', el === p?.el))
}

const fitAll = () => requestAnimationFrame(() => activeGroup?.panes.forEach(p => p.fit.fit()))

// the list on the right: one row per terminal, split panes indented under their first one (shown once there are two or more)
function renderTermTabs() {
  const panes = groups.flatMap(g => g.panes)
  $('#term-tabs').hidden = panes.length < 2
  $('#term-tabs').replaceChildren(...groups.flatMap(g => g.panes.map((p, i) => {
    const b = document.createElement('div')
    b.className = 'term-tab' + (p === focusedPane ? ' on' : '') + (g.panes.length > 1 ? ' split' : '')
    b.setAttribute('role', 'tab')
    b.tabIndex = 0
    b.innerHTML = '<span class="tree"></span><span class="glyph">&gt;_</span><span class="title"></span><button class="kill" aria-label="Kill Terminal">×</button>'
    b.querySelector('.tree').textContent = g.panes.length < 2 ? '' : i === 0 ? '┌' : i === g.panes.length - 1 ? '└' : '├'
    b.querySelector('.title').textContent = p.title
    b.onclick = e => {
      if (e.target.closest('.kill')) return killPane(p)
      showGroup(g)
      focusPane(p)
      p.term.focus()
      renderTermTabs()
    }
    return b
  })))
  fitAll()
}

// type a command into the focused terminal (a new one if there is none) and run it; cwd first, quoted for the shell
const shellQuote = s => `'${s.replace(/'/g, `'\\''`)}'`
async function runInTerminal(cmd, cwd) {
  if (!groups.length) await newTerminal(cwd || undefined)
  else showPanel('terminal')
  const p = focusedPane ?? activeGroup.panes[0]
  if (!p?.id) return status('The terminal is not running')
  ask('termWrite', { id: p.id, data: (cwd ? `cd ${shellQuote(cwd)} && ` : '') + cmd + '\r' })
  p.term.focus()
}

on('term', ({ id, data }) => {
  const p = groups.flatMap(g => g.panes).find(p => p.id === id)
  if (p) p.term.write(Uint8Array.from(atob(data), c => c.charCodeAt(0)))
})
// the shell exited (`exit`, ^D): close its pane like VS Code
on('term-exit', id => {
  const p = groups.flatMap(g => g.panes).find(p => p.id === id)
  if (p) { p.id = null; killPane(p) } else ask('termKill', { id })
})

new ResizeObserver(() => panelOpen() && fitAll()).observe($('#term-groups'))
addEventListener('themechange', () => groups.forEach(g => g.panes.forEach(p => { p.term.options.theme = termTheme() })))

// drag the line above the panel to resize it
$('#panel-resize').onmousedown = e => {
  e.preventDefault()
  const start = e.clientY, h = $('#panel').offsetHeight, max = $('#work').offsetHeight - 120
  const move = ev => { $('#panel').style.height = Math.max(90, Math.min(max, h + start - ev.clientY)) + 'px' }
  const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); fitAll() }
  addEventListener('mousemove', move)
  addEventListener('mouseup', up)
}
$('#term-new').onclick = () => newTerminal()
$('#term-split').onclick = () => splitTerminal()
$('#term-kill').onclick = () => killPane()
$('#term-window').onclick = () => ask('newWindow', { terminal: true, cwd: root || '' })
