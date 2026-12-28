use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::actions::kasir::{self, KasirFilter};

#[laravel::query]
pub struct QueueQuery {
    pub status: Option<String>,
}

pub async fn index(Query(query): Query<QueueQuery>, request: Request) -> laravel::Result<Response> {
    let filter = KasirFilter::from_query(query.status.as_deref());
    let queue = kasir::list_queue(filter).await?;

    if request.wants_json() {
        return Ok(Json(queue).with_header("cache-control", "no-store").into_response());
    }

    Ok(inertia::render("Kasir/Index", props! { initialQueue => queue }).into_response())
}
