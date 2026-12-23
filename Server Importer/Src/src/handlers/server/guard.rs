use axum::{
    extract::{Path, Request},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Response},
};
use shared::{
    GetState,
    models::{
        server::{Server, ServerActivityLogger, ServerStatus},
        user::{AuthMethod, GetAuthMethod, GetPermissionManager, GetUser, GetUserImpersonator},
    },
    response::ApiResponse,
};
use std::sync::Arc;

pub(super) fn locked_reason(server: &Server) -> Option<&'static str> {
    let reason = server.unavailable_reason()?;
    let installing = !server.suspended
        && server.destination_node.is_none()
        && server.status == Some(ServerStatus::Installing);
    (!installing).then_some(reason)
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn server_auth(
    state: GetState,
    user: GetUser,
    user_impersonator: GetUserImpersonator,
    permissions: GetPermissionManager,
    auth: GetAuthMethod,
    ip: shared::GetIp,
    Path(params): Path<Vec<String>>,
    mut req: Request,
    next: Next,
) -> Response {
    let Some(identifier) = params.first() else {
        return ApiResponse::error("server not found")
            .with_status(StatusCode::NOT_FOUND)
            .into_response();
    };
    let server = match Server::by_user_identifier(&state.database, &permissions, identifier).await {
        Ok(Some(server)) => server,
        Ok(None) => {
            return ApiResponse::error("server not found")
                .with_status(StatusCode::NOT_FOUND)
                .into_response();
        }
        Err(error) => return ApiResponse::from(error).into_response(),
    };

    if let Some(message) = locked_reason(&server)
        && !(server.suspended && permissions.has_admin_permission("servers.update").is_ok())
    {
        return ApiResponse::error(message)
            .with_status(StatusCode::CONFLICT)
            .into_response();
    }

    req.extensions_mut().insert(permissions.for_server(&server));
    req.extensions_mut().insert(ServerActivityLogger {
        state: Arc::clone(&state),
        server_uuid: server.uuid,
        user_uuid: user.uuid,
        impersonator_uuid: user_impersonator.as_ref().map(|i| i.uuid),
        user_admin: user.admin,
        user_owner: user.uuid == server.owner.uuid,
        user_subuser: server.subuser_permissions.is_some(),
        api_key_uuid: match &**auth {
            AuthMethod::ApiKey(api_key) => Some(api_key.uuid),
            _ => None,
        },
        ip: ip.0,
    });
    req.extensions_mut().insert(user.0);
    req.extensions_mut().insert(user_impersonator.0);
    req.extensions_mut().insert(server);

    next.run(req).await
}
