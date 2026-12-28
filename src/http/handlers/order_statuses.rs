use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::actions::orders;

pub async fn show(Params(status_token): Params<String>, request: Request) -> laravel::Result<Response> {
    let Some(order) = orders::load_public_status(&status_token).await? else {
        laravel::abort!(404, "Pesanan tidak ditemukan.");
    };

    if request.wants_json() {
        return Ok(Json(order).with_header("cache-control", "no-store").into_response());
    }

    Ok(inertia::render("Order/Status", props! { order => order }).into_response())
}
