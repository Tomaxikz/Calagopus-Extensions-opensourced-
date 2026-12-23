use crate::persistence::NodeRecord;
use axum::http::StatusCode;
use reqwest::{Method, RequestBuilder, Response};
use serde::{Serialize, de::DeserializeOwned};
use shared::{
    State,
    response::{DisplayError, extract_readable_error},
};
use std::time::Duration;

#[derive(Debug, Clone, serde::Deserialize, utoipa::ToSchema)]
struct DbevErrorBody {
    #[serde(default)]
    pub error: Option<serde_json::Value>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
    pub code: Option<String>,
    pub error_id: Option<String>,
}

#[derive(Clone)]
pub struct DbevClient {
    client: reqwest::Client,
    base_url: String,
    token: String,
    origin: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AcceptedResponse<T> {
    pub value: T,
    pub location: Option<String>,
}

impl DbevClient {
    pub async fn for_node(state: &State, node: &NodeRecord) -> Result<Self, anyhow::Error> {
        let origin = crate::settings::panel_url(state).await?;
        Ok(Self {
            client: state.client.clone(),
            base_url: node.api_url.trim_end_matches('/').to_owned(),
            token: node.decrypted_token(state).await?,
            origin: Some(origin),
        })
    }

    #[cfg(test)]
    pub(crate) fn for_test(base_url: &str) -> Self {
        Self {
            client: reqwest::Client::new(),
            base_url: base_url.to_owned(),
            token: "test".to_owned(),
            origin: None,
        }
    }

    pub async fn for_mutation(state: &State, node: &NodeRecord) -> Result<Self, anyhow::Error> {
        Self::for_mutation_with_system(state, node)
            .await
            .map(|(client, _)| client)
    }

    pub async fn for_mutation_with_system(
        state: &State,
        node: &NodeRecord,
    ) -> Result<(Self, serde_json::Value), anyhow::Error> {
        let client = Self::for_node(state, node).await?;
        let system = match client.system().await {
            Ok(system) => system,
            Err(error) => {
                let message = error.to_string();
                node.store_health(state, None, None, Some(&message)).await?;
                return Err(error);
            }
        };
        Self::validate_mutation_system(state, node, &system).await?;
        Ok((client, system))
    }

    pub(crate) async fn validate_mutation_system(
        state: &State,
        node: &NodeRecord,
        system: &serde_json::Value,
    ) -> Result<(), anyhow::Error> {
        let contract = crate::dbev::validate_system_response(system)
            .and_then(|_| Self::validate_identity(system, &node.daemon_uuid, &node.token_id));
        let error = contract.as_ref().err().map(ToString::to_string);
        node.store_health(state, Some(system), None, error.as_deref())
            .await?;
        contract
    }

    pub fn validate_identity(
        system: &serde_json::Value,
        daemon_uuid: &str,
        token_id: &str,
    ) -> Result<(), anyhow::Error> {
        if system.get("uuid").and_then(serde_json::Value::as_str) != Some(daemon_uuid)
            || system.get("token_id").and_then(serde_json::Value::as_str) != Some(token_id)
        {
            return Err(shared::response::DisplayError::new(
                "DBEV identity does not match the registered node and ownership namespace",
            )
            .with_status(axum::http::StatusCode::CONFLICT)
            .into());
        }
        Ok(())
    }

    pub fn resolve_url(&self, path: &str) -> Result<String, anyhow::Error> {
        if !path.starts_with('/') || path.starts_with("//") {
            return Err(anyhow::anyhow!(
                "DatabasesEverywhere returned an invalid URL"
            ));
        }
        Ok(format!("{}{path}", self.base_url))
    }

    pub fn websocket_url(&self, path: &str) -> Result<String, anyhow::Error> {
        if !path.starts_with("/ws/") || path.starts_with("//") {
            return Err(anyhow::anyhow!(
                "refusing to build an invalid DatabasesEverywhere WebSocket URL"
            ));
        }

        let mut url = url::Url::parse(&self.base_url)
            .map_err(|_| anyhow::anyhow!("DatabasesEverywhere node has an invalid API URL"))?;
        let websocket_scheme = match url.scheme() {
            "http" => "ws",
            "https" => "wss",
            _ => {
                return Err(anyhow::anyhow!(
                    "DatabasesEverywhere API URL must use HTTP or HTTPS"
                ));
            }
        };
        url.set_scheme(websocket_scheme)
            .map_err(|_| anyhow::anyhow!("failed to build DatabasesEverywhere WebSocket URL"))?;
        url.set_path(path);
        url.set_query(None);
        url.set_fragment(None);
        Ok(url.to_string())
    }

