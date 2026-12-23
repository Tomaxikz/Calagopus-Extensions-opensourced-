use crate::handler::github;
use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

pub fn github(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(github::overview, github::unlink))
        .routes(routes!(github::link_token))
        .routes(routes!(github::oauth_start))
        .routes(routes!(github::repositories))
        .with_state(state.clone())
}
