// Excel workbooks (.xlsx) in Univer, an Excel-like editor. ExcelJS reads and writes the file; this file converts between the two.
// Kept: values, formulas, fonts, colours, fills, borders, alignment, wrapping, number formats, merged cells, column widths,
// row heights, frozen panes, hidden and coloured sheets. Lost on save: charts, pictures, pivot tables, macros, comments,
// conditional formatting, data validation (the confirm before the first save says so, and the original is backed up).
const { createUniver, LocaleType, mergeLocales, CommandType, UniverSheetsCorePreset, enUS } = Univer
let api = null, book = null, loading = true

// Office's default theme, for colours given as theme indexes (tints ignored)
const THEME = ['#FFFFFF', '#000000', '#E7E6E6', '#44546A', '#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47']
const color = c => c?.argb ? '#' + c.argb.slice(-6) : c?.theme !== undefined ? THEME[c.theme] ?? null : null
const argb = rgb => rgb && /^#?[0-9a-f]{6}$/i.test(rgb) ? { argb: 'FF' + rgb.replace('#', '').toUpperCase() } : undefined
const BORDERS = ['', 'thin', 'hair', 'dotted', 'dashed', 'dashDot', 'dashDotDot', 'double', 'medium', 'mediumDashed', 'mediumDashDot', 'mediumDashDotDot', 'slantDashDot', 'thick']
const H_ALIGN = { left: 1, center: 2, right: 3, justify: 4, distributed: 6 }, V_ALIGN = { top: 1, middle: 2, bottom: 3 }
const flip = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]))
const SIDES = [['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right']]
const EXCEL_EPOCH = Date.UTC(1899, 11, 30)

const withFallback = name => name.includes(',') ? name : `${name}, Carlito, Helvetica Neue, Arial, sans-serif`
const familyOf = ff => ff?.split(',')[0].trim()

function styleIn(st) {
  // Excel's default font when the cell names none; Office fonts missing on this Mac fall back to a look-alike, not to a serif font
  const o = { ff: withFallback(st.font?.name || 'Calibri'), fs: st.font?.size || 11 }, f = st.font, fl = st.fill, a = st.alignment, b = st.border
  if (f) {
    if (f.bold) o.bl = 1
    if (f.italic) o.it = 1
    if (f.underline) o.ul = { s: 1 }
    if (f.strike) o.st = { s: 1 }
    if (color(f.color)) o.cl = { rgb: color(f.color) }
  }
  if (fl?.type === 'pattern' && fl.pattern === 'solid' && color(fl.fgColor)) o.bg = { rgb: color(fl.fgColor) }
  if (a?.horizontal in H_ALIGN) o.ht = H_ALIGN[a.horizontal]
  if (a?.vertical in V_ALIGN) o.vt = V_ALIGN[a.vertical]
  if (a?.wrapText) o.tb = 3
  if (st.numFmt && st.numFmt !== 'General') o.n = { pattern: st.numFmt }
  const bd = {}
  for (const [k, side] of SIDES) if (b?.[side]?.style) bd[k] = { s: Math.max(1, BORDERS.indexOf(b[side].style)), cl: { rgb: color(b[side].color) ?? '#000000' } }
  if (Object.keys(bd).length) o.bd = bd
  return o
}

function styleOut(o, cell) {
  if (!o) return
  const font = {}
  if (o.ff) font.name = familyOf(o.ff)
  if (o.fs) font.size = o.fs
  if (o.bl) font.bold = true
  if (o.it) font.italic = true
  if (o.ul?.s) font.underline = true
  if (o.st?.s) font.strike = true
  if (argb(o.cl?.rgb)) font.color = argb(o.cl.rgb)
  if (Object.keys(font).length) cell.font = font
  if (argb(o.bg?.rgb)) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: argb(o.bg.rgb) }
  const al = {}
  if (flip(H_ALIGN)[o.ht]) al.horizontal = flip(H_ALIGN)[o.ht]
  if (flip(V_ALIGN)[o.vt]) al.vertical = flip(V_ALIGN)[o.vt]
  if (o.tb === 3) al.wrapText = true
  if (Object.keys(al).length) cell.alignment = al
  if (o.n?.pattern) cell.numFmt = o.n.pattern
  if (o.bd) {
    const border = {}
    for (const [k, side] of SIDES) if (o.bd[k]?.s) border[side] = { style: BORDERS[o.bd[k].s] || 'thin', color: argb(o.bd[k].cl?.rgb) }
    cell.border = border
  }
}