    pub fn websocket_url_with_query(
        &self,
        path: &str,
        query: &str,
    ) -> Result<String, anyhow::Error> {
        let mut url = url::Url::parse(&self.websocket_url(path)?)?;
        url.set_query(Some(query));
        Ok(url.to_string())
    }

    fn request(&self, method: Method, path: &str) -> Result<RequestBuilder, anyhow::Error> {
        if !path.starts_with("/api/") {
            return Err(anyhow::anyhow!(
                "refusing to call an invalid DatabasesEverywhere API path"
            ));
        }

        let mut request = self
            .client
            .request(method, self.resolve_url(path)?)
            .bearer_auth(&self.token)
            .timeout(Duration::from_secs(900));
        if let Some(origin) = &self.origin {
            request = request.header(reqwest::header::ORIGIN, origin);
        }
        Ok(request)
    }

    async fn send<B: Serialize + ?Sized>(
        &self,
        method: Method,
        path: &str,
        body: Option<&B>,
    ) -> Result<Response, anyhow::Error> {
        let mut request = self.request(method, path)?;
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.map_err(Self::transport_error)?;
        if response.status().is_success() {
            return Ok(response);
        }

        Err(Self::response_error(response).await)
    }

    async fn response_error(response: Response) -> anyhow::Error {
        ProbeFailure::from_response(response).await.into()
    }

    fn transport_error(error: reqwest::Error) -> anyhow::Error {
        ProbeFailure::from_transport(&error).into()
    }

    async fn decode<T: DeserializeOwned>(response: Response) -> Result<T, anyhow::Error> {
        response.json::<T>().await.map_err(|error| {
            anyhow::Error::new(
                DisplayError::new(format!(
                    "DatabasesEverywhere returned an invalid response: {error}"
                ))
                .with_status(StatusCode::BAD_GATEWAY),
            )
        })
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, anyhow::Error> {
        const ATTEMPTS: usize = 3;
        for attempt in 0..ATTEMPTS {
            let response = self.request(Method::GET, path)?.send().await;
            match response {
                Ok(response) if response.status().is_success() => {
                    return Self::decode(response).await;
                }
                Ok(response)
                    if should_retry_request(Method::GET, response.status(), attempt, ATTEMPTS) =>
                {
                    // Only safe reads are replayed during a daemon restart.
                    drop(response);
                }
                Ok(response) => return Err(Self::response_error(response).await),
                Err(_error) if attempt + 1 < ATTEMPTS => {
                    tracing::debug!(attempt, "retrying safe DatabasesEverywhere GET");
                }
                Err(error) => return Err(Self::transport_error(error)),
            }
            tokio::time::sleep(get_retry_delay(attempt)).await;
        }
        unreachable!("bounded GET retry loop always returns")
    }

    /// One short GET without retries. Used for discovery and connection checks.
    pub async fn probe(&self, path: &str) -> Result<serde_json::Value, ProbeFailure> {
        let response = self
            .request(Method::GET, path)
            .map_err(|error| ProbeFailure::local(error.to_string()))?
            .header(reqwest::header::CACHE_CONTROL, "no-cache")
            .timeout(PROBE_TIMEOUT)
            .send()
            .await
            .map_err(|error| ProbeFailure::from_transport(&error))?;
        if !response.status().is_success() {
            return Err(ProbeFailure::from_response(response).await);
        }
        let status = response.status();
        response.json().await.map_err(|error| ProbeFailure {
            message: format!("DatabasesEverywhere returned an invalid response: {error}"),
            http_status: StatusCode::from_u16(status.as_u16()).ok(),
        })
    }

    pub async fn system(&self) -> Result<serde_json::Value, anyhow::Error> {
        self.probe("/api/system").await.map_err(|failure| {
            websocket_setup_error(
                failure.into(),
                "DBEV discovery GET /api/system failed; check the node API address and proxy routing",
            )
        })
    }

    /// Diagnose a refused grant without changing instances or widening its target scope.
    pub async fn instance_websocket_token<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        body: &B,
        instances: &[String],
        pending: Option<(&str, &str)>,
    ) -> Result<T, anyhow::Error> {
        let error = match self.post("/api/ws-token", body).await {
            Ok(token) => return Ok(token),
            Err(error) => error,
        };
        if !has_status(&error, StatusCode::NOT_FOUND) {
            return Err(websocket_setup_error(
                error,
                "DBEV WebSocket token request failed",
            ));
        }
        for id in instances {
            let path = format!("/api/instances/{}", urlencoding::encode(id));
            match self.get::<serde_json::Value>(&path).await {
                Ok(_) => continue,
                Err(cause) if has_status(&cause, StatusCode::NOT_FOUND) => {}
                Err(cause) => {
                    return Err(websocket_setup_error(
                        cause,
                        "Could not verify the WebSocket target on its assigned DBEV node",
                    ));
                }
            }
            if let Some((pending_id, status_url)) =
                pending.filter(|(pending_id, _)| *pending_id == id)
            {
                match self.get::<serde_json::Value>(status_url).await {
                    Ok(status) if pending_socket_creation(&status, pending_id) => {
                        return Err(DisplayError::new("DBEV confirms database creation is still pending. Live monitoring will retry with a fresh token when the instance becomes available.")
                            .with_status(StatusCode::SERVICE_UNAVAILABLE).into());
                    }
                    Ok(_) => {}
                    Err(cause) if has_status(&cause, StatusCode::NOT_FOUND) => {}
                    Err(cause) => {
                        return Err(websocket_setup_error(
                            cause,
                            "Could not verify pending database creation",
                        ));
                    }
                }
            }
            return Err(DisplayError::new(format!("DBEV cannot find database instance {id} on its assigned node. Monitoring cannot connect. Check the creation result and node mapping; the database has not been recreated or moved."))
                .with_status(StatusCode::NOT_FOUND).into());
        }
        Err(websocket_setup_error(
            error,
            "DBEV POST /api/ws-token was not found although the requested instances exist. Check the daemon version and proxy routing for this endpoint",
        ))
    }

