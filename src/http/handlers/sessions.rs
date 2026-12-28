use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::inertia::{self, Inertia, Page, props};
use laravel::prelude::*;
use laravel::validation::invalid;

use crate::http::handlers::{admin, dapur, kasir};
use crate::models::{User, UserRole};

#[laravel::input]
#[validate(anyone)]
pub struct Login {
    #[transform(lowercase)]
    #[validate(required, email)]
    pub email: String,
    #[validate(required)]
    pub password: Password,
    #[serde(default)]
    pub remember: bool,
}

#[laravel::auth::page(login)]
pub async fn create() -> Page {
    inertia::render("Auth/Login", props! {})
}

pub async fn store(auth: Auth<User>, Valid(form): Valid<Login>) -> laravel::Result<Redirect> {
    let Some(user) = auth.validate(&form.email, &form.password).await? else {
        invalid!(email => "Email atau kata sandi tidak sesuai.");
    };

    if !user.is_active {
        invalid!(email => "Akun ini tidak aktif. Hubungi admin.");
    }

    auth.login(&user).remember(form.remember).await?;

    let redirect = match user.role {
        UserRole::Cashier => Redirect::intended(kasir::index, ()),
        UserRole::Kitchen => Redirect::intended(dapur::index, ()),
        UserRole::Admin => Redirect::intended(admin::index, ()),
    };

    Ok(redirect)
}

pub async fn destroy(auth: Auth<User>, inertia: Inertia) -> laravel::Result<Redirect> {
    auth.logout().await?;
    inertia.clear_history();

    Ok(redirect!(create))
}
