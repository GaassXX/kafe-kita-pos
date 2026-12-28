use laravel::auth::Authenticated;
use laravel::http::UploadedFile;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde_json::json;

use crate::actions::admin::{self, AdminError, SaveMenuInput};
use crate::models::{MenuPolicy, User};

#[laravel::input]
#[validate(authorize(MenuPolicy::manage))]
pub struct SaveMenu {
    #[validate(required, max_length(150))]
    pub name: String,
    #[validate(required, max_length(80))]
    pub category: String,
    #[validate(required, min_value(0))]
    pub price: i32,
    #[validate(max_length(1000))]
    pub image_url: Option<String>,
    #[validate(image, max_kilobytes(4096))]
    pub image: Option<UploadedFile>,
    #[serde(default = "default_true")]
    pub is_available: bool,
}

fn default_true() -> bool {
    true
}

async fn resolve_image_url(image: Option<UploadedFile>, image_url: Option<String>) -> laravel::Result<Option<String>> {
    if let Some(file) = image {
        let path = file.store("menus").disk("public").await?;
        return Ok(Some(format!("/storage/{path}")));
    }

    Ok(image_url)
}

pub async fn index(Authenticated(user): Authenticated<User>, request: Request) -> laravel::Result<Response> {
    user.authorize(MenuPolicy::manage, ()).await?;

    let menus = admin::list_menus().await?;

    if request.wants_json() {
        return Ok(Json(json!({ "menus": menus })).into_response());
    }

    Ok(inertia::render("Admin/Menus", props! { menus }).into_response())
}

pub async fn store(Valid(form): Valid<SaveMenu>) -> laravel::Result<Response> {
    let image_url = resolve_image_url(form.image, form.image_url).await?;
    let menu = admin::create_menu(SaveMenuInput {
        name: form.name,
        category: form.category,
        price: form.price,
        image_url,
        is_available: form.is_available,
    })
    .await?;

    Ok((StatusCode::CREATED, Json(json!({ "menu": menu }))).into_response())
}

pub async fn update(Params(menu_id): Params<u64>, Valid(form): Valid<SaveMenu>) -> laravel::Result<Response> {
    let image_url = resolve_image_url(form.image, form.image_url).await?;
    match admin::update_menu(
        menu_id,
        SaveMenuInput {
            name: form.name,
            category: form.category,
            price: form.price,
            image_url,
            is_available: form.is_available,
        },
    )
    .await?
    {
        Ok(menu) => Ok(Json(json!({ "menu": menu })).into_response()),
        Err(AdminError::NotFound) => laravel::abort!(404, "Menu tidak ditemukan."),
        Err(AdminError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
        Err(AdminError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "message": message, "errors": { field: [message] } })),
        )
            .into_response()),
    }
}

pub async fn destroy(
    Authenticated(user): Authenticated<User>,
    Params(menu_id): Params<u64>,
) -> laravel::Result<Response> {
    user.authorize(MenuPolicy::manage, ()).await?;

    match admin::delete_menu(menu_id).await? {
        Ok(()) => Ok(Json(json!({ "deleted": true })).into_response()),
        Err(AdminError::NotFound) => laravel::abort!(404, "Menu tidak ditemukan."),
        Err(AdminError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
        Err(AdminError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "message": message, "errors": { field: [message] } })),
        )
            .into_response()),
    }
}