    pub async fn post<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, anyhow::Error> {
        Self::decode(self.send(Method::POST, path, Some(body)).await?).await
    }

    pub async fn post_accepted<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, anyhow::Error> {
        Ok(self.post_accepted_with_location(path, body).await?.value)
    }

    pub async fn post_accepted_with_location<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<AcceptedResponse<T>, anyhow::Error> {
        let response = self.send(Method::POST, path, Some(body)).await?;
        if response.status() != reqwest::StatusCode::ACCEPTED {
            return Err(anyhow::Error::new(
                DisplayError::new(format!(
                    "DatabasesEverywhere returned HTTP {}; expected HTTP 202",
                    response.status()
                ))
                .with_status(StatusCode::BAD_GATEWAY),
            ));
        }
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        if location
            .as_deref()
            .is_some_and(|location| !location.starts_with("/api/") || location.starts_with("//"))
        {
            return Err(anyhow::Error::new(
                DisplayError::new("DatabasesEverywhere returned an invalid operation status URL")
                    .with_status(StatusCode::BAD_GATEWAY),
            ));
        }
        Ok(AcceptedResponse {
            value: Self::decode(response).await?,
            location,
        })
    }

    /// Streams an allow-listed raw upload to DBEV without replaying or buffering it.
    pub async fn post_import_upload<T: DeserializeOwned>(
        &self,
        path: &str,
        content_length: u64,
        encoded_filename: &str,
        sha256: Option<&str>,
        body: reqwest::Body,
    ) -> Result<T, anyhow::Error> {
        let request =
            self.import_upload_request(path, content_length, encoded_filename, sha256, body)?;

        let response = request.send().await.map_err(|error| {
            if error.is_timeout() {
                anyhow::Error::new(
                    DisplayError::new("upload stalled or exceeded its deadline")
                        .with_status(StatusCode::REQUEST_TIMEOUT),
                )
            } else {
                DisplayError::new("Panel could not reach the database host")
                    .with_status(StatusCode::BAD_GATEWAY)
                    .into()
            }
        })?;
        if !response.status().is_success() {
            return Err(Self::response_error(response).await);
        }
        if response.status() != reqwest::StatusCode::CREATED {
            return Err(anyhow::Error::new(
                DisplayError::new(format!(
                    "DatabasesEverywhere returned HTTP {}; expected HTTP 201",
                    response.status()
                ))
                .with_status(StatusCode::BAD_GATEWAY),
            ));
        }
        Self::decode(response).await
    }

