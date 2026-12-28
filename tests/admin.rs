use app::models::{DiningTable, Menu, Order, OrderItem, User, UserRole};
use laravel::model::create;
use laravel::prelude::*;
use laravel::testing::prelude::*;

#[laravel::test]
async fn admin_routes_are_forbidden_for_cashier_kitchen_and_guests(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;

    for path in [
        "/admin",
        "/admin/menus",
        "/admin/tables",
        "/admin/settings",
        "/admin/users",
    ] {
        app.get(path)
            .header("accept", "application/json")
            .await
            .assert_unauthorized();
        app.get(path).acting_as(&cashier).await.assert_forbidden();
        app.get(path).acting_as(&kitchen).await.assert_forbidden();
    }

    app.post("/admin/menus")
        .acting_as(&cashier)
        .json(json!({ "name": "Test", "category": "Kopi", "price": 10_000 }))
        .await
        .assert_forbidden();

    app.put("/admin/settings")
        .acting_as(&kitchen)
        .json(json!({ "tax_bp": 1100, "service_bp": 0 }))
        .await
        .assert_forbidden();

    Ok(())
}

#[laravel::test]
async fn admin_menu_crud_respects_snapshot_and_on_delete_restrict(app: Application) -> laravel::Result<()> {
    let admin = User::factory().role(UserRole::Admin).create().await?;

    // Create menu
    let created = app
        .post("/admin/menus")
        .acting_as(&admin)
        .json(json!({
            "name": "Es Kopi Gula Aren",
            "category": "Kopi",
            "price": 23_000,
            "image_url": "https://example.com/kopi.jpg",
            "is_available": true
        }))
        .await;
    created.assert_created();
    let menu_id = created.json()["menu"]["id"].as_u64().unwrap();

    // Negative price rejected
    app.post("/admin/menus")
        .acting_as(&admin)
        .json(json!({ "name": "Negatif", "category": "Kopi", "price": -500 }))
        .await
        .assert_unprocessable();

    // Order the menu so it gets referenced by order_items
    let order = Order::factory().create().await?;
    let menu = Menu::find_or_fail(menu_id).await?;
    let item = create!(OrderItem {
        order: &order,
        menu: &menu,
        menu_name: menu.name.clone(),
        unit_price: menu.price,
        qty: 1,
        notes: None::<String>,
    })
    .await?;

    // Update menu name & price: does NOT alter existing order_item snapshot
    app.put(format!("/admin/menus/{menu_id}"))
        .acting_as(&admin)
        .json(json!({
            "name": "Es Kopi Signature",
            "category": "Kopi",
            "price": 30_000,
            "is_available": false
        }))
        .await
        .assert_ok();

    let snapshot = OrderItem::find_or_fail(item.id).await?;
    assert_eq!(snapshot.menu_name, "Es Kopi Gula Aren");
    assert_eq!(snapshot.unit_price, 23_000);

    // Deleting an ordered menu fails with 409 (ON DELETE RESTRICT)
    app.delete(format!("/admin/menus/{menu_id}"))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await
        .assert_status(409);
    app.assert_database_has("menus", json!({ "id": menu_id })).await;

    // Deleting an unordered menu succeeds
    let unused = Menu::factory().create().await?;
    app.delete(format!("/admin/menus/{}", unused.id))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await
        .assert_ok();
    app.assert_database_missing("menus", json!({ "id": unused.id })).await;

    Ok(())
}

#[laravel::test]
async fn admin_table_crud_and_qr_regeneration_invalidates_old_token_immediately(
    app: Application,
) -> laravel::Result<()> {
    let admin = User::factory().role(UserRole::Admin).create().await?;
    let menu = create!(Menu::factory() { price: 15_000 }).await?;

    let created = app
        .post("/admin/tables")
        .acting_as(&admin)
        .json(json!({ "table_number": "T10", "is_active": true }))
        .await;
    created.assert_created();
    let table_id = created.json()["table"]["id"].as_u64().unwrap();
    let old_token = created.json()["table"]["qr_token"].as_str().unwrap().to_owned();

    // Duplicate table_number rejected with 422
    app.post("/admin/tables")
        .acting_as(&admin)
        .json(json!({ "table_number": "T10", "is_active": true }))
        .await
        .assert_unprocessable();

    // Old token works before regeneration
    app.get(format!("/order/{old_token}")).await.assert_ok();

    // Regenerate QR token
    let regen = app
        .post(format!("/admin/tables/{table_id}/regenerate-qr"))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await;
    regen.assert_ok();
    let new_token = regen.json()["table"]["qr_token"].as_str().unwrap().to_owned();
    assert_ne!(old_token, new_token);

    // Old token is immediately 404 for viewing & checkout; new token works
    app.get(format!("/order/{old_token}")).await.assert_not_found();
    app.post(format!("/order/{old_token}/checkout"))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await
        .assert_not_found();

    app.get(format!("/order/{new_token}")).await.assert_ok();
    app.post(format!("/order/{new_token}/checkout"))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await
        .assert_created();

    // Table with orders cannot be deleted -> 409
    app.delete(format!("/admin/tables/{table_id}"))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await
        .assert_status(409);

    // Empty table can be deleted
    let empty_table = DiningTable::factory().create().await?;
    app.delete(format!("/admin/tables/{}", empty_table.id))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await
        .assert_ok();

    Ok(())
}

