use laravel::auth::Authenticated;
use laravel::prelude::*;
use serde_json::json;

use crate::actions::kasir::{self, TransitionError};
use crate::models::{OrderPolicy, User};

#[laravel::input]
#[validate(authorize(OrderPolicy::reject))]
pub struct RejectOrder {
    #[validate(required, max_length(500))]
    pub reason: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Params(order_id): Params<u64>,
    Valid(form): Valid<RejectOrder>,
) -> laravel::Result<Response> {
    match kasir::reject_order(order_id, &user, &form.reason).await? {
        Ok(order) => Ok(Json(json!({ "order": order })).into_response()),
        Err(TransitionError::NotFound) => laravel::abort!(404, "Pesanan tidak ditemukan."),
        Err(TransitionError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
    }
}
