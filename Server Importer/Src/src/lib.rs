use shared::{
    State,
    events::EventHandlerHandle,
    extensions::{
        Extension, ExtensionPermissionsBuilder, ExtensionRouteBuilder,
        background_tasks::BackgroundTaskBuilder,
    },
    models::{
        EventEmittingModel,
        server::{Server, ServerEvent},
    },
    permissions::PermissionGroup,
};

mod core_archive;
mod handlers;
mod models;
mod services;

#[derive(Default)]
pub struct ExtensionStruct {
    handler: Option<EventHandlerHandle>,
}

#[async_trait::async_trait]
impl Extension for ExtensionStruct {
    async fn initialize(&mut self, _: State) {
        self.handler = Some(Server::register_event_handler(|state, event| async move {
            if let ServerEvent::InstallCompleted { server, .. } = &*event {
                services::reconcile::on_install_completed(state, server.uuid);
            }
            Ok(())
        }));
    }
    async fn initialize_router(
        &mut self,
        state: State,
        builder: ExtensionRouteBuilder,
    ) -> ExtensionRouteBuilder {
        let builder = core_archive::mount(builder, &state);
        builder
            .add_client_api_router(|router| {
                router.nest(
                    "/extensions/dev.tomaxikz.serverimporter/servers/{server}",
                    handlers::server::router(&state),
                )
            })
            .add_admin_api_router(|router| {
                router.nest(
                    "/extensions/dev.tomaxikz.serverimporter",
                    handlers::admin::router(&state),
                )
            })
            .add_global_router(|router| {
                router.nest(
                    "/api/extensions/dev.tomaxikz.serverimporter/installer",
                    handlers::installer::router(&state),
                )
            })
    }
    async fn initialize_permissions(
        &mut self,
        _: State,
        builder: ExtensionPermissionsBuilder,
    ) -> ExtensionPermissionsBuilder {
        builder.add_server_permission_group(
            "importer",
            PermissionGroup {
                description: "Server Importer",
                permissions: [
                    ("read", "View import profiles, history and progress."),
                    (
                        "manage",
                        "Manage saved import profiles and browse remote hosts.",
                    ),
                    (
                        "import",
                        "Run imports; also requires settings.install, files.create, files.delete, control.start and control.stop.",
                    ),
                ]
                .into_iter()
                .collect(),
            },
        )
    }
    async fn initialize_background_tasks(
        &mut self,
        _: State,
        builder: BackgroundTaskBuilder,
    ) -> BackgroundTaskBuilder {
        builder
            .add_task("reconcile-server-imports", |state| async move {
                tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                services::reconcile::sweep(&state).await
            })
            .await;
        builder
    }
}
