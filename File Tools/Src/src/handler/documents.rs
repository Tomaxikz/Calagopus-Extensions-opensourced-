use crate::service::documents::{
    DocError, csv, docx, docx_format, export, pdf, sheet, xlsx, xlsx_format,
};
use crate::service::features::{self, Feature};
use crate::service::wings_file;
use axum::{Json, extract::Query, http::StatusCode};
use serde::{Deserialize, Serialize};
use shared::{
    ApiError, GetState, State,
    models::{
        server::{GetServer, GetServerActivityLogger, Server},
        user::{GetPermissionManager, GetUser},
    },
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;

const MAX_FILES: usize = 200;

#[derive(ToSchema, Deserialize)]
pub struct FileParams {
    file: compact_str::CompactString,
}

#[derive(ToSchema, Serialize)]
pub struct WriteResponse {
    size: u64,
}

fn extension(file: &str) -> String {
    file.rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default()
}

fn unprocessable(error: DocError) -> ApiResponse {
    ApiResponse::error(error.0).with_status(StatusCode::UNPROCESSABLE_ENTITY)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, DocError> + Send + 'static,
) -> Result<T, ApiResponse> {
    match tokio::task::spawn_blocking(work).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(error)) => Err(unprocessable(error)),
        Err(error) => Err(anyhow::Error::from(error).into()),
    }
}

async fn read_file(
    state: &State,
    user: uuid::Uuid,
    server: &mut Server,
    file: &str,
) -> Result<Vec<u8>, ApiResponse> {
    if server.is_ignored(file, false) {
        return Err(ApiResponse::error("file not found").with_status(StatusCode::NOT_FOUND));
    }
    let response = wings_file::download(state, user, server, file, None).await?;
    wings_file::read_source(
        response,
        wings_file::MAX_SOURCE_SIZE,
        "The file is too large to open here.",
    )
    .await
}

async fn write_file(
    state: &State,
    user: uuid::Uuid,
    server: &mut Server,
    activity_logger: &GetServerActivityLogger,
    file: &str,
    bytes: Vec<u8>,
) -> ApiResponseResult {
    if server.is_ignored(file, false) {
        return Err(ApiResponse::error("file not found").with_status(StatusCode::NOT_FOUND));
    }

    let size = wings_file::write(state, user, server, activity_logger, file, bytes).await?;
    ApiResponse::new_serialized(WriteResponse { size }).ok()
}

fn check_output(output: &str) -> Result<(), ApiResponse> {
    if extension(output) != "pdf" || output.ends_with('/') {
        return Err(ApiResponse::error(
            "The new file's name has to end in .pdf.",
        ));
    }
    Ok(())
}

#[utoipa::path(get, path = "/sheet", responses(
    (status = OK, body = sheet::Book),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID"), ("file" = String, Query, description = "An .xlsx, .xlsm, .csv or .tsv file")))]
pub async fn sheet_get(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    Query(params): Query<FileParams>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.read-content")?;
    features::require(&state, Feature::Spreadsheet).await?;
    let bytes = read_file(&state, user.uuid, &mut server, &params.file).await?;
    let file = params.file.to_string();
    let book = blocking(move || {
        let ext = extension(&file);
        match ext.as_str() {
            "csv" | "tsv" | "tab" => {
                csv::read(&bytes, file.rsplit('/').next().unwrap_or(&file), &ext)
            }
            _ => xlsx::read(bytes),
        }
    })
    .await?;
    ApiResponse::new_serialized(book).ok()
}

#[derive(ToSchema, Deserialize)]
pub struct SheetEdits {
    #[serde(default)]
    edits: Vec<sheet::CellEdit>,
    #[serde(default)]
    formats: Vec<xlsx_format::CellFormat>,
    #[serde(default)]
    merges: Vec<xlsx_format::MergeEdit>,
    #[serde(default)]
    sizes: Vec<xlsx_format::SizeEdit>,
}

#[utoipa::path(post, path = "/sheet", responses(
    (status = OK, body = inline(WriteResponse)),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID"), ("file" = String, Query, description = "The spreadsheet to save into")), request_body = inline(SheetEdits))]
pub async fn sheet_post(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    activity_logger: GetServerActivityLogger,
    Query(params): Query<FileParams>,
    Json(body): Json<SheetEdits>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.update")?;
    features::require(&state, Feature::Spreadsheet).await?;
    let bytes = read_file(&state, user.uuid, &mut server, &params.file).await?;
    let file = params.file.to_string();
    let saved = blocking(move || {
        let ext = extension(&file);
        match ext.as_str() {
            "csv" | "tsv" | "tab" => csv::patch(&bytes, &ext, &body.edits),
            _ => xlsx::patch_all(
                bytes,
                &xlsx::Changes {
                    edits: &body.edits,
                    formats: &body.formats,
                    merges: &body.merges,
                    sizes: &body.sizes,
                },
            ),
        }
    })
    .await?;
    write_file(
        &state,
        user.uuid,
        &mut server,
        &activity_logger,
        &params.file,
        saved,
    )
    .await
}

#[utoipa::path(get, path = "/word", responses(
    (status = OK, body = docx::WordDocument),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID"), ("file" = String, Query, description = "A .docx file")))]
pub async fn word_get(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    Query(params): Query<FileParams>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.read-content")?;
    features::require(&state, Feature::Word).await?;
    let bytes = read_file(&state, user.uuid, &mut server, &params.file).await?;
    let document = blocking(move || docx::read(bytes)).await?;
    ApiResponse::new_serialized(document).ok()
}

#[derive(ToSchema, Deserialize)]
pub struct WordEdits {
    #[serde(default)]
    edits: Vec<docx::RunEdit>,
    #[serde(default)]
    paragraphs: Vec<docx_format::ParagraphEdit>,
}

