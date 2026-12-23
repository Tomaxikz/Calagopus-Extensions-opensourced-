use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

pub const MAX_SELECTED: usize = 10000;
pub const MAX_ISSUES: usize = 1000;
pub const MAX_RETRY_PATHS: usize = 10000;
pub const MAX_CHECKSUMS: usize = 20000;
pub const PAGE_SIZE: i64 = 20;
pub const ACTIVE: &str = "('pending','installing','scanning','transferring','verifying')";

macro_rules! string_enum {
    ($name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        #[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
        pub enum $name {
            $(#[serde(rename = $text)] $variant),+
        }

        impl $name {
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }
        }
    };
}

impl Protocol {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "sftp" => Some(Self::Sftp),
            "ftp" => Some(Self::Ftp),
            "scp" => Some(Self::Scp),
            _ => None,
        }
    }
}

impl AuthMethod {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "password" => Some(Self::Password),
            "ssh_key" => Some(Self::SshKey),
            _ => None,
        }
    }
}

string_enum!(Protocol { Sftp => "sftp", Ftp => "ftp", Scp => "scp" });
string_enum!(AuthMethod { Password => "password", SshKey => "ssh_key" });
string_enum!(ProgressMode { Live => "live", Scan => "scan" });
string_enum!(SymlinkMode { Safe => "safe", Follow => "follow", Skip => "skip" });
string_enum!(Verification { Size => "size", Checksum => "checksum" });

impl Protocol {
    pub fn default_port(self) -> u16 {
        match self {
            Self::Sftp | Self::Scp => 22,
            Self::Ftp => 21,
        }
    }
}

#[derive(Deserialize, ToSchema, Clone, Default)]
pub struct ConnectionInput {
    pub profile: Option<uuid::Uuid>,
    pub protocol: Option<Protocol>,
    pub auth_method: Option<AuthMethod>,
    pub host: Option<String>,
    pub port: Option<i64>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub ssh_key: Option<String>,
    pub ssh_key_passphrase: Option<String>,
    pub host_key_fingerprint: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct ProfileRequest {
    pub name: String,
    pub connection: ConnectionInput,
    pub source_path: String,
    pub destination_path: String,
}

#[derive(Deserialize, ToSchema)]
pub struct TestRequest {
    pub connection: ConnectionInput,
}

#[derive(Serialize, ToSchema)]
pub struct TestResponse {
    pub ok: bool,
    pub message: String,
    pub fingerprint: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct BrowseRequest {
    pub connection: ConnectionInput,
    pub path: String,
}

#[derive(Deserialize, ToSchema)]
pub struct ImportRequest {
    pub connection: ConnectionInput,
    pub source_path: String,
    pub destination_path: String,
    pub selected_items: Option<Vec<String>>,
    #[serde(default)]
    pub wipe: bool,
    #[serde(default)]
    pub start_after: bool,
    pub progress_mode: ProgressMode,
    pub symlink_mode: SymlinkMode,
    pub verification: Verification,
}

#[derive(Deserialize, ToSchema)]
pub struct PageQuery {
    pub page: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub struct BrowseItem {
    pub name: String,
    pub path: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub size: i64,
    pub modified: Option<i64>,
}

#[derive(Serialize, Deserialize, ToSchema, Clone)]
pub struct Issue {
    pub path: String,
    pub reason: String,
    #[serde(default)]
    pub retryable: bool,
}

#[derive(Serialize, Deserialize, ToSchema, Clone, Default)]
pub struct Report {
    #[serde(default)]
    pub verified: bool,
    #[serde(default)]
    pub verification: String,
    #[serde(default)]
    pub source_changed: bool,
    #[serde(default)]
    pub total_files: i64,
    #[serde(default)]
    pub verified_files: i64,
    #[serde(default)]
    pub failed_count: i64,
    #[serde(default)]
    pub skipped_count: i64,
    #[serde(default)]
    pub issues: Vec<Issue>,
    #[serde(default)]
    pub retry_paths: Vec<String>,
    #[serde(default)]
    pub truncated: bool,
    #[serde(default, skip_serializing)]
    pub checksums: Vec<Checksum>,
}

#[derive(Serialize, Deserialize, ToSchema, Clone)]
pub struct Checksum {
    pub path: String,
    pub source: String,
    pub md5: String,
}
