mod core_archive;

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use shared::{
    GetState, State,
    extensions::{
        Extension, ExtensionRouteBuilder,
        index_html::IndexHtmlBuilder,
        settings::{
            ExtensionSettings, ExtensionSettingsDeserializer, SettingsDeserializeExt,
            SettingsDeserializer, SettingsSerializeExt, SettingsSerializer,
        },
    },
    models::{admin_activity::GetAdminActivityLogger, user::GetPermissionManager},
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};

const DEDICATED_ROUTES: &str = "dedicated_admin_routes";

#[derive(Default, Serialize, Deserialize, ToSchema)]
struct Settings {
    dedicated_admin_routes: bool,
}

#[async_trait::async_trait]
impl SettingsSerializeExt for Settings {
    async fn serialize(
        &self,
        serializer: SettingsSerializer,
    ) -> anyhow::Result<SettingsSerializer> {
        Ok(serializer.write_serde_setting(DEDICATED_ROUTES, &self.dedicated_admin_routes)?)
    }
}

#[async_trait::async_trait]
impl SettingsDeserializeExt for Settings {
    async fn deserialize_boxed(
        &self,
        deserializer: SettingsDeserializer<'_>,
    ) -> anyhow::Result<ExtensionSettings> {
        Ok(Box::new(Settings {
            dedicated_admin_routes: deserializer
                .read_serde_setting::<Option<bool>>(DEDICATED_ROUTES)?
                .unwrap_or(false),
        }))
    }
}

#[utoipa::path(put, path = "/", request_body = Settings, responses((status = OK)))]
async fn update(
    state: GetState,
    permissions: GetPermissionManager,
    activity: GetAdminActivityLogger,
    shared::Payload(input): shared::Payload<Settings>,
) -> ApiResponseResult {
    permissions.has_admin_permission("settings.update")?;

    {
        let mut settings = state.settings.get_mut().await?;
        let core = settings.find_mut_extension_settings::<Settings>()?;
        core.dedicated_admin_routes = input.dedicated_admin_routes;
        settings.save().await?;
    }

    activity
        .log(
            "dev.tomaxikz.extensioncore:settings.update",
            serde_json::json!(input),
        )
        .await;

    ApiResponse::new_serialized(input).ok()
}

#[derive(Default)]
pub struct ExtensionStruct;

#[async_trait::async_trait]
impl Extension for ExtensionStruct {
    async fn settings_deserializer(&self, _state: State) -> ExtensionSettingsDeserializer {
        Arc::new(Settings::default())
    }

    async fn initialize_index_html(
        &mut self,
        _state: State,
        builder: IndexHtmlBuilder,
    ) -> IndexHtmlBuilder {
        builder.add_variable(DEDICATED_ROUTES, |settings| {
            let core = settings.find_extension_settings::<Settings>()?;

            Ok(core.dedicated_admin_routes.into())
        });
        builder
    }

    async fn initialize_router(
        &mut self,
        state: State,
        builder: ExtensionRouteBuilder,
    ) -> ExtensionRouteBuilder {
        core_archive::mount(builder, &state).add_admin_api_router(|router| {
            router.nest(
                "/extensions/dev.tomaxikz.extensioncore/settings",
                OpenApiRouter::new()
                    .routes(routes!(update))
                    .with_state(state.clone()),
            )
        })
    }
}
