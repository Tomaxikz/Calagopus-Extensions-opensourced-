use crate::handler::{github, settings};
use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

pub fn settings(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(settings::public_get::route))
        .with_state(state.clone())
}

pub fn github_callback(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(github::callback))
        .with_state(state.clone())
}
