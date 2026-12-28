use app::actions::orders;
use app::models::{
    CancelType, DiningTable, KitchenStatus, Menu, Order, OrderItem, OrderStatus, OrderStatusLog, PaymentMethod,
    PaymentStatus,
};
use laravel::db;
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::testing::prelude::*;
use laravel::time::ToSpan;

async fn seed_tax_settings(tax_bp: i32, service_bp: i32) -> laravel::Result<()> {
    db::query!(
        "INSERT INTO settings (id, tax_bp, service_bp) VALUES (1, {tax_bp}, {service_bp})
         ON CONFLICT (id) DO UPDATE SET tax_bp = {tax_bp}, service_bp = {service_bp}"
    )
    .statement()
    .await?;
    Ok(())
}

#[laravel::test]
async fn order_page_renders_for_active_table_and_rejects_invalid_or_inactive_qr(
    app: Application,
) -> laravel::Result<()> {
    let active_table = DiningTable::factory().create().await?;
    let inactive_table = DiningTable::factory().inactive().create().await?;
    Menu::factory().create().await?;

    app.get(format!("/order/{}", active_table.qr_token)).await.assert_ok();
    app.get(format!("/order/{}", inactive_table.qr_token))
        .await
        .assert_not_found();
    app.get("/order/token-yang-tidak-ada").await.assert_not_found();

    Ok(())
}

#[laravel::test]
async fn checkout_computes_prices_on_server_and_ignores_client_manipulation(app: Application) -> laravel::Result<()> {
    seed_tax_settings(1100, 500).await?;
    let table = DiningTable::factory().create().await?;
    let mut coffee = create!(Menu::factory() {
        name: "Kopi Susu",
        price: 22_005,
        is_available: true,
    })
    .await?;

    let response = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({
            "qr_token": table.qr_token,
            "total_amount": 1,
            "order_status": "accepted",
            "payment_status": "paid",
            "items": [
                {
                    "menu_id": coffee.id,
                    "qty": 1,
                    "notes": "tanpa gula",
                    "unit_price": 1,
                    "price": 1,
                    "menu_name": "Gratis"
                }
            ]
        }))
        .await;

    response.assert_created();
    let payload = response.json();
    let status_token = payload["status_token"].as_str().expect("status_token");

    // 22_005 * 1100 / 10000 = 2420.55 -> half-up = 2421
    // 22_005 * 500 / 10000 = 1100.25 -> half-up = 1100
    let expected_total = 22_005 + 2_421 + 1_100;
    assert_eq!(payload["total_amount"], expected_total);

    let order = Order::query()
        .filter(Order::status_token.eq(status_token))
        .with(Order::items)
        .first_or_fail()
        .await?;

    assert_eq!(order.order_status, OrderStatus::Waiting);
    assert_eq!(order.payment_status, PaymentStatus::Unpaid);
    assert_eq!(order.kitchen_status, KitchenStatus::Pending);
    assert_eq!(order.subtotal_amount, 22_005);
    assert_eq!(order.tax_bp, 1100);
    assert_eq!(order.tax_amount, 2_421);
    assert_eq!(order.service_bp, 500);
    assert_eq!(order.service_amount, 1_100);
    assert_eq!(order.total_amount, expected_total);

    let items = &*order.items;
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].menu_name, "Kopi Susu");
    assert_eq!(items[0].unit_price, 22_005);
    assert_eq!(items[0].notes.as_deref(), Some("tanpa gula"));

    // Changing master menu and settings later does not mutate existing order snapshots.
    update!(coffee {
        name: "Kopi Baru",
        price: 99_000
    })
    .await?;
    seed_tax_settings(2000, 1000).await?;

    let reloaded = Order::query()
        .filter(Order::id.eq(order.id))
        .with(Order::items)
        .first_or_fail()
        .await?;
    assert_eq!(reloaded.total_amount, expected_total);
    assert_eq!(reloaded.tax_bp, 1100);
    assert_eq!(reloaded.items[0].menu_name, "Kopi Susu");
    assert_eq!(reloaded.items[0].unit_price, 22_005);

    let logs = OrderStatusLog::query()
        .filter(OrderStatusLog::order_id.eq(order.id))
        .get()
        .await?;
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].to_value, "waiting");

    Ok(())
}

#[laravel::test]
async fn checkout_uses_default_10_percent_tax_when_settings_row_is_missing(app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 15_000 }).await?;

    let response = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 2 }] }))
        .await;

    response.assert_created();
    // 30_000 subtotal + 10% (1000 bp) PBJT = 33_000
    assert_eq!(response.json()["total_amount"], 33_000);

    let order = Order::query()
        .filter(Order::status_token.eq(response.json()["status_token"].as_str().unwrap()))
        .first_or_fail()
        .await?;
    assert_eq!(order.tax_bp, 1000);
    assert_eq!(order.tax_amount, 3_000);
    assert_eq!(order.service_bp, 0);

    Ok(())
}

