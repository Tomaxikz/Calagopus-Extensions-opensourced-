use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

mod get {
    use axum::{extract::Query, http::StatusCode};
    use serde::{Deserialize, Serialize};
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Params {
        #[serde(default = "default_directory")]
        directory: compact_str::CompactString,
    }

    fn default_directory() -> compact_str::CompactString {
        "/".into()
    }

    #[derive(ToSchema, Serialize)]
    pub struct TreeEntry {
        name: compact_str::CompactString,
        path: String,
        directory: bool,
        file: bool,
        has_children: bool,
        format: Option<crate::parsers::ConfigFormat>,
    }

    #[derive(ToSchema, Serialize)]
    struct Response {
        directory: compact_str::CompactString,
        entries: Vec<TreeEntry>,
    }

    #[utoipa::path(get, path = "/", responses(
        (status = OK, body = inline(Response)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
        (
            "directory" = String, Query,
            description = "The directory to list supported config files from",
            example = "/",
        ),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        mut server: GetServer,
        Query(params): Query<Params>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read")?;

        if server.is_ignored(&params.directory, true) {
            return ApiResponse::error("directory not found")
                .with_status(StatusCode::NOT_FOUND)
                .ok();
        }

        let api_client = server
            .node
            .fetch_cached(&state.database)
            .await?
            .api_client(&state.database)
            .await?;
        let ignored = server.0.subuser_ignored_files.clone().unwrap_or_default();
        let directory = params.directory.trim_end_matches('/');
        let mut entries = Vec::new();
        let mut scanned = 0;
        let mut page = 1;

        loop {
            let response = match api_client
                .get_servers_server_files_list(
                    server.uuid,
                    &wings_api::servers_server_files_list::get::Query {
                        directory: Some(params.directory.clone()),
                        ignored: Some(ignored.clone()),
                        per_page: Some(100),
                        page: Some(page),
                        sort: Some(wings_api::DirectorySortingMode::NameAsc),
                        ..Default::default()
                    },
                )
                .await
            {
                Ok(data) => data,
                Err(wings_api::client::ApiHttpError::Http(StatusCode::NOT_FOUND, err)) => {
                    return ApiResponse::new_serialized(ApiError::new_wings_value(err))
                        .with_status(StatusCode::NOT_FOUND)
                        .ok();
                }
                Err(err) => return Err(err.into()),
            };

            if response.entries.is_empty() {
                break;
            }

            // Wings counts every entry, including files the editor does not support.
            scanned += response.entries.len() as u64;
            for entry in response.entries {
                let path = format!("{directory}/{}", entry.name);
                let format = crate::parsers::supported_format(&path);
                if !entry.directory && format.is_none() {
                    continue;
                }

                entries.push(TreeEntry {
                    name: entry.name,
                    path,
                    directory: entry.directory,
                    file: entry.file,
                    has_children: entry.directory,
                    format,
                });
            }

            if scanned >= response.total {
                break;
            }
            page += 1;
        }

        ApiResponse::new_serialized(Response {
            directory: params.directory,
            entries,
        })
        .ok()
    }
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(get::route))
        .with_state(state.clone())
}
