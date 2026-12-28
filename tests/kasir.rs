use app::models::{
    CancelType, DiningTable, KitchenStatus, Menu, Order, OrderItem, OrderStatus, OrderStatusLog, PaymentMethod,
    PaymentStatus, User, UserRole,
};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::testing::prelude::*;
use laravel::time::ToSpan;

#[laravel::test]
async fn kasir_queue_returns_filtered_orders_and_waiting_counts(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let waiting = Order::factory().create().await?;
    let ready = Order::factory().ready().create().await?;

    let waiting_res = app
        .get("/kasir?status=waiting")
        .acting_as(&cashier)
        .header("accept", "application/json")
        .await;
    waiting_res.assert_ok();
    let body = waiting_res.json();
    assert_eq!(body["counts"]["waiting"], 1);
    assert_eq!(body["counts"]["ready"], 1);
    assert_eq!(body["orders"].as_array().unwrap().len(), 1);
    assert_eq!(body["orders"][0]["id"], waiting.id);

    let ready_res = app
        .get("/kasir?status=ready")
        .acting_as(&cashier)
        .header("accept", "application/json")
        .await;
    ready_res.assert_ok();
    assert_eq!(ready_res.json()["orders"].as_array().unwrap().len(), 1);
    assert_eq!(ready_res.json()["orders"][0]["id"], ready.id);

    Ok(())
}

#[laravel::test]
async fn cashier_accepts_cash_and_qris_orders_atomically_and_validates_payment(
    app: Application,
) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let cash_order = create!(Order::factory() {
        subtotal_amount: 20_000,
        tax_bp: 1000,
        tax_amount: 2_000,
        total_amount: 22_000,
    })
    .await?;

    // Missing payment_method -> 422
    app.post(format!("/kasir/orders/{}/accept", cash_order.id))
        .acting_as(&cashier)
        .json(json!({}))
        .await
        .assert_unprocessable();

    // Cash received less than total -> 422
    app.post(format!("/kasir/orders/{}/accept", cash_order.id))
        .acting_as(&cashier)
        .json(json!({ "payment_method": "cash", "cash_received": 10_000 }))
        .await
        .assert_unprocessable();

    // Valid cash payment
    app.post(format!("/kasir/orders/{}/accept", cash_order.id))
        .acting_as(&cashier)
        .json(json!({ "payment_method": "cash", "cash_received": 50_000 }))
        .await
        .assert_ok();

    let reloaded = Order::find_or_fail(cash_order.id).await?;
    assert_eq!(reloaded.order_status, OrderStatus::Accepted);
    assert_eq!(reloaded.payment_status, PaymentStatus::Paid);
    assert_eq!(reloaded.payment_method, Some(PaymentMethod::Cash));
    assert_eq!(reloaded.cash_received, Some(50_000));
    assert_eq!(reloaded.paid_by, Some(cashier.id));
    assert!(reloaded.paid_at.is_some());
    assert!(reloaded.accepted_at.is_some());

    // QRIS requires qris_confirmed = true
    let qris_order = Order::factory().create().await?;
    app.post(format!("/kasir/orders/{}/accept", qris_order.id))
        .acting_as(&cashier)
        .json(json!({ "payment_method": "qris", "qris_confirmed": false }))
        .await
        .assert_unprocessable();

    app.post(format!("/kasir/orders/{}/accept", qris_order.id))
        .acting_as(&cashier)
        .json(json!({ "payment_method": "qris", "qris_confirmed": true }))
        .await
        .assert_ok();

    let reloaded_qris = Order::find_or_fail(qris_order.id).await?;
    assert_eq!(reloaded_qris.order_status, OrderStatus::Accepted);
    assert_eq!(reloaded_qris.payment_status, PaymentStatus::Paid);
    assert_eq!(reloaded_qris.payment_method, Some(PaymentMethod::Qris));

    Ok(())
}

#[laravel::test]
async fn accepting_a_cancelled_or_expired_waiting_order_returns_409(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let cancelled = Order::factory().cancelled_by_customer().create().await?;

    app.post(format!("/kasir/orders/{}/accept", cancelled.id))
        .acting_as(&cashier)
        .json(json!({ "payment_method": "cash" }))
        .await
        .assert_status(409);

    // Waiting order older than 15 minutes cannot be accepted even before scheduler runs.
    let stale = Order::factory().create().await?;
    app.travel(16.minutes());

    app.post(format!("/kasir/orders/{}/accept", stale.id))
        .acting_as(&cashier)
        .json(json!({ "payment_method": "cash" }))
        .await
        .assert_status(409);

    let reloaded = Order::find_or_fail(stale.id).await?;
    assert_eq!(reloaded.order_status, OrderStatus::Cancelled);
    assert_eq!(reloaded.cancel_type, Some(CancelType::Expired));

    Ok(())
}

