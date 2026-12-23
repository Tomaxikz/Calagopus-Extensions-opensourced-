use shared::State;
use utoipa_axum::router::OpenApiRouter;

mod buffer;
mod favorites;
mod file;
mod tree;

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .nest("/buffer", buffer::router(state))
        .nest("/favorites", favorites::router(state))
        .nest("/file", file::router(state))
        .nest("/tree", tree::router(state))
        .with_state(state.clone())
}
