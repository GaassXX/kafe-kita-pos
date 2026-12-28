use laravel::prelude::*;
use serde_json::json;

use crate::actions::kasir;
use crate::models::MenuPolicy;

#[laravel::input]
#[validate(authorize(MenuPolicy::toggle_availability))]
pub struct UpdateMenuAvailability {
    pub is_available: bool,
}

pub async fn update(
    Params(menu_id): Params<u64>,
    Valid(form): Valid<UpdateMenuAvailability>,
) -> laravel::Result<Response> {
    let Some(menu) = kasir::set_menu_availability(menu_id, form.is_available).await? else {
        laravel::abort!(404, "Menu tidak ditemukan.");
    };

    Ok(Json(json!({ "menu": menu })).into_response())
}
