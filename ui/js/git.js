// Source Control like VS Code: changes, stage / unstage / discard, diff, commit, push / pull / sync, branches, stash.
// Everything runs the user's own git (src/git.rs), so their config, credential helper and ssh keys apply.
let gitState = null, gitTimer = null
const gitRoot = () => {
  const p = (gitState?.prefix ?? '').replace(/\/$/, '')
  return p ? root.slice(0, root.length - p.length).replace(/\/$/, '') : root
}
// paths from `git status` are relative to the repository root, which can be above the open folder
const gitTop = (...args) => ask('git', { args: ['-C', gitRoot(), ...args] })
const refreshGit = () => { clearTimeout(gitTimer); gitTimer = setTimeout(loadGit, 150) }

async function loadGit() {
  if (!root || document.body.classList.contains('terminal-mode')) gitState = null
  else try { gitState = await ask('gitStatus') } catch (e) { gitState = { repo: false, error: e.message } }
  renderGit()
}

const GIT_CODES = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Untracked', T: 'Type changed', '!': 'Conflict' }

function renderGit() {
  const s = gitState, repo = !!s?.repo
  const n = repo ? s.staged.length + s.changes.length : 0
  $('#git-badge').hidden = !n
  $('#git-badge').textContent = n > 99 ? '99+' : n
  $('#st-branch').hidden = !repo
  if (repo) $('#st-branch').textContent = `⎇ ${s.branch}` + (s.behind || s.ahead ? `  ↓${s.behind} ↑${s.ahead}` : '')
  $('#git-commit').hidden = !repo
  $('#git-more').hidden = $('#git-refresh').hidden = !repo
  const body = $('#git-body')
  if (!root) return body.replaceChildren(note('Open a folder to use source control.'))
  if (!repo) {
    const b = Object.assign(document.createElement('button'), { className: 'btn', textContent: 'Initialize Repository' })
    b.onclick = () => gitOp('Initialize repository', () => ask('git', { args: ['init'] }))
    return body.replaceChildren(note(s?.error ?? 'The folder is not a git repository.'), b)
  }
  const sync = $('#git-sync')
  sync.hidden = !!s.upstream && !s.ahead && !s.behind
  sync.textContent = s.upstream ? `⟳ Sync Changes  ↓${s.behind} ↑${s.ahead}` : '↑ Publish Branch'
  body.replaceChildren(
    ...(s.staged.length ? section('Staged Changes', s.staged, true) : []),
    ...section('Changes', s.changes, false),
  )
  if (!n) body.append(note('No changes.'))
}

const note = text => Object.assign(document.createElement('p'), { className: 'muted git-note', textContent: text })

function section(title, items, staged) {
  if (!items.length && !staged) return []
  const head = document.createElement('div')
  head.className = 'git-section'
  head.innerHTML = '<span class="title"></span><span class="acts"></span><span class="badge"></span>'
  head.querySelector('.title').textContent = title
  head.querySelector('.badge').textContent = items.length
  head.querySelector('.acts').append(staged
    ? act('−', 'Unstage All Changes', () => gitOp('Unstage all', unstageAll))
    : act('+', 'Stage All Changes', () => gitOp('Stage all', () => gitTop('add', '-A'))))
  return [head, ...items.map(it => gitRow(it, staged))]
}

function act(text, label, run) {
  const b = Object.assign(document.createElement('button'), { className: 'icon', textContent: text, title: label })
  b.setAttribute('aria-label', label)
  b.onclick = e => { e.stopPropagation(); run() }
  return b
}

function gitRow(it, staged) {
  const row = document.createElement('div')
  row.className = 'git-row'
  row.tabIndex = 0
  row.title = `${it.path} • ${GIT_CODES[it.code] ?? it.code}`
  row.innerHTML = '<span class="name"></span><span class="dir muted"></span><span class="acts"></span><span class="code"></span>'
  row.prepend(iconImg(baseName(it.path)))
  row.querySelector('.name').textContent = baseName(it.path)
  row.querySelector('.dir').textContent = parentOf('/' + it.path).slice(1)
  row.querySelector('.code').textContent = it.code
  row.querySelector('.code').dataset.code = it.code
  const abs = gitRoot() + '/' + it.path
  row.querySelector('.acts').append(
    act('⎘', 'Open File', () => openFile(abs)),
    ...(staged ? [act('−', 'Unstage Changes', () => gitOp('Unstage', () => unstage(it.path)))]
      : [act('↺', 'Discard Changes', () => discard(it)), act('+', 'Stage Changes', () => gitOp('Stage', () => gitTop('add', '--', it.path)))]),
  )
  row.onclick = () => openDiff(it, staged)
  row.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); row.click() } }
  return row
}