    fn import_upload_request(
        &self,
        path: &str,
        content_length: u64,
        encoded_filename: &str,
        sha256: Option<&str>,
        body: reqwest::Body,
    ) -> Result<RequestBuilder, anyhow::Error> {
        let mut request = self
            .request(Method::POST, path)?
            .timeout(Duration::from_secs(3_600))
            .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
            .header(reqwest::header::CONTENT_LENGTH, content_length)
            .header("X-DBEV-Filename", encoded_filename)
            .body(body);
        if let Some(sha256) = sha256 {
            request = request.header("X-DBEV-SHA256", sha256);
        }
        Ok(request)
    }

    pub async fn patch<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, anyhow::Error> {
        Self::decode(self.send(Method::PATCH, path, Some(body)).await?).await
    }

    pub async fn delete<T: DeserializeOwned>(&self, path: &str) -> Result<T, anyhow::Error> {
        Self::decode(self.send::<()>(Method::DELETE, path, None).await?).await
    }

    pub async fn delete_success(&self, path: &str) -> Result<(), anyhow::Error> {
        self.send::<()>(Method::DELETE, path, None).await?;
        Ok(())
    }

    pub async fn delete_allow_not_found(
        &self,
        path: &str,
    ) -> Result<Option<serde_json::Value>, anyhow::Error> {
        if !path.starts_with("/api/") {
            return Err(anyhow::anyhow!(
                "refusing to call an invalid DatabasesEverywhere API path"
            ));
        }
        let mut request = self
            .client
            .delete(self.resolve_url(path)?)
            .bearer_auth(&self.token)
            .timeout(Duration::from_secs(900));
        if let Some(origin) = &self.origin {
            request = request.header(reqwest::header::ORIGIN, origin);
        }
        let response = request.send().await.map_err(Self::transport_error)?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !response.status().is_success() {
            return Err(Self::response_error(response).await);
        }
        Ok(Some(Self::decode(response).await?))
    }

    pub async fn download_signed(&self, path: &str) -> Result<Response, anyhow::Error> {
        if !path.starts_with("/api/instances/")
            || !path.contains("/download?token=")
            || path.starts_with("//")
        {
            return Err(anyhow::anyhow!(
                "DatabasesEverywhere returned an invalid signed download URL"
            ));
        }
        let mut request = self
            .client
            .get(self.resolve_url(path)?)
            .timeout(Duration::from_secs(900));
        if let Some(origin) = &self.origin {
            request = request.header(reqwest::header::ORIGIN, origin);
        }
        let response = request.send().await.map_err(Self::transport_error)?;
        if response.status().is_success() {
            Ok(response)
        } else {
            Err(Self::response_error(response).await)
        }
    }
}

const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// A failed request to the daemon, kept apart from anyhow so callers can tell
/// "nothing answered" from "the daemon answered with an error".
#[derive(Debug)]
pub struct ProbeFailure {
    pub message: String,
    /// What the daemon, or a proxy in front of it, answered. None when nothing answered.
    pub http_status: Option<StatusCode>,
}

impl ProbeFailure {
    fn local(message: String) -> Self {
        Self {
            message,
            http_status: None,
        }
    }

    async fn from_response(response: Response) -> Self {
        let status = response.status();
        let message = match response.json::<DbevErrorBody>().await {
            Ok(body) => format_error_body(&body),
            Err(_) => format!("DatabasesEverywhere returned HTTP {status}"),
        };
        Self {
            message,
            http_status: Some(
                StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
            ),
        }
    }

    fn from_transport(error: &reqwest::Error) -> Self {
        Self::local(describe_transport_error(error).to_owned())
    }

