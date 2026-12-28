use laravel::prelude::*;

use crate::http::handlers::{admin, dapur, kasir, sessions};
use crate::models::{User, UserRole};

pub async fn show(request: Request) -> laravel::Result<Redirect> {
    if let Some(user) = request.user::<User>().await? {
        return Ok(match user.role {
            UserRole::Cashier => redirect!(kasir::index),
            UserRole::Kitchen => redirect!(dapur::index),
            UserRole::Admin => redirect!(admin::index),
        });
    }

    Ok(redirect!(sessions::create))
}
