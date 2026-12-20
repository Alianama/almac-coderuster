// App settings (last folder): ~/Library/Application Support/Almac Coderuster/state.json, or $ALMAC_TEST_DATA.
use serde_json::Value;
use std::path::{Path, PathBuf};

pub fn data_dir() -> PathBuf {
    let dir = std::env::var("ALMAC_TEST_DATA").map(PathBuf::from)
        .unwrap_or_else(|_| dirs::data_dir().unwrap_or_else(std::env::temp_dir).join("Almac Coderuster"));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

// write to a temp file then rename: a crash mid-write never leaves a half-written file
pub fn write_atomic(file: &Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, data)?;
    std::fs::rename(tmp, file)
}

pub fn read_json(file: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()
}
