use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde_json::json;

use crate::actions::admin::{self, AdminError, SaveTableInput};

#[laravel::input]
#[validate(authenticated)]
pub struct SaveTable {
    #[validate(required, max_length(20))]
    pub table_number: String,
    #[serde(default = "default_true")]
    pub is_active: bool,
}

fn default_true() -> bool {
    true
}

pub async fn index(request: Request) -> laravel::Result<Response> {
    let tables = admin::list_tables().await?;

    if request.wants_json() {
        return Ok(Json(json!({ "tables": tables })).into_response());
    }

    Ok(inertia::render("Admin/Tables", props! { tables }).into_response())
}

pub async fn store(Valid(form): Valid<SaveTable>) -> laravel::Result<Response> {
    match admin::create_table(SaveTableInput {
        table_number: form.table_number,
        is_active: form.is_active,
    })
    .await?
    {
        Ok(table) => Ok((StatusCode::CREATED, Json(json!({ "table": table }))).into_response()),
        Err(AdminError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "message": message, "errors": { field: [message] } })),
        )
            .into_response()),
        Err(AdminError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
        Err(AdminError::NotFound) => laravel::abort!(404, "Meja tidak ditemukan."),
    }
}

pub async fn update(Params(table_id): Params<u64>, Valid(form): Valid<SaveTable>) -> laravel::Result<Response> {
    match admin::update_table(
        table_id,
        SaveTableInput {
            table_number: form.table_number,
            is_active: form.is_active,
        },
    )
    .await?
    {
        Ok(table) => Ok(Json(json!({ "table": table })).into_response()),
        Err(AdminError::NotFound) => laravel::abort!(404, "Meja tidak ditemukan."),
        Err(AdminError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "message": message, "errors": { field: [message] } })),
        )
            .into_response()),
        Err(AdminError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
    }
}

pub async fn destroy(Params(table_id): Params<u64>) -> laravel::Result<Response> {
    match admin::delete_table(table_id).await? {
        Ok(()) => Ok(Json(json!({ "deleted": true })).into_response()),
        Err(AdminError::NotFound) => laravel::abort!(404, "Meja tidak ditemukan."),
        Err(AdminError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
        Err(AdminError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "message": message, "errors": { field: [message] } })),
        )
            .into_response()),
    }
}
