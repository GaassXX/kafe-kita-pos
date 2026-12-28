use laravel::inertia::{self, Page, props};

use crate::actions::admin;

pub async fn index() -> laravel::Result<Page> {
    let summary = admin::dashboard().await?;
    let tables = admin::list_tables().await?;
    let menus = admin::list_menus().await?;

    Ok(inertia::render("Admin/Index", props! { summary, tables, menus }))
}
