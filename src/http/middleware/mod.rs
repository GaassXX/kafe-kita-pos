mod auth;
mod handle_inertia_requests;
mod order_rate_limit;

use laravel::http::{Next, middleware};
use laravel::prelude::*;

pub use auth::{ensure_active_staff, require_roles};
pub use handle_inertia_requests::HandleInertiaRequests;
pub use order_rate_limit::throttle_checkout_per_table;

#[middleware]
pub async fn example_middleware(request: Request, next: Next) -> Response {
    next.run(request).await
}