#[laravel::test]
async fn accepting_order_with_unavailable_menu_requires_confirmation_and_logs_audit(
    app: Application,
) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let mut menu = create!(Menu::factory() { name: "Croissant", price: 25_000 }).await?;
    let order = create!(Order::factory() {
        subtotal_amount: 25_000,
        tax_bp: 0,
        tax_amount: 0,
        total_amount: 25_000,
    })
    .await?;
    create!(OrderItem {
        order: &order,
        menu: &menu,
        menu_name: menu.name.clone(),
        unit_price: menu.price,
        qty: 1,
        notes: None::<String>,
    })
    .await?;

    // Menu becomes unavailable and price changes before cashier accepts.
    update!(menu {
        is_available: false,
        price: 40_000
    })
    .await?;

    let warning = app
        .post(format!("/kasir/orders/{}/accept", order.id))
        .acting_as(&cashier)
        .json(json!({ "payment_method": "cash" }))
        .await;
    warning.assert_status(409);
    assert_eq!(warning.json()["code"], "unavailable_menus");
    assert_eq!(warning.json()["unavailable_menus"][0]["name"], "Croissant");

    // Still waiting until explicitly confirmed.
    assert_eq!(Order::find_or_fail(order.id).await?.order_status, OrderStatus::Waiting);

    app.post(format!("/kasir/orders/{}/accept", order.id))
        .acting_as(&cashier)
        .json(json!({
            "payment_method": "cash",
            "confirm_unavailable": true
        }))
        .await
        .assert_ok();

    let accepted = Order::find_or_fail(order.id).await?;
    assert_eq!(accepted.order_status, OrderStatus::Accepted);
    assert_eq!(accepted.total_amount, 25_000);

    let logs = OrderStatusLog::query()
        .filter(OrderStatusLog::order_id.eq(order.id) & OrderStatusLog::event.eq("accepted_with_unavailable_items"))
        .get()
        .await?;
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].actor_user_id, Some(cashier.id));
    assert_eq!(logs[0].meta, Some(json!({ "menu_ids": [menu.id] })));

    Ok(())
}

#[laravel::test]
async fn cashier_can_reject_waiting_order_with_reason_and_customer_sees_it(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let order = Order::factory().create().await?;

    // Empty reason -> 422
    app.post(format!("/kasir/orders/{}/reject", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "   " }))
        .await
        .assert_unprocessable();

    app.post(format!("/kasir/orders/{}/reject", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "Bahan kopi habis" }))
        .await
        .assert_ok();

    let reloaded = Order::find_or_fail(order.id).await?;
    assert_eq!(reloaded.order_status, OrderStatus::Cancelled);
    assert_eq!(reloaded.cancel_type, Some(CancelType::Rejected));
    assert_eq!(reloaded.cancel_reason.as_deref(), Some("Bahan kopi habis"));
    assert_eq!(reloaded.cancelled_by, Some(cashier.id));

    let customer_status = app
        .get(format!("/order/status/{}", order.status_token))
        .header("accept", "application/json")
        .await;
    customer_status.assert_ok();
    assert_eq!(customer_status.json()["cancel_type"], "rejected");
    assert_eq!(customer_status.json()["cancel_reason"], "Bahan kopi habis");

    // Rejecting again returns 409.
    app.post(format!("/kasir/orders/{}/reject", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "Sudah ditolak" }))
        .await
        .assert_status(409);

    Ok(())
}

#[laravel::test]
async fn cashier_can_toggle_menu_availability_and_block_new_checkouts(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let table = DiningTable::factory().create().await?;
    let menu = create!(Menu::factory() { name: "Matcha", price: 24_000, is_available: true }).await?;

    // Existing order snapshot before toggle.
    let existing = app
        .post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await;
    existing.assert_created();

    app.patch(format!("/kasir/menus/{}/availability", menu.id))
        .acting_as(&cashier)
        .json(json!({ "is_available": false }))
        .await
        .assert_ok();

    assert!(!Menu::find_or_fail(menu.id).await?.is_available);

    // New checkout for the unavailable menu is rejected with 422.
    app.post(format!("/order/{}/checkout", table.qr_token))
        .json(json!({ "items": [{ "menu_id": menu.id, "qty": 1 }] }))
        .await
        .assert_unprocessable();

    // Existing order snapshot remains untouched.
    let status = app
        .get(format!(
            "/order/status/{}",
            existing.json()["status_token"].as_str().unwrap()
        ))
        .header("accept", "application/json")
        .await;
    status.assert_ok();
    assert_eq!(status.json()["items"][0]["menu_name"], "Matcha");
    assert_eq!(status.json()["items"][0]["unit_price"], 24_000);

    Ok(())
}

#[laravel::test]
async fn cashier_and_admin_can_serve_ready_orders_only_and_kitchen_gets_403(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let admin = User::factory().role(UserRole::Admin).create().await?;

    let ready = Order::factory().ready().create().await?;
    let cooking = Order::factory().cooking().create().await?;
    let pending = Order::factory().accepted().create().await?;

    // Kitchen is forbidden from /kasir/orders/{id}/serve (must use /dapur/.../advance).
    app.post(format!("/kasir/orders/{}/serve", ready.id))
        .acting_as(&kitchen)
        .header("accept", "application/json")
        .await
        .assert_forbidden();

    // Cashier cannot serve pending or cooking orders -> 409.
    app.post(format!("/kasir/orders/{}/serve", pending.id))
        .acting_as(&cashier)
        .header("accept", "application/json")
        .await
        .assert_status(409);
    app.post(format!("/kasir/orders/{}/serve", cooking.id))
        .acting_as(&cashier)
        .header("accept", "application/json")
        .await
        .assert_status(409);

    // Cashier serves ready order -> ok.
    app.post(format!("/kasir/orders/{}/serve", ready.id))
        .acting_as(&cashier)
        .header("accept", "application/json")
        .await
        .assert_ok();

    let reloaded = Order::find_or_fail(ready.id).await?;
    assert_eq!(reloaded.kitchen_status, KitchenStatus::Served);
    assert!(reloaded.served_at.is_some());

    // Second serve attempt gets 409.
    app.post(format!("/kasir/orders/{}/serve", ready.id))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await
        .assert_status(409);

    // Admin can also serve a ready order.
    let ready_for_admin = Order::factory().ready().create().await?;
    app.post(format!("/kasir/orders/{}/serve", ready_for_admin.id))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await
        .assert_ok();

    Ok(())
}
