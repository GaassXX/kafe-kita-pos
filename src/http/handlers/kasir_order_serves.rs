use laravel::auth::Authenticated;
use laravel::prelude::*;
use serde_json::json;

use crate::actions::kasir::{self, TransitionError};
use crate::models::{OrderPolicy, User};

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Params(order_id): Params<u64>,
) -> laravel::Result<Response> {
    user.authorize(OrderPolicy::serve, ()).await?;

    match kasir::serve_order(order_id, &user).await? {
        Ok(order) => Ok(Json(json!({ "order": order })).into_response()),
        Err(TransitionError::NotFound) => laravel::abort!(404, "Pesanan tidak ditemukan."),
        Err(TransitionError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
    }
}
