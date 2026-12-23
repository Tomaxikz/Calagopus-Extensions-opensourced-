use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

mod get {
    use serde::Serialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::GetServer,
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use sqlx::Row;
    use utoipa::ToSchema;

    #[derive(ToSchema, Serialize)]
    struct Response {
        files: Vec<String>,
    }

    #[utoipa::path(get, path = "/", responses(
        (status = OK, body = inline(Response)),
        (status = UNAUTHORIZED, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read")?;

        let rows = sqlx::query(
            r#"SELECT "file_path" FROM "dev_tomaxikz_configeditor_favorite_files" WHERE "user_uuid" = $1 AND "server_uuid" = $2 ORDER BY "created" DESC, "file_path" ASC"#,
        )
        .bind(user.uuid)
        .bind(server.uuid)
        .fetch_all(state.database.read())
        .await?;

        let files = rows
            .into_iter()
            .map(|row| row.get::<String, _>("file_path"))
            .collect();

        ApiResponse::new_serialized(Response { files }).ok()
    }
}

mod post {
    use axum::{body::Body, http::StatusCode};
    use serde::Deserialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::GetServer,
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Payload {
        file: compact_str::CompactString,
    }

    #[utoipa::path(post, path = "/", responses(
        (status = OK),
        (status = BAD_REQUEST, body = ApiError),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
    ), request_body = inline(Payload))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        mut server: GetServer,
        shared::Payload(data): shared::Payload<Payload>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read")?;

        if crate::parsers::supported_format(&data.file).is_none() {
            return ApiResponse::error("unsupported config file type")
                .with_status(StatusCode::BAD_REQUEST)
                .ok();
        }

        if server.is_ignored(&data.file, false) {
            return ApiResponse::error("file not found")
                .with_status(StatusCode::NOT_FOUND)
                .ok();
        }

        sqlx::query(
            r#"INSERT INTO "dev_tomaxikz_configeditor_favorite_files" ("user_uuid", "server_uuid", "file_path") VALUES ($1, $2, $3) ON CONFLICT ("user_uuid", "server_uuid", "file_path") DO NOTHING"#,
        )
        .bind(user.uuid)
        .bind(server.uuid)
        .bind(data.file.as_str())
        .execute(state.database.write())
        .await?;

        ApiResponse::new(Body::empty()).ok()
    }
}

mod delete {
    use axum::{body::Body, extract::Query, http::StatusCode};
    use serde::Deserialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::GetServer,
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Params {
        file: compact_str::CompactString,
    }

    #[utoipa::path(delete, path = "/", responses(
        (status = OK),
        (status = BAD_REQUEST, body = ApiError),
        (status = UNAUTHORIZED, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
        (
            "file" = String, Query,
            description = "The config file to remove from favorites",
            example = "/server.properties",
        ),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        server: GetServer,
        Query(params): Query<Params>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read")?;

        if crate::parsers::supported_format(&params.file).is_none() {
            return ApiResponse::error("unsupported config file type")
                .with_status(StatusCode::BAD_REQUEST)
                .ok();
        }

        sqlx::query(
            r#"DELETE FROM "dev_tomaxikz_configeditor_favorite_files" WHERE "user_uuid" = $1 AND "server_uuid" = $2 AND "file_path" = $3"#,
        )
        .bind(user.uuid)
        .bind(server.uuid)
        .bind(params.file.as_str())
        .execute(state.database.write())
        .await?;

        ApiResponse::new(Body::empty()).ok()
    }
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(get::route))
        .routes(routes!(post::route))
        .routes(routes!(delete::route))
        .with_state(state.clone())
}
