<div align="center">

<img src="docs/screenshots/icon.png" width="128" alt="Almac Coderuster icon">

# Almac Coderuster

**A pixel-art code editor for the Mac, written in Rust.**
VS Code's editor, a real terminal, git, Terraform & cloud tools, and Excel / Word / draw.io editors in one small native app.

[![Release](https://img.shields.io/github/v/release/Alianama/almac-coderuster?style=flat-square&color=41a6f6)](https://github.com/Alianama/almac-coderuster/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-41a6f6?style=flat-square)](LICENSE)
![macOS](https://img.shields.io/badge/macOS-12%2B%20·%20Apple%20Silicon-111?style=flat-square&logo=apple)
![Rust](https://img.shields.io/badge/Rust-2024-dea584?style=flat-square&logo=rust)
[![Stars](https://img.shields.io/github/stars/Alianama/almac-coderuster?style=flat-square&color=ffc93c)](https://github.com/Alianama/almac-coderuster/stargazers)

[**Download**](https://github.com/Alianama/almac-coderuster/releases/latest) · [Features](#features) · [Install](#install) · [Build](#build-from-source) · [Shortcuts](#shortcuts)

<img src="docs/screenshots/hero.png" alt="Almac Coderuster: Rust project with the terminal open, Almac Classic theme">

</div>

## Why

- **Native and light.** A Rust app on the system WebKit (via [wry](https://github.com/tauri-apps/wry)): no bundled Chromium, no Node runtime.
- **The editor you know.** [Monaco](https://github.com/microsoft/monaco-editor), the editor inside VS Code, with real language servers for completion, diagnostics and go to definition.
- **Watch your AI agent.** See what Claude Code reads, edits and runs, with a live diff of every change.
- **Built for infrastructure work.** Terraform, AWS, Google Cloud, Azure and Kubernetes one click away, with your own login shell in the terminal.
- **Opens the files around the code.** Budgets in Excel, proposals in Word and architecture diagrams in draw.io open and save inside the editor, offline.
- **Looks like nothing else.** Pixel-art skins from [Almac Browruster](https://github.com/Alianama/almac-browruster), or the original VS Code themes if you prefer.

## Features

### Code, with language servers and linters
Monaco with syntax highlighting for 80+ languages. Coderuster starts the language servers it finds on your shell's `PATH`:

| Language | Server | Install |
| --- | --- | --- |
| Rust | rust-analyzer | `brew install rust-analyzer` |
| Terraform | terraform-ls | `brew install hashicorp/tap/terraform-ls` |
| YAML (k8s, CloudFormation, Ansible) | yaml-language-server | `npm i -g yaml-language-server` |
| TypeScript / JavaScript | typescript-language-server | `npm i -g typescript typescript-language-server` |
| Python | pyright | `npm i -g pyright` |
| Go | gopls | `go install golang.org/x/tools/gopls@latest` |
| C / C++ | clangd | comes with Xcode |

Linters run alongside and report as you type and on save, in the editor and the **Problems** panel (⇧⌘M): **clippy** for Rust (through rust-analyzer), **ruff** for Python (`brew install ruff`), **tflint** for Terraform (`brew install tflint`).

<img src="docs/screenshots/palette.png" alt="Command Palette in the VS Code Dark+ theme">

**Go to File** (⌘P), **Command Palette** (⇧⌘P), go to line (⌃G), **Format Document** (⇧⌥F), multiple windows (⇧⌘N), and the folders of every open window reopen at the next launch.

### Source Control
Changed and staged files, stage / unstage / discard, side-by-side diffs, commit (⌘Enter), push, pull, fetch, sync, publish branch, checkout and create branches from the status bar, stash, undo last commit. It runs your own `git`, so your credential helper and SSH keys just work.

<img src="docs/screenshots/git.png" alt="Source Control with a side-by-side diff, Midnight theme">

### Cloud & IaC
One click for the everyday commands: **Terraform** (init, validate, fmt, plan, apply, output, state, workspaces; in the folder of the open `.tf` file), **AWS**, **Google Cloud**, **Azure** and **Kubernetes**. They run in the terminal, so `terraform apply` still asks for "yes", and they are all in the Command Palette too.

<img src="docs/screenshots/iac.png" alt="Cloud and IaC panel with terraform plan in the terminal, Synthwave theme">

### Watch Claude Code work
Run `claude` in a terminal in the open folder and the **Claude Code** view (✳ in the activity bar) shows, live, every prompt, file read, edit and command. Each edit opens as a diff (Follow mode), open tabs reload, and **Changed files** diffs everything Claude touched since it started. Connect once from that view: it adds Coderuster's hooks to `~/.claude/settings.json` next to your own (a copy of the old file is kept), and Disconnect takes them out again.

<img src="docs/screenshots/agent.png" alt="Claude Code activity: prompt, reads, edits and a live diff, Midnight theme">

### Terminal
Several terminals listed on the right like VS Code, split side by side (⌘\), maximize the panel, or pop a terminal into its own window. Each one is your login shell, so `terraform`, `aws`, `gcloud` and `kubectl` work exactly as in Terminal.app.

### Excel, Word and draw.io, built in

| Excel (.xlsx) | Word (.docx) |
| --- | --- |
| <img src="docs/screenshots/excel.png" alt="Excel workbook with formulas"> | <img src="docs/screenshots/word.png" alt="Word document with pages and ruler"> |

<img src="docs/screenshots/drawio.png" alt="draw.io architecture diagram">

- **Excel** in [Univer](https://github.com/dream-num/univer): ribbon, formula bar, sheet tabs, live formulas. Saving keeps values, formulas, fonts, colours, borders, alignment, number formats, merged cells, column widths and frozen panes. It drops charts, pictures, pivot tables, comments, conditional formatting and data validation.
- **Word** in [docx-editor](https://github.com/eigenpal/docx-editor): pages, ruler, menus and toolbar. Saving keeps the parts of the file it does not edit.
- **draw.io**: the official editor, running offline; the file format is unchanged.
- ⌘S saves. Before Coderuster first rewrites an Excel or Word file it asks, and copies the original to `~/Library/Application Support/Almac Coderuster/backups`.
- Read-only: Markdown preview (⇧⌘V), older spreadsheets (xlsm, xlsb, xls, ods) and images.

### Files like VS Code
Icons per language and folder ([Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme)), new file / folder, rename (F2), move to Trash (⌘⌫), drag to move, and copy / paste **real files** with Finder, WhatsApp or Mail (⌘C / ⌘V). Nothing is ever overwritten. Search and replace across the folder as you type (⇧⌘F, ⇧⌘H), with match case, whole word and regex.

### Themes
Eight Almac pixel skins (Classic, Pastel, Midnight, Horror, Gaming, Game Boy, Terminal, Synthwave) and the original VS Code themes (Dark Modern, Light Modern, Dark+, Light+, High Contrast). Hover a theme to preview it.

<img src="docs/screenshots/themes.png" alt="Pastel, Game Boy, Terminal and Horror themes">

## Install

1. Download `Almac-Coderuster-macOS-arm64.zip` from the [latest release](https://github.com/Alianama/almac-coderuster/releases/latest) and unzip it.
2. Move **Almac Coderuster.app** to Applications.
3. The app is not notarized by Apple yet, so macOS blocks the first launch. Allow it once:
   ```sh
   xattr -dr com.apple.quarantine "/Applications/Almac Coderuster.app"
   ```
   or open it with right-click › Open (on newer macOS: System Settings › Privacy & Security › Open Anyway).

Requires macOS 12 or later on Apple Silicon. For Intel Macs, [build from source](#build-from-source).

## Shortcuts

| Action | Keys | Action | Keys |
| --- | --- | --- | --- |
| Open folder | ⌘O | Search in files | ⌘⇧F |
| Save | ⌘S | Files | ⌘⇧E |
| Close tab | ⌘W | Terminal | ⌘J or ⌃` |
| Replace in files | ⌘⇧H | New terminal | ⌃⇧` |
| Rename (in tree) | F2 | Split terminal | ⌘\ |
| Move to Trash (in tree) | ⌘⌫ | Clear terminal | ⌘K |
| Markdown preview | ⌘⇧V | Go to definition | F12 / ⌘-click |
| Go to File | ⌘P | Command Palette | ⇧⌘P |
| New Window | ⇧⌘N | Open Recent | ⌃R |
| Problems | ⇧⌘M | Toggle sidebar | ⌘B |
| Format Document | ⇧⌥F | Save All | ⌥⌘S |
| Source Control | ⌃⇧G | Commit | ⌘Enter (in the message) |

## Build from source

You need Rust (stable), Node.js and git on a Mac.

```sh
git clone https://github.com/Alianama/almac-coderuster.git
cd almac-coderuster
scripts/vendor.sh        # once: fetches Monaco, xterm.js, icons and draw.io; builds the Excel and Word editors
cargo run                # run it
cargo test               # LSP framing, search & replace, file operations, copy, git status, session restore
scripts/bundle.sh        # build dist/Almac Coderuster.app
```

`ALMAC_TEST_DATA=/tmp/almac cargo run` uses a throwaway settings folder.

## How it works

Rust owns the window, menus, files, git, terminals (PTY) and language server processes. The UI is plain HTML, CSS and JavaScript served from inside the binary over a custom `almac://` scheme, and talks to Rust through a small `ask` / `reply` bridge. The office and diagram editors each run in their own frame so their styles and shortcuts never clash with the code editor.

```
src/
  main.rs      windows, web views, menu, session, UI requests (ask/reply)
  files.rs     folder listing, text, images, spreadsheets, file clipboard
  git.rs       git command line, status
  search.rs    search and replace across the folder
  term.rs      terminal (PTY)
  lsp.rs       language server processes and message framing
  store.rs     settings file
ui/
  index.html
  css/app.css  the look: change the tokens at the top
  css/themes.css  theme colors (Almac skins, VS Code themes)
  js/bridge.js ask() / on() to Rust, window dragging
  js/app.js    tabs, editor, search & replace, shortcuts
  js/explorer.js  file tree: create, rename, move, Trash, context menu
  js/themes.js theme list and the editor theme built from its colors
  js/icons.js  file / folder icons
  js/lsp.js    LSP client (JSON-RPC), linters, diagnostics
  js/panel.js  bottom panel: Terminal / Problems, maximize
  js/palette.js  Go to File, Command Palette, Open Recent
  js/git.js    Source Control
  js/iac.js    Cloud & IaC commands
  js/viewers.js Markdown, older sheets, images, git diffs
  js/docs.js   Excel / Word / draw.io editors in frames, saving, backups
  editors/     the Excel (Univer + ExcelJS) and Word editor pages
  js/terminal.js
  fonts/       Silkscreen (OFL)
  vendor/      fetched by scripts/vendor.sh, not in git
scripts/       vendor.sh, bundle.sh
build/         app icon (icon.png, icon.icns)
```

## Not supported (yet)

- **VS Code extensions.** They need VS Code's extension host (Node and the `vscode` API). Language support comes from language servers instead.
- PowerPoint, debugging, git history / blame / merge editor, split editor, settings UI, file watching (use ↻), multi-select in the tree, drag & drop from Finder.

Issues and pull requests are welcome.

## Credits

[Monaco Editor](https://github.com/microsoft/monaco-editor), [xterm.js](https://github.com/xtermjs/xterm.js) and [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT), [marked](https://github.com/markedjs/marked) (MIT), [draw.io](https://github.com/jgraph/drawio) (Apache-2.0), [Univer](https://github.com/dream-num/univer) (Apache-2.0), [ExcelJS](https://github.com/exceljs/exceljs) (MIT), [docx-editor](https://github.com/eigenpal/docx-editor) (Apache-2.0; its fonts OFL / GUST), [calamine](https://github.com/tafia/calamine), [portable-pty](https://github.com/wez/wezterm), [ignore](https://github.com/BurntSushi/ripgrep), [tao](https://github.com/tauri-apps/tao) + [wry](https://github.com/tauri-apps/wry), [Silkscreen](https://fonts.google.com/specimen/Silkscreen) font (OFL).

## License

[MIT](LICENSE). The bundled libraries keep their own licenses (MIT, Apache-2.0, OFL), listed in Credits.
