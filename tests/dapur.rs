use app::models::{
    CancelType, KitchenStatus, Order, OrderItem, OrderStatus, OrderStatusLog, PaymentMethod, PaymentStatus, User,
    UserRole,
};
use laravel::model::create;
use laravel::prelude::*;
use laravel::testing::prelude::*;
use laravel::time::ToSpan;

#[laravel::test]
async fn kds_only_lists_accepted_active_kitchen_orders_in_fifo_order(app: Application) -> laravel::Result<()> {
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;

    // Waiting, cancelled, and served orders must never appear in active KDS cards.
    let _waiting = Order::factory().create().await?;
    let _rejected = create!(Order::factory() {
        order_status: OrderStatus::Cancelled,
        cancel_type: CancelType::Rejected,
        cancel_reason: "Habis",
        cancelled_at: laravel::now(),
    })
    .await?;
    let _served = create!(Order::factory().accepted() {
        kitchen_status: KitchenStatus::Served,
        served_at: laravel::now(),
    })
    .await?;

    let older = create!(Order::factory().accepted() {
        order_code: "A-001",
        daily_seq: 1,
        accepted_at: laravel::now(),
    })
    .await?;
    create!(OrderItem::factory() {
        order: &older,
        menu_name: "Nasi Goreng",
        qty: 2,
        notes: "tidak pedas",
    })
    .await?;

    app.travel(2.minutes());

    let newer = create!(Order::factory().cooking() {
        order_code: "A-002",
        daily_seq: 2,
        accepted_at: laravel::now(),
    })
    .await?;

    let response = app
        .get("/dapur")
        .acting_as(&kitchen)
        .header("accept", "application/json")
        .await;
    response.assert_ok();

    let body = response.json();
    let list = body["orders"].as_array().unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["id"], older.id);
    assert_eq!(list[1]["id"], newer.id);
    assert_eq!(list[0]["items"][0]["menu_name"], "Nasi Goreng");
    assert_eq!(list[0]["items"][0]["notes"], "tidak pedas");
    assert!(list[0]["age_seconds"].as_i64().unwrap() >= 120);

    // Rejected before accepted does not appear in recently_cancelled.
    assert!(body["recently_cancelled"].as_array().unwrap().is_empty());

    Ok(())
}

#[laravel::test]
async fn kds_reports_recently_voided_orders_for_cancellation_banner(app: Application) -> laravel::Result<()> {
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let cashier = User::factory().role(UserRole::Cashier).create().await?;

    let voided = create!(Order::factory() {
        order_code: "A-012",
        daily_seq: 12,
        order_status: OrderStatus::Cancelled,
        payment_status: PaymentStatus::Paid,
        payment_method: PaymentMethod::Cash,
        paid_at: laravel::now(),
        paid_by: cashier.id,
        accepted_at: laravel::now(),
        kitchen_status: KitchenStatus::Cooking,
        cancelled_at: laravel::now(),
        cancel_type: CancelType::Cashier,
        cancel_reason: "Bahan habis",
        cancelled_by: cashier.id,
        refund_amount: 10_000,
        refund_method: PaymentMethod::Cash,
        refunded_at: laravel::now(),
        refunded_by: cashier.id,
    })
    .await?;

    let response = app
        .get("/dapur")
        .acting_as(&kitchen)
        .header("accept", "application/json")
        .await;
    response.assert_ok();
    let body = response.json();
    assert!(body["orders"].as_array().unwrap().is_empty());
    assert_eq!(body["recently_cancelled"].as_array().unwrap().len(), 1);
    assert_eq!(body["recently_cancelled"][0]["id"], voided.id);
    assert_eq!(body["recently_cancelled"][0]["order_code"], "A-012");
    assert_eq!(body["recently_cancelled"][0]["cancel_reason"], "Bahan habis");

    Ok(())
}

#[laravel::test]
async fn kitchen_advances_order_step_by_step_and_rejects_stale_concurrent_taps(
    app: Application,
) -> laravel::Result<()> {
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let order = Order::factory().accepted().create().await?;

    // pending -> cooking
    app.post(format!("/dapur/orders/{}/advance", order.id))
        .acting_as(&kitchen)
        .json(json!({ "from_status": "pending" }))
        .await
        .assert_ok();
    assert_eq!(
        Order::find_or_fail(order.id).await?.kitchen_status,
        KitchenStatus::Cooking
    );

    // Concurrent second tap still sending from_status = "pending" gets 409 (does not jump to ready).
    app.post(format!("/dapur/orders/{}/advance", order.id))
        .acting_as(&kitchen)
        .json(json!({ "from_status": "pending" }))
        .await
        .assert_status(409);
    assert_eq!(
        Order::find_or_fail(order.id).await?.kitchen_status,
        KitchenStatus::Cooking
    );

    // cooking -> ready
    app.post(format!("/dapur/orders/{}/advance", order.id))
        .acting_as(&kitchen)
        .json(json!({ "from_status": "cooking" }))
        .await
        .assert_ok();
    assert_eq!(
        Order::find_or_fail(order.id).await?.kitchen_status,
        KitchenStatus::Ready
    );

    // ready -> served
    app.post(format!("/dapur/orders/{}/advance", order.id))
        .acting_as(&kitchen)
        .json(json!({ "from_status": "ready" }))
        .await
        .assert_ok();

    let finished = Order::find_or_fail(order.id).await?;
    assert_eq!(finished.kitchen_status, KitchenStatus::Served);
    assert!(finished.served_at.is_some());

    // Already served -> 409, and card disappears from KDS.
    app.post(format!("/dapur/orders/{}/advance", order.id))
        .acting_as(&kitchen)
        .json(json!({}))
        .await
        .assert_status(409);

    let kds_after = app
        .get("/dapur")
        .acting_as(&kitchen)
        .header("accept", "application/json")
        .await;
    assert!(kds_after.json()["orders"].as_array().unwrap().is_empty());

    let logs = OrderStatusLog::query()
        .filter(OrderStatusLog::order_id.eq(order.id))
        .order_by(OrderStatusLog::id.asc())
        .get()
        .await?;
    assert_eq!(logs.len(), 3);
    assert_eq!(logs[0].to_value, "cooking");
    assert_eq!(logs[1].to_value, "ready");
    assert_eq!(logs[2].to_value, "served");

    Ok(())
}

#[laravel::test]
async fn advance_rejects_waiting_cancelled_and_unauthorized_roles(app: Application) -> laravel::Result<()> {
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let admin = User::factory().role(UserRole::Admin).create().await?;

    let waiting = Order::factory().create().await?;
    let accepted = Order::factory().accepted().create().await?;

    // Waiting order cannot be advanced -> 409.
    app.post(format!("/dapur/orders/{}/advance", waiting.id))
        .acting_as(&kitchen)
        .json(json!({}))
        .await
        .assert_status(409);

    // Cashier cannot advance kitchen status -> 403.
    app.post(format!("/dapur/orders/{}/advance", accepted.id))
        .acting_as(&cashier)
        .json(json!({ "from_status": "pending" }))
        .await
        .assert_forbidden();

    // Guest cannot advance -> 401 for JSON.
    app.post(format!("/dapur/orders/{}/advance", accepted.id))
        .json(json!({ "from_status": "pending" }))
        .await
        .assert_unauthorized();

    // Admin is allowed.
    app.post(format!("/dapur/orders/{}/advance", accepted.id))
        .acting_as(&admin)
        .json(json!({ "from_status": "pending" }))
        .await
        .assert_ok();

    Ok(())
}
