use laravel::auth::{Authenticate, RedirectIfAuthenticated};
use laravel::http::middleware::Throttle;
use laravel::prelude::*;

use crate::http::handlers::{
    admin, admin_menus, admin_settings, admin_table_qr_regenerations, admin_tables, admin_users, dapur,
    dapur_order_advances, kasir, kasir_menu_availabilities, kasir_order_acceptances, kasir_order_rejections,
    kasir_order_serves, kasir_order_voids, kasir_riwayat, order_cancellations, order_statuses, orders, sessions,
    welcome,
};
use crate::http::middleware::{ensure_active_staff, require_roles, throttle_checkout_per_table};
use crate::models::UserRole;

const KASIR_ROLES: &[UserRole] = &[UserRole::Cashier, UserRole::Admin];
const DAPUR_ROLES: &[UserRole] = &[UserRole::Kitchen, UserRole::Admin];
const ADMIN_ROLES: &[UserRole] = &[UserRole::Admin];

pub fn routes(route: &mut Router) {
    route.get("/", welcome::show);

    route.get("/order/status/{status_token}", order_statuses::show);
    route.post("/order/status/{status_token}/cancel", order_cancellations::store);
    route.get("/order/{qr_token}", orders::show);
    route
        .post("/order/{qr_token}/checkout", orders::store)
        .middleware(Throttle::per_minute(60).bucket("checkout_ip"))
        .middleware(throttle_checkout_per_table);

    route.middleware(RedirectIfAuthenticated).group(|route| {
        route.get("/login", sessions::create);
        route.post("/login", sessions::store);
    });

    route.middleware(Authenticate).group(|route| {
        route.post("/logout", sessions::destroy);

        route.middleware(ensure_active_staff).group(|route| {
            route
                .prefix("/kasir")
                .middleware(require_roles(KASIR_ROLES))
                .group(|route| {
                    route.get("/", kasir::index);
                    route.get("/riwayat", kasir_riwayat::index);
                    route.post("/orders/{id}/accept", kasir_order_acceptances::store);
                    route.post("/orders/{id}/reject", kasir_order_rejections::store);
                    route.post("/orders/{id}/serve", kasir_order_serves::store);
                    route.post("/orders/{id}/void", kasir_order_voids::store);
                    route.patch("/menus/{id}/availability", kasir_menu_availabilities::update);
                });

            route
                .prefix("/dapur")
                .middleware(require_roles(DAPUR_ROLES))
                .group(|route| {
                    route.get("/", dapur::index);
                    route.post("/orders/{id}/advance", dapur_order_advances::store);
                });

            route
                .prefix("/admin")
                .middleware(require_roles(ADMIN_ROLES))
                .group(|route| {
                    route.get("/", admin::index);

                    route.get("/menus", admin_menus::index);
                    route.post("/menus", admin_menus::store);
                    route.put("/menus/{id}", admin_menus::update);
                    route.delete("/menus/{id}", admin_menus::destroy);

                    route.get("/tables", admin_tables::index);
                    route.post("/tables", admin_tables::store);
                    route.put("/tables/{id}", admin_tables::update);
                    route.delete("/tables/{id}", admin_tables::destroy);
                    route.post("/tables/{id}/regenerate-qr", admin_table_qr_regenerations::store);

                    route.get("/settings", admin_settings::show);
                    route.put("/settings", admin_settings::update);

                    route.get("/users", admin_users::index);
                    route.post("/users", admin_users::store);
                    route.put("/users/{id}", admin_users::update);
                });
        });
    });

    route.fallback(async || laravel::abort(404));
}