// a repository without commits has no HEAD to restore from
const unstage = path => gitTop('restore', '--staged', '--', path).catch(() => gitTop('rm', '--cached', '-q', '--', path))
const unstageAll = () => gitTop('reset', '-q').catch(() => gitTop('rm', '--cached', '-r', '-q', '.'))

async function discard(it) {
  const abs = gitRoot() + '/' + it.path
  const untracked = it.code === 'U'
  const text = untracked ? `Move the new file "${baseName(it.path)}" to the Trash?` : `Discard the changes in "${baseName(it.path)}"? This can't be undone.`
  if (!await ask('confirm', { text })) return
  await gitOp('Discard', () => untracked ? ask('trash', { path: abs }) : gitTop('restore', '--', it.path))
  if (untracked) tabs.filter(t => t.path === abs).forEach(t => closeTab(t, true))
  reloadTree()
}

// run a git step: progress and errors show in the pane and the status bar; afterwards the view and clean tabs catch up
async function gitOp(label, run) {
  $('#git-error').hidden = true
  status(`${label}…`)
  document.body.classList.add('git-busy')
  try {
    await run()
    status(`${label}: done`)
    return true
  } catch (e) {
    $('#git-error').textContent = `${label} failed: ${e.message}`
    $('#git-error').hidden = false
    status(`${label} failed`)
    return false
  } finally {
    document.body.classList.remove('git-busy')
    await reloadCleanTabs()
    loadGit()
  }
}

// pull, checkout, stash, discard change files on disk: open files without unsaved edits follow them
async function reloadCleanTabs() {
  for (const t of tabs.filter(t => t.model && !isDirty(t))) {
    const text = await ask('readFile', { path: t.path }).catch(() => null)
    if (text !== null && text !== t.model.getValue()) {
      t.model.setValue(text)
      t.saved = t.model.getAlternativeVersionId()
    }
  }
  renderTabs()
}

async function gitCommit() {
  const s = gitState
  if (!s?.repo) return showPane('git')
  const msg = $('#git-msg').value.trim()
  if (!msg) { showPane('git'); $('#git-msg').focus(); return status('Type a commit message first') }
  const dirty = tabs.filter(isDirty).length
  if (dirty && await ask('confirm', { text: `${dirty} file(s) have unsaved changes. Save them before committing?` })) await saveAll()
  await loadGit()
  if (!gitState.staged.length) {
    if (!gitState.changes.length) return status('Nothing to commit')
    if (!await ask('confirm', { text: 'There are no staged changes. Stage all changes and commit them?' })) return
    if (!await gitOp('Stage all', () => gitTop('add', '-A'))) return
  }
  if (await gitOp('Commit', () => gitTop('commit', '-m', msg))) $('#git-msg').value = ''
}

const gitPush = () => gitOp('Push', () => gitState?.upstream ? gitTop('push') : gitTop('push', '-u', 'origin', 'HEAD'))
const gitPull = () => gitOp('Pull', () => gitTop('pull'))
const gitFetch = () => gitOp('Fetch', () => gitTop('fetch', '--all', '--prune'))
const gitSync = async () => { if (!gitState?.upstream) return gitPush(); if (await gitPull()) await gitPush() }

