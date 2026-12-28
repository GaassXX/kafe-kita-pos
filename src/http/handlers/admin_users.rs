use laravel::auth::Authenticated;
use laravel::hash::Password;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde_json::json;

use crate::actions::admin::{self, AdminError, CreateUserInput, UpdateUserInput};
use crate::models::{User, UserRole};

#[laravel::input]
#[validate(authenticated)]
pub struct CreateStaff {
    #[validate(required, max_length(150))]
    pub name: String,
    #[transform(lowercase)]
    #[validate(required, email, max_length(255))]
    pub email: String,
    #[validate(required, min_length(8))]
    pub password: Password,
    #[validate(required)]
    pub role: UserRole,
    #[serde(default = "default_true")]
    pub is_active: bool,
}

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateStaff {
    #[validate(required, max_length(150))]
    pub name: String,
    #[transform(lowercase)]
    #[validate(required, email, max_length(255))]
    pub email: String,
    #[validate(min_length(8))]
    pub password: Option<Password>,
    #[validate(required)]
    pub role: UserRole,
    pub is_active: bool,
}

fn default_true() -> bool {
    true
}

pub async fn index(request: Request) -> laravel::Result<Response> {
    let users = admin::list_users().await?;

    if request.wants_json() {
        return Ok(Json(json!({ "users": users })).into_response());
    }

    Ok(inertia::render("Admin/Users", props! { users }).into_response())
}

pub async fn store(Valid(form): Valid<CreateStaff>) -> laravel::Result<Response> {
    match admin::create_user(CreateUserInput {
        name: form.name,
        email: form.email,
        password: form.password,
        role: form.role,
        is_active: form.is_active,
    })
    .await?
    {
        Ok(user) => Ok((StatusCode::CREATED, Json(json!({ "user": user }))).into_response()),
        Err(AdminError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "message": message, "errors": { field: [message] } })),
        )
            .into_response()),
        Err(AdminError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
        Err(AdminError::NotFound) => laravel::abort!(404, "Staf tidak ditemukan."),
    }
}

pub async fn update(
    Authenticated(actor): Authenticated<User>,
    Params(target_id): Params<u64>,
    Valid(form): Valid<UpdateStaff>,
) -> laravel::Result<Response> {
    match admin::update_user(
        target_id,
        &actor,
        UpdateUserInput {
            name: form.name,
            email: form.email,
            password: form.password,
            role: form.role,
            is_active: form.is_active,
        },
    )
    .await?
    {
        Ok(user) => Ok(Json(json!({ "user": user })).into_response()),
        Err(AdminError::NotFound) => laravel::abort!(404, "Staf tidak ditemukan."),
        Err(AdminError::InvalidInput { field, message }) => Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "message": message, "errors": { field: [message] } })),
        )
            .into_response()),
        Err(AdminError::Conflict(message)) => {
            Ok((StatusCode::CONFLICT, Json(json!({ "message": message }))).into_response())
        }
    }
}
