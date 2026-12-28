use laravel::prelude::*;
use serde_json::json;

use crate::actions::orders::{self, CancelError};

pub async fn store(Params(status_token): Params<String>, request: Request) -> laravel::Result<Response> {
    match orders::cancel_by_customer(&status_token).await? {
        Ok(order) => {
            if request.wants_json() {
                return Ok(Json(json!({ "order": order })).into_response());
            }

            Ok(Redirect::to(format!("/order/status/{status_token}")).into_response())
        }
        Err(CancelError::NotFound) => {
            laravel::abort!(404, "Pesanan tidak ditemukan.");
        }
        Err(CancelError::Conflict) => {
            let latest = orders::load_public_status(&status_token).await?;

            if request.wants_json() {
                return Ok((
                    StatusCode::CONFLICT,
                    Json(json!({
                        "message": "Status pesanan sudah berubah dan tidak dapat dibatalkan.",
                        "order": latest,
                    })),
                )
                    .into_response());
            }

            laravel::abort!(409, "Status pesanan sudah berubah dan tidak dapat dibatalkan.");
        }
    }
}
