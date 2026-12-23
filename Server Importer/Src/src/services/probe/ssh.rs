use super::{
    Failure, MISMATCH, browse_item, connect_tcp, failed_outcome, fingerprints, friendly_error,
    mode_kind, pin_matches,
};
use crate::{
    models::types::{AuthMethod, BrowseItem, Protocol, TestResponse},
    services::{connection::Resolved, validation},
};
use russh::{
    client::{self, AuthResult, KeyboardInteractiveAuthResponse},
    keys::{PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key},
};
use russh_sftp::client::SftpSession;
use std::{
    net::IpAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

type Observed = Arc<Mutex<Option<String>>>;

struct Handler {
    pin: Option<String>,
    observed: Observed,
}

impl client::Handler for Handler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let blob = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.to_bytes(),
            PublicKeyOrCertificate::Certificate(cert) => cert.to_bytes(),
        }
        .map_err(|_| russh::Error::Disconnect)?;
        let (sha, md5) = fingerprints(&blob);
        if let Ok(mut guard) = self.observed.lock() {
            *guard = Some(sha.clone());
        }
        Ok(match &self.pin {
            Some(pin) => pin_matches(pin, &sha, &md5),
            None => true,
        })
    }
}

struct Session {
    handle: client::Handle<Handler>,
    observed: Observed,
}

fn observed_value(observed: &Observed) -> Option<String> {
    observed.lock().ok().and_then(|guard| guard.clone())
}

fn key_error(error: &russh::keys::Error) -> Failure {
    let text = error.to_string().to_lowercase();
    if text.contains("encrypted") || text.contains("passphrase") || text.contains("decrypt") {
        Failure("The SSH key could not be decrypted: check the passphrase".into())
    } else {
        Failure("The SSH private key could not be read".into())
    }
}

async fn authenticate(
    handle: &mut client::Handle<Handler>,
    conn: &Resolved,
) -> Result<(), Failure> {
    let denied = || Failure(friendly_error("authentication failed"));
    let failed = |_| denied();
    match conn.auth {
        AuthMethod::SshKey => {
            let key = decode_secret_key(
                conn.ssh_key.as_deref().unwrap_or_default(),
                conn.passphrase.as_deref(),
            )
            .map_err(|error| key_error(&error))?;
            let hash = handle
                .best_supported_rsa_hash()
                .await
                .ok()
                .flatten()
                .flatten();
            let result = handle
                .authenticate_publickey(
                    conn.username.clone(),
                    PrivateKeyWithHashAlg::new(Arc::new(key), hash),
                )
                .await
                .map_err(failed)?;
            if result.success() {
                Ok(())
            } else {
                Err(denied())
            }
        }
        AuthMethod::Password => {
            let password = conn.password.clone().unwrap_or_default();
            let result = handle
                .authenticate_password(conn.username.clone(), password.clone())
                .await
                .map_err(failed)?;
            if matches!(result, AuthResult::Success) {
                return Ok(());
            }
            let mut response = handle
                .authenticate_keyboard_interactive_start(conn.username.clone(), None)
                .await
                .map_err(failed)?;
            for _ in 0..4 {
                match response {
                    KeyboardInteractiveAuthResponse::Success => return Ok(()),
                    KeyboardInteractiveAuthResponse::Failure { .. } => return Err(denied()),
                    KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                        response = handle
                            .authenticate_keyboard_interactive_respond(vec![
                                password.clone();
                                prompts.len()
                            ])
                            .await
                            .map_err(failed)?;
                    }
                }
            }
            Err(denied())
        }
    }
}

async fn open_ssh(conn: &Resolved, ip: IpAddr) -> Result<Session, (Failure, Option<String>)> {
    let observed: Observed = Arc::new(Mutex::new(None));
    let handler = Handler {
        pin: conn.fingerprint.clone(),
        observed: observed.clone(),
    };
    let config = Arc::new(client::Config {
        inactivity_timeout: Some(Duration::from_secs(30)),
        ..client::Config::default()
    });
    let stream = connect_tcp(ip, conn.port)
        .await
        .map_err(|failure| (failure, None))?;
    let mut handle = match client::connect_stream(config, stream, handler).await {
        Ok(handle) => handle,
        Err(error) => {
            let seen = observed_value(&observed);
            let failure = if conn.fingerprint.is_some() && seen.is_some() {
                Failure(MISMATCH.into())
            } else {
                Failure(friendly_error(&error.to_string()))
            };
            return Err((failure, seen));
        }
    };
    if let Err(failure) = authenticate(&mut handle, conn).await {
        return Err((failure, observed_value(&observed)));
    }
    Ok(Session { handle, observed })
}

async fn open_sftp(session: &Session) -> Result<SftpSession, Failure> {
    let unavailable = || Failure("The SFTP subsystem is not available on this server".into());
    let channel = session
        .handle
        .channel_open_session()
        .await
        .map_err(|_| unavailable())?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|_| unavailable())?;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|_| unavailable())?;
    sftp.set_timeout(10);
    Ok(sftp)
}

async fn close_ssh(session: Session) {
    session
        .handle
        .disconnect(russh::Disconnect::ByApplication, "", "en")
        .await
        .ok();
}

async fn sftp_list(sftp: &SftpSession, path: &str) -> Result<Vec<BrowseItem>, Failure> {
    let entries = sftp
        .read_dir(path.to_string())
        .await
        .map_err(|error| Failure(friendly_error(&error.to_string())))?;
    let mut items = Vec::new();
    for entry in entries {
        let name = entry.file_name();
        let attrs = entry.metadata();
        let kind = mode_kind(attrs.permissions);
        let size = i64::try_from(attrs.size.unwrap_or(0)).unwrap_or(i64::MAX);
        let modified = attrs.mtime.map(i64::from);
        if let Some(item) = browse_item(path, &name, kind, size, modified) {
            items.push(item);
        }
    }
    Ok(items)
}

fn ssh_ok(conn: &Resolved, home: Option<String>, observed: Option<String>) -> TestResponse {
    let message = match home {
        Some(home) => format!(
            "Connected to {}:{} (home: {})",
            conn.host,
            conn.port,
            validation::clean_text(&home, 300)
        ),
        None => format!(
            "Connected to {}:{} (authenticated, but browsing needs the SFTP subsystem)",
            conn.host, conn.port
        ),
    };
    TestResponse {
        ok: true,
        message,
        fingerprint: observed,
    }
}

pub(super) async fn test_ssh(conn: &Resolved, ip: IpAddr) -> TestResponse {
    let session = match open_ssh(conn, ip).await {
        Ok(session) => session,
        Err((failure, observed)) => return failed_outcome(failure.0, observed),
    };
    let observed = observed_value(&session.observed);
    let outcome = match open_sftp(&session).await {
        Ok(sftp) => match sftp.canonicalize(".").await {
            Ok(home) => ssh_ok(conn, Some(home), observed),
            Err(error) => failed_outcome(friendly_error(&error.to_string()), observed),
        },
        Err(_) if conn.protocol == Protocol::Scp => ssh_ok(conn, None, observed),
        Err(failure) => failed_outcome(failure.0, observed),
    };
    close_ssh(session).await;
    outcome
}

pub(super) async fn browse_ssh(
    conn: &Resolved,
    ip: IpAddr,
    path: &str,
) -> Result<Vec<BrowseItem>, Failure> {
    let session = open_ssh(conn, ip).await.map_err(|(failure, _)| failure)?;
    let result = match open_sftp(&session).await {
        Ok(sftp) => sftp_list(&sftp, path).await,
        Err(failure) => Err(failure),
    };
    close_ssh(session).await;
    result
}
