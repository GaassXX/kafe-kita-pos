use laravel::auth::Authenticated;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde_json::json;

use crate::actions::admin;
use crate::models::User;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateSettings {
    #[validate(required, min_value(0), max_value(10000))]
    pub tax_bp: i32,
    #[validate(required, min_value(0), max_value(10000))]
    pub service_bp: i32,
}

pub async fn show(request: Request) -> laravel::Result<Response> {
    let settings = admin::get_settings().await?;

    if request.wants_json() {
        return Ok(Json(json!({ "settings": settings })).into_response());
    }

    Ok(inertia::render("Admin/Settings", props! { settings }).into_response())
}

pub async fn update(
    Authenticated(user): Authenticated<User>,
    Valid(form): Valid<UpdateSettings>,
) -> laravel::Result<Response> {
    let settings = admin::update_settings(form.tax_bp, form.service_bp, &user).await?;

    Ok(Json(json!({ "settings": settings })).into_response())
}
