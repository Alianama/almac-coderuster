#!/bin/bash
# Fetches the front-end libraries into ui/vendor (Monaco, xterm.js, marked, Material Icon Theme, ExcelJS: MIT; draw.io, Univer: Apache-2.0;
# eigenpal docx-editor: Apache-2.0, its fonts: OFL / GUST) and the Silkscreen font into ui/fonts.
set -euo pipefail
cd "$(dirname "$0")/.."
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
(cd "$TMP" && npm pack -q monaco-editor@0.58.0 @xterm/xterm@6.0.0 @xterm/addon-fit@0.11.0 marked@18.4.2 material-icon-theme@5.41.0 >/dev/null && for f in *.tgz; do mkdir "${f%.tgz}" && tar xzf "$f" -C "${f%.tgz}"; done)
rm -rf ui/vendor && mkdir -p ui/vendor/monaco ui/vendor/xterm
cp -R "$TMP"/monaco-editor-*/package/min/vs ui/vendor/monaco/vs
cp "$TMP"/monaco-editor-*/package/LICENSE ui/vendor/monaco/
cp "$TMP"/xterm-xterm-*/package/lib/xterm.js "$TMP"/xterm-xterm-*/package/css/xterm.css "$TMP"/xterm-xterm-*/package/LICENSE ui/vendor/xterm/
cp "$TMP"/xterm-addon-fit-*/package/lib/addon-fit.js ui/vendor/xterm/
mkdir -p ui/vendor/marked
cp "$TMP"/marked-*/package/lib/marked.umd.js "$TMP"/marked-*/package/LICENSE ui/vendor/marked/
# file and folder icons (MIT): the SVGs plus the theme's name/extension -> icon map
mkdir -p ui/vendor/icons
cp -R "$TMP"/material-icon-theme-*/package/icons ui/vendor/icons/svg
cp "$TMP"/material-icon-theme-*/package/dist/material-icons.json "$TMP"/material-icon-theme-*/package/LICENSE ui/vendor/icons/
# draw.io editor (Apache-2.0): the official web app, run offline in embed mode. Dropped: developer sources, templates,
# source maps, the server part and the languages other than English and Indonesian (~140 MB -> ~55 MB)
git clone -q --depth 1 --filter=blob:none --sparse -b v33.0.3 https://github.com/jgraph/drawio "$TMP/drawio" 2>/dev/null
git -C "$TMP/drawio" sparse-checkout set src/main/webapp
W="$TMP/drawio/src/main/webapp"
rm -rf "$W"/WEB-INF "$W"/templates "$W"/js/diagramly "$W"/js/grapheditor "$W"/js/integrate.min.js "$W"/js/viewer.min.js "$W"/js/viewer-static.min.js "$W"/service-worker.js* "$W"/workbox-*
find "$W" -name '*.map' -delete
find "$W"/resources -name 'dia_*.txt' ! -name 'dia_id.txt' -delete
cp -R "$W" ui/vendor/drawio
cp "$TMP"/drawio/LICENSE ui/vendor/drawio/

# spreadsheet (Univer + ExcelJS) and Word (eigenpal docx-editor) editors, bundled with esbuild since both ship only as modules.
# The Word editor stays an ES module: its fonts and layout engine (harfbuzz.wasm) load from files next to it, not the network
B=target/editors-build
if ! cmp -s scripts/editors/package.json "$B/package.json"; then
  rm -rf "$B" && mkdir -p "$B" && cp scripts/editors/package.json "$B/"
  (cd "$B" && npm install --no-audit --no-fund --loglevel=error)
fi
cp scripts/editors/sheet-entry.js scripts/editors/word-entry.jsx "$B/"
mkdir -p ui/vendor/editors
ESB=(--bundle --format=iife --minify --legal-comments=none --define:process.env.NODE_ENV='"production"' --log-level=warning
  --loader:.woff2=file --loader:.woff=file --loader:.ttf=file --loader:.svg=dataurl --loader:.png=dataurl)
(cd "$B" && npx esbuild sheet-entry.js "${ESB[@]}" --outfile=../../ui/vendor/editors/univer.js)
(cd "$B" && npx esbuild word-entry.jsx "${ESB[@]/--format=iife/--format=esm}" --splitting --outdir=../../ui/vendor/editors/word)
cp "$B"/node_modules/@docx-editor.dev/core/dist/harfbuzz.wasm ui/vendor/editors/word/
cp -R "$B"/node_modules/@docx-editor.dev/fonts/assets ui/vendor/editors/assets
cp "$B"/node_modules/@docx-editor.dev/react/LICENSE ui/vendor/editors/LICENSE-docx-editor
cp "$B"/node_modules/exceljs/dist/exceljs.min.js ui/vendor/editors/
cp "$B"/node_modules/exceljs/LICENSE ui/vendor/editors/LICENSE-exceljs
# the pixel font from Almac Browruster, when it sits next to this folder
[ -d ../almac-browruster/fonts/silkscreen ] && rm -rf ui/fonts && mkdir -p ui/fonts && cp -R ../almac-browruster/fonts/silkscreen ui/fonts/
echo "ui/vendor ready"