#[laravel::test]
async fn checkout_merges_duplicate_menu_ids_and_validates_limits(app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 10_000 }).await?;

    let merged = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({
            "items": [
                { "menu_id": menu.id, "qty": 2, "notes": "less ice" },
                { "menu_id": menu.id, "qty": 3, "notes": "tanpa gula" }
            ]
        }))
        .await;
    merged.assert_created();
    // 50_000 subtotal + 10% default tax = 55_000
    assert_eq!(merged.json()["total_amount"], 55_000);

    let order = Order::query()
        .filter(Order::status_token.eq(merged.json()["status_token"].as_str().unwrap()))
        .with(Order::items)
        .first_or_fail()
        .await?;
    let items: &[OrderItem] = &order.items;
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].qty, 5);
    assert_eq!(items[0].notes.as_deref(), Some("less ice; tanpa gula"));

    app.post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({
            "items": [
                { "menu_id": menu.id, "qty": 60 },
                { "menu_id": menu.id, "qty": 50 }
            ]
        }))
        .await
        .assert_unprocessable();

    Ok(())
}

#[laravel::test]
async fn checkout_rejects_unavailable_missing_and_invalid_items(app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let sold_out = create!(Menu::factory().unavailable() { name: "Sop Buntut" }).await?;
    let available = Menu::factory().create().await?;

    let sold_out_res = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": sold_out.id, "qty": 1 }] }))
        .await;
    sold_out_res.assert_unprocessable();
    assert_eq!(sold_out_res.json()["unavailable_menus"], json!(["Sop Buntut"]));

    app.post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": available.id, "qty": 0 }] }))
        .await
        .assert_unprocessable();

    app.post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [] }))
        .await
        .assert_unprocessable();

    app.post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": 999_999, "qty": 1 }] }))
        .await
        .assert_unprocessable();

    app.assert_database_empty("orders").await;

    Ok(())
}

#[laravel::test]
async fn checkout_is_idempotent_for_repeated_keys_and_allows_next_order_after_first_is_handled(
    app: Application,
) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 20_000 }).await?;

    let first = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .header("Idempotency-Key", "idem-abc-1")
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await;
    first.assert_created();

    // Repeated request with same Idempotency-Key replays the order (200) and is not blocked by max-1-waiting.
    let replay = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .header("Idempotency-Key", "idem-abc-1")
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await;
    replay.assert_ok();
    assert_eq!(first.json()["status_token"], replay.json()["status_token"]);

    // A different order on the same table while the first is still waiting is rejected (max 1 waiting per table).
    app.post(format!("/order/{}/checkout", table.qr_token))
        .header("Idempotency-Key", "idem-abc-2")
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 2 }] }))
        .await
        .assert_too_many_requests();

    // Once the first order is accepted, the customer can place a new order at the same table.
    let mut first_order = Order::query()
        .filter(Order::status_token.eq(first.json()["status_token"].as_str().unwrap()))
        .first_or_fail()
        .await?;
    update!(first_order {
        order_status: OrderStatus::Accepted,
        payment_status: PaymentStatus::Paid,
        payment_method: PaymentMethod::Cash,
        paid_at: laravel::now(),
        accepted_at: laravel::now(),
    })
    .await?;

    let second_order = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .header("Idempotency-Key", "idem-abc-2")
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 2 }] }))
        .await;
    second_order.assert_created();
    assert_ne!(first.json()["status_token"], second_order.json()["status_token"]);
    assert_eq!(first.json()["order_code"], "A-001");
    assert_eq!(second_order.json()["order_code"], "A-002");

    app.assert_database_count("orders", 2).await;

    Ok(())
}

