use laravel::auth::Auth;
use laravel::http::{Next, middleware};
use laravel::prelude::*;

use crate::http::handlers::sessions;
use crate::models::{User, UserRole};

#[middleware]
pub async fn ensure_active_staff(auth: Auth<User>, request: Request, next: Next) -> laravel::Result<Response> {
    if let Some(user) = auth.user().await?
        && !user.is_active
    {
        auth.logout().await?;

        if request.wants_json() {
            laravel::abort!(401);
        }

        return Ok(redirect!(sessions::create).into_response());
    }

    Ok(next.run(request).await)
}

#[middleware]
pub async fn require_roles(
    auth: Auth<User>,
    request: Request,
    next: Next,
    roles: &'static [UserRole],
) -> laravel::Result<Response> {
    let allowed = auth.user().await?.is_some_and(|user| roles.contains(&user.role));

    laravel::abort_unless(allowed, 403)?;

    Ok(next.run(request).await)
}
