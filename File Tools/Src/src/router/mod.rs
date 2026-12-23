use shared::{State, extensions::ExtensionRouteBuilder};

mod admin;
mod client;
mod public;
mod server;

const PACKAGE: &str = "dev.tomaxikz.filetools";

pub fn register(builder: ExtensionRouteBuilder, state: &State) -> ExtensionRouteBuilder {
    builder
        .add_global_router(|router| {
            router.nest(
                &format!("/api/extensions/{PACKAGE}/settings"),
                public::settings(state),
            )
        })
        .add_global_router(|router| {
            router.nest(
                &format!("/api/extensions/{PACKAGE}/github"),
                public::github_callback(state),
            )
        })
        .add_admin_api_router(|router| {
            router
                .nest(
                    &format!("/extensions/{PACKAGE}/settings"),
                    admin::settings(state),
                )
                .nest(&format!("/extensions/{PACKAGE}/git"), admin::git(state))
        })
        .add_client_api_router(|router| {
            router.nest(
                &format!("/extensions/{PACKAGE}/github"),
                client::github(state),
            )
        })
        .add_client_server_api_router(|router| {
            router.nest(&format!("/extensions/{PACKAGE}"), server::router(state))
        })
}
