use laravel::auth::Authenticated;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::civil::Date;

use crate::actions::kasir;
use crate::models::{OrderPolicy, User};

#[laravel::query]
pub struct RiwayatQuery {
    pub from: Option<String>,
    pub to: Option<String>,
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    Query(query): Query<RiwayatQuery>,
    request: Request,
) -> laravel::Result<Response> {
    user.authorize(OrderPolicy::view_history, ()).await?;

    let today = kasir::today_business_date()?;
    let from = parse_date(query.from.as_deref()).unwrap_or(today);
    let to = parse_date(query.to.as_deref()).unwrap_or(from);

    let report = kasir::list_history(from, to).await?;

    if request.wants_json() {
        return Ok(Json(report).with_header("cache-control", "no-store").into_response());
    }

    Ok(inertia::render("Kasir/Riwayat", props! { report => report }).into_response())
}

fn parse_date(raw: Option<&str>) -> Option<Date> {
    raw?.trim().parse::<Date>().ok()
}
