use crate::handler::{documents, git, image, stream};
use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .nest("/documents", documents(state))
        .nest("/git", git(state))
        .nest("/image", image(state))
        .nest("/stream", stream(state))
        .with_state(state.clone())
}

fn documents(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(documents::sheet_get, documents::sheet_post))
        .routes(routes!(documents::word_get, documents::word_post))
        .routes(routes!(documents::pdf_pages))
        .routes(routes!(documents::pdf_assemble))
        .routes(routes!(documents::pdf_images))
        .routes(routes!(documents::pdf_export))
        .with_state(state.clone())
}

fn git(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(git::status))
        .routes(routes!(git::diff))
        .routes(routes!(git::branches))
        .routes(routes!(git::fetch))
        .routes(routes!(git::pull))
        .routes(routes!(git::push))
        .routes(routes!(git::commit))
        .routes(routes!(git::switch))
        .routes(routes!(git::discard))
        .routes(routes!(git::abort_merge))
        .routes(routes!(git::clone_repository))
        .with_state(state.clone())
}

fn image(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(image::get::route))
        .routes(routes!(image::post::route))
        .with_state(state.clone())
}

fn stream(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(stream::get::route))
        .with_state(state.clone())
}