async function gitBranches() {
  if (!gitState?.repo) return status('Not a git repository')
  const refs = (await gitTop('for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes').catch(() => '')).split('\n').filter(Boolean)
  const local = refs.filter(r => r.startsWith('refs/heads/')).map(r => r.slice(11))
  const remote = refs.filter(r => r.startsWith('refs/remotes/') && !r.endsWith('/HEAD')).map(r => r.slice(13))
  openPalette('list', q => [
    q && { label: `+ Create new branch "${q}"`, score: 0, run: () => gitOp('Create branch', () => gitTop('switch', '-c', q)) },
    ...local.map(b => ({ label: b, detail: b === gitState.branch ? 'current' : '', run: () => gitOp('Checkout', () => gitTop('switch', b)) })),
    ...remote.map(r => ({ label: r, detail: 'remote branch', run: () => {
      const name = r.slice(r.indexOf('/') + 1)
      return gitOp('Checkout', () => local.includes(name) ? gitTop('switch', name) : gitTop('switch', '--track', r))
    } })),
  ], 'Select a branch to checkout, or type a name to create one')
}

function gitCreateBranch() {
  if (!gitState?.repo) return status('Not a git repository')
  openPalette('list', q => [q
    ? { label: `+ Create new branch "${q}"`, run: () => gitOp('Create branch', () => gitTop('switch', '-c', q)) }
    : { label: 'Type a name for the new branch', run: () => {} }], 'New branch name')
}

async function gitUndoCommit() {
  if (await ask('confirm', { text: 'Undo the last commit? Its changes stay in your files, staged.' })) gitOp('Undo last commit', () => gitTop('reset', '--soft', 'HEAD~1'))
}

const GIT_COMMANDS = [
  ['Git: Commit', '⌘Enter', gitCommit], ['Git: Push', '', gitPush], ['Git: Pull', '', gitPull], ['Git: Fetch', '', gitFetch], ['Git: Sync', '', gitSync],
  ['Git: Checkout to…', '', gitBranches], ['Git: Create Branch…', '', gitCreateBranch],
  ['Git: Stash (Include Untracked)', '', () => gitOp('Stash', () => gitTop('stash', 'push', '-u'))], ['Git: Pop Latest Stash', '', () => gitOp('Pop stash', () => gitTop('stash', 'pop'))],
  ['Git: Undo Last Commit', '', gitUndoCommit], ['Git: Stage All Changes', '', () => gitOp('Stage all', () => gitTop('add', '-A'))],
  ['Git: Show Log in Terminal', '', () => runInTerminal('git log --oneline --graph --decorate -n 40', root)],
  ['Git: Initialize Repository', '', () => gitOp('Initialize repository', () => ask('git', { args: ['init'] }))],
]

// the diff of a changed file in a read-only tab, like VS Code's "file (Working Tree)"
async function openDiff(it, staged) {
  const path = gitRoot() + '/' + it.path
  const gitShow = spec => gitTop('show', spec).catch(() => '')
  const original = it.code === 'U' || it.code === 'A' ? '' : await gitShow((staged || it.code === '!' ? 'HEAD' : '') + ':' + it.path)
  const modified = staged ? await gitShow(':' + it.path) : it.code === 'D' ? '' : await ask('readFile', { path }).catch(e => `(${e.message})`)
  let t = tabs.find(t => t.kind === 'diff' && t.path === path && t.staged === staged)
  if (!t) tabs.push(t = { path, kind: 'diff', staged })
  t.diff = { original, modified }
  show(t)
}

$('#git-refresh').onclick = () => loadGit()
$('#git-commit-btn').onclick = gitCommit
$('#git-sync').onclick = gitSync
$('#st-branch').onclick = gitBranches
$('#git-msg').onkeydown = e => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); gitCommit() } }
$('#git-more').onclick = e => {
  const r = e.currentTarget.getBoundingClientRect()
  showMenu(r.left, r.bottom + 2, [
    ['Pull', '', gitPull], ['Push', '', gitPush], ['Fetch', '', gitFetch], ['Sync', '', gitSync], '-',
    ['Checkout to…', '', gitBranches], ['Create Branch…', '', gitCreateBranch], '-',
    ['Stash (Include Untracked)', '', GIT_COMMANDS[7][2]], ['Pop Latest Stash', '', GIT_COMMANDS[8][2]], '-',
    ['Undo Last Commit', '', gitUndoCommit], ['Show Log in Terminal', '', GIT_COMMANDS[11][2]],
  ])
}
addEventListener('focus', refreshGit) // commits made in a terminal or another app show up when you come back
