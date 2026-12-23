pub mod csv;
pub mod docx;
pub mod docx_format;
pub mod export;
pub mod layout;
pub mod numfmt;
pub mod package;
pub mod pdf;
pub mod sheet;
pub mod xlsx;
pub mod xlsx_format;
pub mod xml;

#[derive(Debug)]
pub struct DocError(pub String);

impl DocError {
    pub fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }

    pub fn corrupt() -> Self {
        Self::new("The file is damaged or not in the format its name says.")
    }

    pub fn too_large() -> Self {
        Self::new("The file is too large to open here.")
    }

    pub fn write(error: impl std::fmt::Display) -> Self {
        Self::new(format!("The file could not be written: {error}"))
    }
}

impl std::fmt::Display for DocError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for DocError {}