    pub fn is_auth(&self) -> bool {
        matches!(
            self.http_status,
            Some(StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        )
    }
}

impl std::fmt::Display for ProbeFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl From<ProbeFailure> for anyhow::Error {
    fn from(failure: ProbeFailure) -> Self {
        DisplayError::new(failure.message)
            .with_status(failure.http_status.unwrap_or(StatusCode::BAD_GATEWAY))
            .into()
    }
}

fn describe_transport_error(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        return "The database host did not answer in time. Check that the daemon is running and that a firewall is not dropping the connection.";
    }
    let mut chain = String::new();
    let mut source: Option<&dyn std::error::Error> = Some(error);
    while let Some(cause) = source {
        chain.push_str(&cause.to_string().to_lowercase());
        chain.push(' ');
        source = cause.source();
    }
    if chain.contains("dns")
        || chain.contains("lookup")
        || chain.contains("name or service not known")
    {
        "The host name in the daemon API URL could not be resolved. Check the address for typos."
    } else if chain.contains("certificate") || chain.contains("tls") || chain.contains("ssl") {
        "The TLS handshake with the database host failed. Check the certificate, or whether the API URL should use http instead of https."
    } else if chain.contains("refused") {
        "The database host refused the connection. Check that the daemon is running and listening on the port in the API URL."
    } else if error.is_connect() {
        "Panel could not connect to the database host. Check the API URL and that the panel can reach that address."
    } else {
        "Panel could not reach the database host"
    }
}

fn format_error_body(body: &DbevErrorBody) -> String {
    let nested_error = body.error.as_ref().and_then(serde_json::Value::as_object);
    let mut message = body
        .error
        .as_ref()
        .and_then(|error| {
            error
                .as_str()
                .or_else(|| error.get("message").and_then(serde_json::Value::as_str))
        })
        .or(body.message.as_deref())
        .or(body.detail.as_deref())
        .map(str::trim)
        .filter(|message| !message.is_empty())
        .unwrap_or("DatabasesEverywhere rejected the request")
        .to_owned();
    if let Some(code) = body
        .code
        .as_deref()
        .or_else(|| {
            nested_error
                .and_then(|error| error.get("code"))
                .and_then(serde_json::Value::as_str)
        })
        .map(str::trim)
        .filter(|code| !code.is_empty())
    {
        message.push_str(&format!(" [{code}]"));
    }
    if let Some(error_id) = body
        .error_id
        .as_deref()
        .or_else(|| {
            nested_error
                .and_then(|error| error.get("error_id"))
                .and_then(serde_json::Value::as_str)
        })
        .map(str::trim)
        .filter(|error_id| !error_id.is_empty())
    {
        message.push_str(&format!(" (error id: {error_id})"));
    }
    message
}

trait ReadableMessage {
    fn into_message(self) -> String;
}

impl ReadableMessage for String {
    fn into_message(self) -> String {
        self
    }
}

impl ReadableMessage for Vec<String> {
    fn into_message(self) -> String {
        self.join(", ")
    }
}

/// Panel releases differ on whether readable errors carry one message or a list.
pub(crate) fn readable_error(error: &anyhow::Error) -> Option<(String, StatusCode)> {
    extract_readable_error(error).map(|(message, status)| (message.into_message(), status))
}

pub(crate) fn websocket_setup_error(error: anyhow::Error, context: &str) -> anyhow::Error {
    match readable_error(&error) {
        Some((message, status)) => DisplayError::new(format!("{context}: {message}"))
            .with_status(status)
            .into(),
        None => error.context(context.to_owned()),
    }
}

pub(crate) fn has_status(error: &anyhow::Error, status: StatusCode) -> bool {
    extract_readable_error(error).is_some_and(|(_, actual)| actual == status)
}

fn pending_socket_creation(status: &serde_json::Value, instance_id: &str) -> bool {
    // A local 'creating' flag or absent progress is not proof of an active daemon operation.
    status
        .get("instance_id")
        .and_then(serde_json::Value::as_str)
        == Some(instance_id)
        && matches!(
            status.get("status").and_then(serde_json::Value::as_str),
            Some("creating" | "booting")
        )
}

fn get_retry_delay(attempt: usize) -> Duration {
    Duration::from_millis((250_u64.saturating_mul(2_u64.saturating_pow(attempt as u32))).min(2_000))
}

fn should_retry_request(
    method: Method,
    status: reqwest::StatusCode,
    attempt: usize,
    attempts: usize,
) -> bool {
    method == Method::GET
        && status == reqwest::StatusCode::SERVICE_UNAVAILABLE
        && attempt + 1 < attempts
}

#[cfg(test)]
mod tests;
