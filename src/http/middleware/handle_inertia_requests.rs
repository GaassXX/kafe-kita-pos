use laravel::inertia::{self, Props, props};
use laravel::prelude::*;
use serde::Serialize;

use crate::models::{User, UserRole};

#[derive(Serialize)]
struct AuthUser {
    id: u64,
    name: String,
    email: String,
    role: UserRole,
}

pub struct HandleInertiaRequests;

impl inertia::Middleware for HandleInertiaRequests {
    fn configure(&self, config: inertia::Config) -> inertia::Config {
        config.encrypt_history(true)
    }

    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;
        let auth_user = user.map(|user| AuthUser {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
        });

        Ok(props! {
            name => laravel::config().app.name.clone(),
            auth => props! { user => auth_user },
            status => request.session().ok().and_then(|session| session.get::<String>("status")),
        })
    }

    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