function valueIn(cell) {
  let v = cell.value
  if (v === null || v === undefined || cell.type === ExcelJS.ValueType.Merge) return null
  if (v instanceof Date) return { v: (v.getTime() - EXCEL_EPOCH) / 864e5, t: 2 }
  if (typeof v === 'object') {
    if ('formula' in v || 'sharedFormula' in v) {
      const r = v.result instanceof Date ? (v.result.getTime() - EXCEL_EPOCH) / 864e5 : typeof v.result === 'object' ? v.result?.error : v.result
      return { f: '=' + cell.formula, v: r ?? '' }
    }
    if (v.richText) v = v.richText.map(p => p.text).join('')
    else if (v.text !== undefined) v = typeof v.text === 'object' ? v.text.richText.map(p => p.text).join('') : v.text
    else if (v.error) v = v.error
  }
  if (typeof v === 'number') return { v, t: 2 }
  if (typeof v === 'boolean') return { v: v ? 1 : 0, t: 3 }
  return { v: String(v), t: 1 }
}

// ExcelJS workbook -> Univer workbook data
function toUniver(xl, name) {
  const styles = {}, ids = new Map(), sheets = {}, sheetOrder = []
  const styleId = st => {
    const o = styleIn(st), key = JSON.stringify(o)
    if (key === '{}') return undefined
    if (!ids.has(key)) { ids.set(key, 's' + ids.size); styles['s' + (ids.size - 1)] = o }
    return ids.get(key)
  }
  xl.worksheets.forEach((ws, i) => {
    const id = 'sheet-' + i, cellData = {}, rowData = {}, columnData = {}
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      if (row.height) rowData[r - 1] = { h: Math.round(row.height * 4 / 3) }
      if (row.hidden) (rowData[r - 1] ??= {}).hd = 1
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        const d = valueIn(cell) ?? {}
        const s = styleId(cell.style ?? {})
        if (s) d.s = s
        if (Object.keys(d).length) (cellData[r - 1] ??= {})[c - 1] = d
      })
    })
    for (let c = 1; c <= ws.columnCount; c++) {
      const col = ws.getColumn(c)
      if (col.width) columnData[c - 1] = { w: Math.round(col.width * 7 + 5) }
      if (col.hidden) (columnData[c - 1] ??= {}).hd = 1
    }
    const mergeData = (ws.model.merges ?? []).map(ref => {
      const [a, b] = ref.split(':').map(x => ws.getCell(x))
      return { startRow: a.row - 1, startColumn: a.col - 1, endRow: b.row - 1, endColumn: b.col - 1 }
    })
    const view = ws.views?.find(v => v.state === 'frozen')
    const x = view?.xSplit ?? 0, y = view?.ySplit ?? 0
    sheets[id] = {
      id, name: ws.name, cellData, rowData, columnData, mergeData,
      rowCount: Math.max(1000, ws.rowCount + 200), columnCount: Math.max(26, ws.columnCount + 10),
      hidden: ws.state === 'visible' ? 0 : 1, tabColor: color(ws.properties?.tabColor) ?? '',
      ...(x || y ? { freeze: { xSplit: x, ySplit: y, startRow: y, startColumn: x } } : {}),
    }
    sheetOrder.push(id)
  })
  if (!sheetOrder.length) { sheets.s1 = { id: 's1', name: 'Sheet1', cellData: {} }; sheetOrder.push('s1') }
  return { id: 'book', name, appVersion: '1', locale: LocaleType.EN_US, styles, sheetOrder, sheets, defaultStyle: { ff: withFallback('Calibri'), fs: 11 } }
}