#[utoipa::path(post, path = "/word", responses(
    (status = OK, body = inline(WriteResponse)),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID"), ("file" = String, Query, description = "The document to save into")), request_body = inline(WordEdits))]
pub async fn word_post(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    activity_logger: GetServerActivityLogger,
    Query(params): Query<FileParams>,
    Json(body): Json<WordEdits>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.update")?;
    features::require(&state, Feature::Word).await?;
    let bytes = read_file(&state, user.uuid, &mut server, &params.file).await?;
    let saved = blocking(move || docx::patch_all(bytes, &body.edits, &body.paragraphs)).await?;
    write_file(
        &state,
        user.uuid,
        &mut server,
        &activity_logger,
        &params.file,
        saved,
    )
    .await
}

#[derive(ToSchema, Serialize)]
pub struct PagesResponse {
    pages: Vec<pdf::PageInfo>,
}

#[utoipa::path(get, path = "/pdf/pages", responses(
    (status = OK, body = inline(PagesResponse)),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID"), ("file" = String, Query, description = "A PDF")))]
pub async fn pdf_pages(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    Query(params): Query<FileParams>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.read-content")?;
    features::require(&state, Feature::Pdf).await?;
    let bytes = read_file(&state, user.uuid, &mut server, &params.file).await?;
    let pages = blocking(move || pdf::info(&bytes)).await?;
    ApiResponse::new_serialized(PagesResponse { pages }).ok()
}

#[derive(ToSchema, Deserialize)]
pub struct AssembleBody {
    files: Vec<compact_str::CompactString>,
    pages: Vec<pdf::PagePick>,
    output: compact_str::CompactString,
}

#[utoipa::path(post, path = "/pdf/assemble", responses(
    (status = OK, body = inline(WriteResponse)),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID")), request_body = inline(AssembleBody))]
pub async fn pdf_assemble(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    activity_logger: GetServerActivityLogger,
    Json(body): Json<AssembleBody>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.read-content")?;
    permissions.has_server_permission("files.create")?;
    features::require(&state, Feature::Pdf).await?;
    check_output(&body.output)?;
    if body.files.is_empty() || body.files.len() > MAX_FILES || body.pages.len() > 20_000 {
        return ApiResponse::error("Pick between 1 and 200 files.").ok();
    }
    let mut sources = Vec::new();
    for file in &body.files {
        let is_image = export::IMAGE_EXTENSIONS.contains(&extension(file).as_str());
        let bytes = read_file(&state, user.uuid, &mut server, file).await?;
        sources.push((bytes, is_image));
    }
    let pages = body.pages;
    let output = blocking(move || {
        let sources = sources
            .into_iter()
            .map(|(bytes, is_image)| {
                if is_image {
                    pdf::images_to_pdf(&[bytes], pdf::PageSize::A4)
                } else {
                    Ok(bytes)
                }
            })
            .collect::<Result<Vec<_>, _>>()?;
        pdf::assemble(&sources, &pages)
    })
    .await?;
    write_file(
        &state,
        user.uuid,
        &mut server,
        &activity_logger,
        &body.output,
        output,
    )
    .await
}

#[derive(ToSchema, Deserialize)]
pub struct ImagesBody {
    files: Vec<compact_str::CompactString>,
    output: compact_str::CompactString,
    #[serde(default)]
    page_size: Option<String>,
}

#[utoipa::path(post, path = "/pdf/images", responses(
    (status = OK, body = inline(WriteResponse)),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID")), request_body = inline(ImagesBody))]
pub async fn pdf_images(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    activity_logger: GetServerActivityLogger,
    Json(body): Json<ImagesBody>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.read-content")?;
    permissions.has_server_permission("files.create")?;
    features::require(&state, Feature::Pdf).await?;
    check_output(&body.output)?;
    if body.files.is_empty() || body.files.len() > MAX_FILES {
        return ApiResponse::error("Pick between 1 and 200 images.").ok();
    }
    let mut images = Vec::new();
    for file in &body.files {
        images.push(read_file(&state, user.uuid, &mut server, file).await?);
    }
    let size = if body.page_size.as_deref() == Some("image") {
        pdf::PageSize::Image
    } else {
        pdf::PageSize::A4
    };
    let output = blocking(move || pdf::images_to_pdf(&images, size)).await?;
    write_file(
        &state,
        user.uuid,
        &mut server,
        &activity_logger,
        &body.output,
        output,
    )
    .await
}

#[derive(ToSchema, Deserialize)]
pub struct ExportBody {
    file: compact_str::CompactString,
    output: compact_str::CompactString,
}

#[utoipa::path(post, path = "/pdf/export", responses(
    (status = OK, body = inline(WriteResponse)),
    (status = NOT_FOUND, body = ApiError),
    (status = UNPROCESSABLE_ENTITY, body = ApiError),
), params(("server" = uuid::Uuid, description = "The server ID")), request_body = inline(ExportBody))]
pub async fn pdf_export(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    activity_logger: GetServerActivityLogger,
    Json(body): Json<ExportBody>,
) -> ApiResponseResult {
    permissions.has_server_permission("files.read-content")?;
    permissions.has_server_permission("files.create")?;
    features::require(&state, Feature::Pdf).await?;
    check_output(&body.output)?;
    let bytes = read_file(&state, user.uuid, &mut server, &body.file).await?;
    let file = body.file.to_string();
    let output = blocking(move || export::export(bytes, &file)).await?;
    write_file(
        &state,
        user.uuid,
        &mut server,
        &activity_logger,
        &body.output,
        output,
    )
    .await
}
