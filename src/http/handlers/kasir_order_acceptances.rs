use laravel::auth::Authenticated;
use laravel::prelude::*;
use serde_json::json;

use crate::actions::kasir::{self, AcceptOrderError, AcceptOrderInput};
use crate::models::{OrderPolicy, PaymentMethod, User};

#[laravel::input]
#[validate(authorize(OrderPolicy::accept))]
pub struct AcceptOrder {
    #[validate(required)]
    pub payment_method: PaymentMethod,
    #[validate(min_value(0))]
    pub cash_received: Option<i32>,
    #[serde(default)]
    pub qris_confirmed: bool,
    #[serde(default)]
    pub confirm_unavailable: bool,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Params(order_id): Params<u64>,
    Valid(form): Valid<AcceptOrder>,
) -> laravel::Result<Response> {
    let input = AcceptOrderInput {
        payment_method: form.payment_method,
        cash_received: form.cash_received,
        qris_confirmed: form.qris_confirmed,
        confirm_unavailable: form.confirm_unavailable,
    };

    match kasir::accept_order(order_id, &user, input).await? {
        Ok(order) => Ok(Json(json!({ "order": order })).into_response()),
        Err(AcceptOrderError::NotFound) => laravel::abort!(404, "Pesanan tidak ditemukan."),
        Err(AcceptOrderError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({
                "message": message,
                "errors": { field: [message] },
            })),
        )
            .into_response()),
        Err(AcceptOrderError::UnavailableMenus(menus)) => Ok((
            StatusCode::CONFLICT,
            Json(json!({
                "code": "unavailable_menus",
                "message": "Sebagian menu pada pesanan ini sedang ditandai habis.",
                "unavailable_menus": menus,
            })),
        )
            .into_response()),
        Err(AcceptOrderError::Conflict(message)) => Ok((
            StatusCode::CONFLICT,
            Json(json!({
                "code": "status_conflict",
                "message": message,
            })),
        )
            .into_response()),
    }
}
