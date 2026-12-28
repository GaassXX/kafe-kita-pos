use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;
use serde_json::json;

use crate::actions::orders::{self, CheckoutError, CheckoutItemInput};
use crate::models::{DiningTable, Menu};

#[laravel::input]
#[validate(anyone)]
pub struct CheckoutOrder {
    pub qr_token: Option<String>,
    #[validate(required, min_items(1), max_items(50))]
    pub items: Vec<CheckoutItem>,
}

#[laravel::input]
pub struct CheckoutItem {
    #[validate(required)]
    pub menu_id: u64,
    #[validate(required, min_value(1), max_value(99))]
    pub qty: i32,
    #[validate(max_length(255))]
    pub notes: Option<String>,
}

#[derive(Serialize)]
struct PublicTable {
    table_number: String,
    qr_token: String,
}

#[derive(Serialize)]
struct PublicMenu {
    id: u64,
    name: String,
    category: String,
    price: i32,
    image_url: Option<String>,
    is_available: bool,
}

#[derive(Serialize)]
struct PublicSettings {
    tax_bp: i32,
    service_bp: i32,
}

pub async fn show(Params(qr_token): Params<String>) -> laravel::Result<Page> {
    let Some(table) = DiningTable::query()
        .filter(DiningTable::qr_token.eq(&qr_token) & DiningTable::is_active.eq(true))
        .first()
        .await?
    else {
        laravel::abort!(404, "Meja tidak ditemukan. Silakan hubungi kasir.");
    };

    let menus: Vec<PublicMenu> = Menu::query()
        .order_by(Menu::category.asc())
        .order_by(Menu::name.asc())
        .get()
        .await?
        .into_iter()
        .map(|menu| PublicMenu {
            id: menu.id,
            name: menu.name,
            category: menu.category,
            price: menu.price,
            image_url: menu.image_url,
            is_available: menu.is_available,
        })
        .collect();

    let (tax_bp, service_bp) = orders::load_settings().await?;

    Ok(inertia::render(
        "Order/Show",
        props! {
            table => PublicTable {
                table_number: table.table_number,
                qr_token: table.qr_token,
            },
            menus => menus,
            settings => PublicSettings { tax_bp, service_bp },
        },
    ))
}

pub async fn store(Params(qr_token): Params<String>, input: ValidRequest<CheckoutOrder>) -> laravel::Result<Response> {
    let (form, request) = input.into_parts();

    if let Some(body_token) = form.qr_token.as_deref()
        && body_token != qr_token
    {
        invalid!(qr_token => "Token meja tidak sesuai.");
    }

    let idempotency_key = request.header("idempotency-key");
    let items: Vec<CheckoutItemInput> = form
        .items
        .into_iter()
        .map(|item| CheckoutItemInput {
            menu_id: item.menu_id,
            qty: item.qty,
            notes: item.notes,
        })
        .collect();

    match orders::checkout(&qr_token, items, idempotency_key).await? {
        Ok(outcome) => {
            let status_url = format!("/order/status/{}", outcome.order.status_token);

            if request.wants_json() {
                let status = if outcome.replayed {
                    StatusCode::OK
                } else {
                    StatusCode::CREATED
                };

                return Ok((
                    status,
                    Json(json!({
                        "status_token": outcome.order.status_token,
                        "status_url": status_url,
                        "order_code": outcome.order.order_code,
                        "total_amount": outcome.order.total_amount,
                    })),
                )
                    .into_response());
            }

            Ok(Redirect::to(&status_url).into_response())
        }
        Err(CheckoutError::TableNotFound) => {
            laravel::abort!(404, "Meja tidak ditemukan. Silakan hubungi kasir.");
        }
        Err(CheckoutError::TooManyWaitingOrders) => {
            laravel::abort!(
                429,
                "Meja ini masih memiliki pesanan yang menunggu konfirmasi kasir. Selesaikan atau batalkan pesanan sebelumnya terlebih dahulu."
            );
        }
        Err(CheckoutError::InvalidInput { field, message }) => {
            if request.wants_json() {
                return Ok((
                    StatusCode::UNPROCESSABLE_ENTITY,
                    Json(json!({
                        "message": message,
                        "errors": { field: [message] },
                    })),
                )
                    .into_response());
            }

            invalid!(items => message);
        }
        Err(CheckoutError::UnavailableMenus(names)) => {
            let message = format!("Menu berikut sedang habis: {}.", names.join(", "));

            if request.wants_json() {
                return Ok((
                    StatusCode::UNPROCESSABLE_ENTITY,
                    Json(json!({
                        "message": message,
                        "errors": { "items": [message] },
                        "unavailable_menus": names,
                    })),
                )
                    .into_response());
            }

            invalid!(items => message);
        }
    }
}
