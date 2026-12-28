use laravel::http::middleware::Throttle;
use laravel::http::{Next, middleware};
use laravel::prelude::*;
use laravel::rate_limit::Limit;

#[middleware]
pub async fn throttle_checkout_per_table(
    Params(qr_token): Params<String>,
    request: Request,
    next: Next,
) -> laravel::Result<Response> {
    Throttle::per_minute(5)
        .and(Limit::per_hour(30))
        .bucket("checkout_table")
        .by(format!("table:{qr_token}"))
        .handle(request, next)
        .await
}
