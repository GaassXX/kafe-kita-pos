use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::actions::dapur;

pub async fn index(request: Request) -> laravel::Result<Response> {
    let snapshot = dapur::list_kds().await?;

    if request.wants_json() {
        return Ok(Json(snapshot).with_header("cache-control", "no-store").into_response());
    }

    Ok(inertia::render("Dapur/Index", props! { initialKds => snapshot }).into_response())
}