const textOf = d => d.p?.body?.dataStream ? d.p.body.dataStream.replace(/\r\n$/, '').replace(/\r\n?/g, '\n') : d.v

// Univer workbook -> new ExcelJS workbook
function fromUniver(data) {
  const xl = new ExcelJS.Workbook()
  for (const id of data.sheetOrder) {
    const s = data.sheets[id]
    const fx = s.freeze?.xSplit || 0, fy = s.freeze?.ySplit || 0
    const ws = xl.addWorksheet(s.name, {
      state: s.hidden ? 'hidden' : 'visible',
      properties: argb(s.tabColor) ? { tabColor: argb(s.tabColor) } : {},
      views: fx || fy ? [{ state: 'frozen', xSplit: fx, ySplit: fy }] : [],
    })
    // the formula of every cell, including copies that Univer stores only as a reference to the first one
    const rows = Object.keys(s.cellData ?? {}).map(Number), cols = rows.flatMap(r => Object.keys(s.cellData[r]).map(Number))
    const formulas = rows.length ? book.getSheetBySheetId(id)?.getRange(0, 0, Math.max(...rows) + 1, Math.max(...cols) + 1).getFormulas() : []
    for (const r of rows) for (const [c, d] of Object.entries(s.cellData[r])) {
      const cell = ws.getCell(r + 1, +c + 1), f = formulas[r]?.[c] || d.f
      const v = textOf(d)
      if (f) cell.value = { formula: f.replace(/^=/, ''), result: typeof v === 'number' ? v : undefined }
      else if (v !== undefined && v !== null && v !== '') cell.value = d.t === 2 || (typeof v === 'number' && d.t !== 1 && d.t !== 4) ? Number(v) : d.t === 3 ? !!(v === true || v === 1 || v === 'TRUE') : String(v)
      styleOut(typeof d.s === 'string' ? data.styles?.[d.s] : d.s, cell)
    }
    for (const [r, rd] of Object.entries(s.rowData ?? {})) {
      const row = ws.getRow(+r + 1)
      if (rd.h && rd.h !== s.defaultRowHeight) row.height = Math.round(rd.h * 0.75 * 100) / 100
      if (rd.hd) row.hidden = true
    }
    for (const [c, cd] of Object.entries(s.columnData ?? {})) {
      const col = ws.getColumn(+c + 1)
      if (cd.w) col.width = Math.max(1, Math.round((cd.w - 5) / 7 * 100) / 100)
      if (cd.hd) col.hidden = true
    }
    for (const m of s.mergeData ?? []) ws.mergeCells(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1)
  }
  return xl
}

handlers.load = async ({ data, name, dark }) => {
  const xl = new ExcelJS.Workbook()
  await xl.xlsx.load(fromBase64(data).buffer)
  ;({ univerAPI: api } = createUniver({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: mergeLocales(enUS) },
    presets: [UniverSheetsCorePreset({ container: 'app' })],
  }))
  api.toggleDarkMode(!!dark)
  book = api.createWorkbook(toUniver(xl, name))
  // files written by tools other than Excel often carry formulas without their results: compute them all once
  api.getFormula().executeCalculation()
  // only real edits mark the tab unsaved: not the selection, scrolling, or the formulas calculating after loading
  book.onCommandExecuted(cmd => {
    if (!loading && cmd.type === CommandType.MUTATION && !/formula|calculat|numfmt\.mutation\.set-numfmt-local/i.test(cmd.id) && !cmd.options?.onlyLocal) host('dirty', { id: cmd.id })
  })
  setTimeout(() => { loading = false }, 800)
  host('loaded')
}
handlers.save = async ({ id }) => host('data', { id, data: await toBase64(await fromUniver(book.save()).xlsx.writeBuffer()) })
handlers.theme = ({ dark }) => api?.toggleDarkMode(!!dark)
