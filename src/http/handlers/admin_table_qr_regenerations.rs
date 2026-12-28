use laravel::prelude::*;
use serde_json::json;

use crate::actions::admin::{self, AdminError};

pub async fn store(Params(table_id): Params<u64>) -> laravel::Result<Response> {
    match admin::regenerate_table_qr(table_id).await? {
        Ok(table) => Ok(Json(json!({ "table": table })).into_response()),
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
