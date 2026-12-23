use crate::handler::{github, settings};
use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

pub fn settings(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(settings::admin_get::route))
        .routes(routes!(settings::admin_put::route))
        .with_state(state.clone())
}

pub fn git(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(github::admin_get))
        .routes(routes!(github::admin_secret))
        .with_state(state.clone())
}
