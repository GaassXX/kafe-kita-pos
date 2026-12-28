use laravel::auth::Authenticated;
use laravel::prelude::*;
use serde_json::json;

use crate::actions::dapur;
use crate::actions::kasir::TransitionError;
use crate::models::{KitchenStatus, OrderPolicy, User};

#[laravel::input]
#[validate(authorize(OrderPolicy::advance_kitchen))]
pub struct AdvanceOrder {
    pub from_status: Option<KitchenStatus>,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Params(order_id): Params<u64>,
    Valid(form): Valid<AdvanceOrder>,
) -> laravel::Result<Response> {
    match dapur::advance_order(order_id, &user, form.from_status).await? {
        Ok(order) => Ok(Json(json!({ "order": order })).into_response()),
        Err(TransitionError::NotFound) => laravel::abort!(404, "Pesanan tidak ditemukan."),
        Err(TransitionError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
    }
}