#[laravel::test]
async fn admin_settings_update_affects_only_new_orders(app: Application) -> laravel::Result<()> {
    let admin = User::factory().role(UserRole::Admin).create().await?;
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 10_000 }).await?;

    // Out-of-range basis points rejected
    app.put("/admin/settings")
        .acting_as(&admin)
        .json(json!({ "tax_bp": 15_000, "service_bp": 0 }))
        .await
        .assert_unprocessable();

    // Set 10% tax, 0% service -> first order gets 11_000
    app.put("/admin/settings")
        .acting_as(&admin)
        .json(json!({ "tax_bp": 1000, "service_bp": 0 }))
        .await
        .assert_ok();

    let first = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await;
    first.assert_created();
    assert_eq!(first.json()["total_amount"], 11_000);
    let first_token = first.json()["status_token"].as_str().unwrap().to_owned();

    // Change to 11% tax + 5% service -> new order gets 11_600, old order stays 11_000
    app.put("/admin/settings")
        .acting_as(&admin)
        .json(json!({ "tax_bp": 1100, "service_bp": 500 }))
        .await
        .assert_ok();

    let second_table = DiningTable::factory().create().await?;
    let second = app
        .post(format!("/order/{}/checkout", second_table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await;
    second.assert_created();
    assert_eq!(second.json()["total_amount"], 11_600);

    let first_reloaded = Order::query()
        .filter(Order::status_token.eq(&first_token))
        .first_or_fail()
        .await?;
    assert_eq!(first_reloaded.tax_bp, 1000);
    assert_eq!(first_reloaded.service_bp, 0);
    assert_eq!(first_reloaded.total_amount, 11_000);

    Ok(())
}

#[laravel::test]
async fn admin_manages_staff_and_cannot_deactivate_or_demote_self(app: Application) -> laravel::Result<()> {
    let admin = User::factory().role(UserRole::Admin).create().await?;

    // Create new cashier
    let created = app
        .post("/admin/users")
        .acting_as(&admin)
        .json(json!({
            "name": "Budi Kasir",
            "email": "Budi@Example.com",
            "password": "password123",
            "role": "cashier",
            "is_active": true
        }))
        .await;
    created.assert_created();
    let staff_id = created.json()["user"]["id"].as_u64().unwrap();
    assert_eq!(created.json()["user"]["email"], "budi@example.com");

    // Duplicate email rejected
    app.post("/admin/users")
        .acting_as(&admin)
        .json(json!({
            "name": "Budi Duplikat",
            "email": "budi@example.com",
            "password": "password123",
            "role": "kitchen"
        }))
        .await
        .assert_unprocessable();

    // Created staff can log in
    let login = app
        .post("/login")
        .form([("email", "budi@example.com"), ("password", "password123")])
        .await;
    login.assert_redirect_to("/kasir");

    // Admin deactivates staff -> existing session is immediately blocked
    app.put(format!("/admin/users/{staff_id}"))
        .acting_as(&admin)
        .json(json!({
            "name": "Budi Kasir",
            "email": "budi@example.com",
            "role": "cashier",
            "is_active": false
        }))
        .await
        .assert_ok();

    app.get("/kasir")
        .with_cookies_from(&login)
        .await
        .assert_redirect_to("/login")
        .assert_guest();

    // Admin cannot deactivate or demote self -> 422
    app.put(format!("/admin/users/{}", admin.id))
        .acting_as(&admin)
        .json(json!({
            "name": admin.name,
            "email": admin.email,
            "role": "admin",
            "is_active": false
        }))
        .await
        .assert_unprocessable();

    app.put(format!("/admin/users/{}", admin.id))
        .acting_as(&admin)
        .json(json!({
            "name": admin.name,
            "email": admin.email,
            "role": "cashier",
            "is_active": true
        }))
        .await
        .assert_unprocessable();

    Ok(())
}
