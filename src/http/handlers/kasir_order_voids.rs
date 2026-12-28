use laravel::auth::Authenticated;
use laravel::prelude::*;
use serde_json::json;

use crate::actions::kasir::{self, VoidOrderError, VoidOrderInput};
use crate::models::{Order, OrderPolicy, PaymentMethod, User};

#[laravel::input]
#[validate(authenticated)]
pub struct VoidOrder {
    #[validate(required, max_length(500))]
    pub reason: String,
    #[validate(required)]
    pub refund_method: PaymentMethod,
    #[validate(min_value(1))]
    pub refund_amount: Option<i32>,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Params(order_id): Params<u64>,
    Valid(form): Valid<VoidOrder>,
) -> laravel::Result<Response> {
    let Some(order) = Order::find(order_id).await? else {
        laravel::abort!(404, "Pesanan tidak ditemukan.");
    };

    user.authorize(OrderPolicy::void, &order).await?;

    let input = VoidOrderInput {
        reason: form.reason,
        refund_method: form.refund_method,
        refund_amount: form.refund_amount,
    };

    match kasir::void_order(order_id, &user, input).await? {
        Ok(order) => Ok(Json(json!({ "order": order })).into_response()),
        Err(VoidOrderError::NotFound) => laravel::abort!(404, "Pesanan tidak ditemukan."),
        Err(VoidOrderError::Forbidden) => {
            laravel::abort!(403, "Hanya Admin yang dapat membatalkan pesanan yang sudah diantar.");
        }
        Err(VoidOrderError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({
                "message": message,
                "errors": { field: [message] },
            })),
        )
            .into_response()),
        Err(VoidOrderError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
    }
}
