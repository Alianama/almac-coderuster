// File and folder icons from Material Icon Theme, looked up with the theme's own map (file names, extensions, folder names).
let iconMap = null
const iconsReady = fetch('vendor/icons/material-icons.json').then(r => r.json()).then(m => { iconMap = m }).catch(() => {})

function iconFor(name, dir = false, open = false) {
  const m = iconMap
  if (!m) return ''
  const lower = name.toLowerCase()
  let id
  if (dir) id = (open ? m.folderNamesExpanded : m.folderNames)[lower] ?? (open ? m.folderExpanded : m.folder)
  else {
    id = m.fileNames[lower] ?? m.fileNames[name]
    // longest extension first: "foo.test.ts" tries "test.ts", then "ts"
    const parts = lower.split('.')
    for (let i = 1; !id && i < parts.length; i++) id = m.fileExtensions[parts.slice(i).join('.')]
    id ??= m.file
  }
  const path = m.iconDefinitions[id]?.iconPath
  return path ? 'vendor/icons/svg/' + path.split('/').pop() : ''
}

const iconImg = (name, dir, open) => {
  const img = document.createElement('img')
  img.className = 'ficon'
  img.alt = ''
  img.src = iconFor(name, dir, open)
  return img
}