#[laravel::test]
async fn checkout_enforces_max_one_waiting_and_table_rate_limit(app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 12_000 }).await?;

    // 1 active waiting order already exists -> next checkout is rejected with 429.
    create!(Order::factory() { table: &table }).await?;

    app.post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await
        .assert_too_many_requests();

    // Once the stale waiting order passes 15 minutes, a new checkout lazily expires it and succeeds.
    app.travel(16.minutes());
    app.post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await
        .assert_created();

    // Separate table tests per-table rate limit (5 checkouts/minute) by cancelling each order after creating it.
    let second_table = DiningTable::factory().create().await?;
    for _ in 0..5 {
        let res = app
            .post(format!("/order/{}/checkout", second_table.qr_token))
            .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
            .await;
        res.assert_created();
        let token = res.json()["status_token"].as_str().unwrap().to_owned();
        app.post(format!("/order/status/{token}/cancel"))
            .header("accept", "application/json")
            .await
            .assert_ok();
    }

    app.post(format!("/order/{}/checkout", second_table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await
        .assert_too_many_requests();

    Ok(())
}

#[laravel::test]
async fn concurrent_checkouts_on_the_same_table_only_create_one_waiting_order(app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 15_000 }).await?;

    let req_a = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .header("Idempotency-Key", "concurrent-a")
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }));
    let req_b = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .header("Idempotency-Key", "concurrent-b")
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }));

    let (res_a, res_b) = tokio::join!(req_a, req_b);
    let statuses = [res_a.status().as_u16(), res_b.status().as_u16()];

    assert!(statuses.contains(&201), "expected one 201, got {statuses:?}");
    assert!(statuses.contains(&429), "expected one 429, got {statuses:?}");
    app.assert_database_count("orders", 1).await;

    Ok(())
}

#[laravel::test]
async fn public_status_hides_internal_ids_and_lazy_expires_after_15_minutes(app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 18_000 }).await?;

    let created = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await;
    created.assert_created();
    let token = created.json()["status_token"].as_str().unwrap().to_owned();

    let status_res = app
        .get(format!("/order/status/{token}"))
        .header("accept", "application/json")
        .await;
    status_res.assert_ok();
    let body = status_res.json();
    assert_eq!(body["order_status"], "waiting");
    assert_eq!(body["table_number"], table.table_number);
    assert!(body.get("id").is_none());
    assert!(body.get("table_id").is_none());
    assert!(body.get("paid_by").is_none());
    assert!(body["remaining_seconds"].as_i64().unwrap() > 0);

    app.travel(16.minutes());

    let expired_res = app
        .get(format!("/order/status/{token}"))
        .header("accept", "application/json")
        .await;
    expired_res.assert_ok();
    let expired = expired_res.json();
    assert_eq!(expired["order_status"], "cancelled");
    assert_eq!(expired["cancel_type"], "expired");
    assert_eq!(expired["is_terminal"], true);

    Ok(())
}

#[laravel::test]
async fn customer_can_cancel_waiting_order_but_gets_409_if_already_accepted(app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { price: 25_000 }).await?;

    let first = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await;
    let first_token = first.json()["status_token"].as_str().unwrap().to_owned();

    let cancelled = app
        .post(format!("/order/status/{first_token}/cancel"))
        .header("accept", "application/json")
        .await;
    cancelled.assert_ok();
    assert_eq!(cancelled.json()["order"]["order_status"], "cancelled");
    assert_eq!(cancelled.json()["order"]["cancel_type"], "customer");

    // Second cancel hits 409 because status is no longer waiting.
    app.post(format!("/order/status/{first_token}/cancel"))
        .header("accept", "application/json")
        .await
        .assert_status(409);

    // Accepted order cannot be cancelled by customer.
    let mut accepted = Order::factory().create().await?;
    update!(accepted {
        order_status: OrderStatus::Accepted,
        payment_status: PaymentStatus::Paid,
        payment_method: PaymentMethod::Cash,
        paid_at: laravel::now(),
        accepted_at: laravel::now(),
    })
    .await?;

    let conflict = app
        .post(format!("/order/status/{}/cancel", accepted.status_token))
        .header("accept", "application/json")
        .await;
    conflict.assert_status(409);
    assert_eq!(conflict.json()["order"]["order_status"], "accepted");

    Ok(())
}

#[laravel::test]
async fn scheduled_expiry_only_cancels_waiting_orders_older_than_15_minutes(app: Application) -> laravel::Result<()> {
    let old_waiting = Order::factory().create().await?;
    let old_accepted = Order::factory().accepted().create().await?;

    app.travel(16.minutes());
    let fresh_waiting = Order::factory().create().await?;

    let expired_count = orders::expire_waiting_orders().await?;
    assert_eq!(expired_count, 1);

    let reloaded_old = Order::find_or_fail(old_waiting.id).await?;
    let reloaded_accepted = Order::find_or_fail(old_accepted.id).await?;
    let reloaded_fresh = Order::find_or_fail(fresh_waiting.id).await?;

    assert_eq!(reloaded_old.order_status, OrderStatus::Cancelled);
    assert_eq!(reloaded_old.cancel_type, Some(CancelType::Expired));
    assert_eq!(reloaded_accepted.order_status, OrderStatus::Accepted);
    assert_eq!(reloaded_fresh.order_status, OrderStatus::Waiting);

    Ok(())
}
