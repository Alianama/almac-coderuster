// Claude Code, live: what it reads, edits and runs in this folder, from its hooks (src/agent.rs).
// Each edit keeps the file as it was just before, so any change opens as a diff; "Changed files" diffs against the first snapshot.
const agent = { log: [], running: new Map(), changed: new Map(), follow: true, connected: false }
const AGENT_MAX = 300
const agentRel = p => p && root && isUnder(p, root) ? p.slice(root.length + 1) || baseName(p) : p || ''
const AGENT_VERB = { Read: 'Read', Edit: 'Edit', MultiEdit: 'Edit', Write: 'Write', NotebookEdit: 'Edit', Bash: 'Run', Grep: 'Search', Glob: 'Find', WebFetch: 'Fetch', WebSearch: 'Web search', Task: 'Agent', Agent: 'Agent' }

function agentText(e) {
  if (e.file) return agentRel(e.file)
  if (e.command) return e.command
  if (e.pattern) return e.pattern + (e.path ? ' in ' + agentRel(e.path) : '')
  return ''
}

on('agent', e => {
  if (e.event === 'PreToolUse') {
    const row = { kind: 'tool', tool: e.tool, verb: AGENT_VERB[e.tool] || e.tool, text: agentText(e), file: e.file, before: e.before, state: 'run', at: Date.now() }
    if (e.before != null && !agent.changed.has(e.file)) agent.changed.set(e.file, { first: e.before })
    agent.running.set(e.id, row)
    agentPush(row)
    agentStatus(`${row.verb} ${row.text}`)
  } else if (e.event === 'PostToolUse') {
    const row = agent.running.get(e.id) || agentPush({ kind: 'tool', tool: e.tool, verb: AGENT_VERB[e.tool] || e.tool, text: agentText(e), file: e.file })
    agent.running.delete(e.id)
    row.state = e.failed ? 'fail' : 'ok'
    if (e.file && agent.changed.has(e.file) && row.before !== undefined) agentEdited(row)
    else renderAgent()
  } else if (e.event === 'UserPromptSubmit') {
    agentPush({ kind: 'prompt', text: e.prompt || '' })
    agentStatus('Thinking…')
  } else if (e.event === 'Stop') {
    for (const r of agent.running.values()) r.state = 'ok'
    agent.running.clear()
    agentPush({ kind: 'done', text: 'Done' })
    agentStatus(null)
  } else if (e.event === 'SessionStart') {
    agentPush({ kind: 'session', text: 'Session started in ' + agentRel(e.cwd) })
  }
})

function agentPush(row) {
  agent.log.push(row)
  if (agent.log.length > AGENT_MAX) agent.log.splice(0, agent.log.length - AGENT_MAX)
  renderAgent()
  return row
}

// after an edit: refresh the open tabs, keep the result for this row's diff, and show it (Follow) without taking the keyboard
async function agentEdited(row) {
  row.after = await ask('readFile', { path: row.file }).catch(() => '')
  agent.changed.get(row.file).now = row.after
  await reloadCleanTabs()
  if (agent.follow) agentDiff(row.file, agent.changed.get(row.file).first, row.after, false)
  renderAgent()
}

function agentDiff(path, original, modified, focus = true) {
  let t = tabs.find(t => t.kind === 'diff' && t.agent && t.path === path)
  if (!t) tabs.push(t = { path, kind: 'diff', agent: true })
  t.diff = { original, modified }
  show(t, focus)
}

let agentStatusTimer
function agentStatus(text) {
  const el = $('#st-agent')
  clearTimeout(agentStatusTimer)
  el.hidden = false
  el.textContent = '✻ Claude: ' + (text ?? 'done')
  el.title = el.textContent
  el.classList.toggle('busy', text != null)
  if (text == null) agentStatusTimer = setTimeout(() => el.hidden = true, 8000)
}

function renderAgent() {
  const n = agent.changed.size
  $('#agent-badge').hidden = !n
  $('#agent-badge').textContent = n
  if ($('#agent').hidden) return
  $('#agent-connect').hidden = agent.connected
  $('#agent-follow').setAttribute('aria-pressed', agent.follow)
  const files = [...agent.changed].map(([path, c]) => {
    const r = Object.assign(document.createElement('div'), { className: 'git-row', tabIndex: 0, title: path })
    r.append(iconImg(baseName(path)), Object.assign(document.createElement('span'), { className: 'name', textContent: baseName(path) }),
      Object.assign(document.createElement('span'), { className: 'dir muted', textContent: agentRel(parentOf(path)) }),
      Object.assign(document.createElement('span'), { className: 'code', textContent: c.first === '' ? 'A' : 'M' }))
    r.onclick = async () => agentDiff(path, c.first, await ask('readFile', { path }).catch(() => c.now ?? ''))
    return r
  })
  $('#agent-files').replaceChildren(...(n ? [Object.assign(document.createElement('div'), { className: 'git-section', innerHTML: '<span class="title">Changed files</span>' }), ...files] : []))
  const log = $('#agent-log'), atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 4
  log.replaceChildren(...agent.log.map(row => {
    const el = Object.assign(document.createElement('div'), { className: `agent-row ${row.kind} ${row.state || ''}`, title: row.text })
    if (row.kind === 'tool') {
      el.append(Object.assign(document.createElement('span'), { className: 'verb', textContent: row.verb }),
        Object.assign(document.createElement('span'), { className: 'what', textContent: row.text }))
      if (row.after !== undefined) { el.classList.add('link'); el.onclick = () => agentDiff(row.file, row.before, row.after) }
      else if (row.file && row.tool === 'Read') { el.classList.add('link'); el.onclick = () => openFile(row.file) }
    } else el.textContent = row.text
    return el
  }))
  if (atEnd) log.scrollTop = log.scrollHeight
  if (!agent.log.length) log.append(Object.assign(document.createElement('p'), { className: 'muted agent-empty', textContent: 'Run claude in a terminal in this folder: what it reads, edits and runs shows up here.' }))
}

async function loadAgent() {
  agent.connected = await ask('agentStatus').catch(() => false)
  renderAgent()
}

async function agentConnect(on) {
  if (on && !await ask('confirm', { text: 'Connect Claude Code?\n\nThis adds Almac Coderuster hooks to ~/.claude/settings.json (your other settings and hooks stay as they are; a copy is kept in the backups folder). Claude sessions pick it up automatically; restart one if nothing shows.' })) return
  try {
    await ask('agentConnect', { on })
    status(on ? 'Claude Code connected' : 'Claude Code disconnected')
  } catch (e) { status(e.message) }
  loadAgent()
}

$('#agent-connect-btn').onclick = () => agentConnect(true)
$('#agent-follow').onclick = () => { agent.follow = !agent.follow; renderAgent() }
$('#st-agent').onclick = () => showPane('agent')
$('#agent-more').onclick = e => {
  const r = e.currentTarget.getBoundingClientRect()
  showMenu(r.left, r.bottom + 2, [
    ['Clear Activity', '', () => { agent.log = []; agent.changed.clear(); renderAgent() }],
    ['Start Claude in Terminal', '', () => runInTerminal('claude', root)], '-',
    agent.connected ? ['Disconnect Claude Code', '', () => agentConnect(false)] : ['Connect Claude Code…', '', () => agentConnect(true)],
  ])
}

const AGENT_COMMANDS = [
  ['Claude: Show Activity', '', () => showPane('agent')],
  ['Claude: Start in Terminal', '', () => runInTerminal('claude', root)],
  ['Claude: Connect Claude Code', '', () => agentConnect(true)],
  ['Claude: Disconnect Claude Code', '', () => agentConnect(false)],
]
