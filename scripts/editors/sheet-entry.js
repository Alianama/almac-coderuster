// The spreadsheet editor (Univer, Apache-2.0) as one browser script: window.Univer. Built by scripts/vendor.sh.
import { createUniver, LocaleType, mergeLocales, CommandType } from '@univerjs/presets'
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core'
import enUS from '@univerjs/preset-sheets-core/locales/en-US'
import '@univerjs/preset-sheets-core/lib/index.css'

window.Univer = { createUniver, LocaleType, mergeLocales, CommandType, UniverSheetsCorePreset, enUS }
