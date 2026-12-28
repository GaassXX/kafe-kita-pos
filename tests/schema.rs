use app::models::{
    ActorType, CancelType, DiningTable, KitchenStatus, Menu, Order, OrderItem, OrderStatus, OrderStatusLog,
    PaymentMethod, PaymentStatus, StatusField, User, UserRole,
};
use app::seeders;
use laravel::db;
use laravel::model::create;
use laravel::testing::prelude::*;
use laravel::time::civil::date;

#[laravel::test]
async fn a_new_order_starts_waiting_unpaid_and_pending(_app: Application) -> laravel::Result<()> {
    let order = Order::factory().create().await?;

    assert_eq!(order.order_status, OrderStatus::Waiting);
    assert_eq!(order.payment_status, PaymentStatus::Unpaid);
    assert_eq!(order.kitchen_status, KitchenStatus::Pending);
    assert_eq!(order.service_bp, 0);

    Ok(())
}

#[laravel::test]
async fn accepted_orders_must_be_paid(_app: Application) -> laravel::Result<()> {
    let unpaid = create!(Order::factory() { order_status: OrderStatus::Accepted }).await;

    assert!(unpaid.is_err());
    assert!(Order::factory().accepted().create().await.is_ok());

    Ok(())
}

#[laravel::test]
async fn the_total_must_equal_subtotal_tax_and_service(_app: Application) {
    let order = create!(Order::factory() { total_amount: 1 }).await;

    assert!(order.is_err());
}

#[laravel::test]
async fn the_kitchen_cannot_progress_before_the_order_is_accepted(_app: Application) -> laravel::Result<()> {
    let early = create!(Order::factory() { kitchen_status: KitchenStatus::Cooking }).await;

    assert!(early.is_err());
    assert!(Order::factory().cooking().create().await.is_ok());

    Ok(())
}

#[laravel::test]
async fn staff_cancellations_require_a_reason(_app: Application) -> laravel::Result<()> {
    let without_reason = create!(Order::factory() {
        order_status: OrderStatus::Cancelled,
        cancel_type: CancelType::Rejected,
    })
    .await;
    let with_reason = create!(Order::factory() {
        order_status: OrderStatus::Cancelled,
        cancel_type: CancelType::Rejected,
        cancel_reason: "Menu habis",
    })
    .await;

    assert!(without_reason.is_err());
    assert!(with_reason.is_ok());
    assert!(Order::factory().cancelled_by_customer().create().await.is_ok());

    Ok(())
}

#[laravel::test]
async fn refund_columns_are_all_or_nothing(_app: Application) -> laravel::Result<()> {
    let staff = User::factory().create().await?;

    let partial = create!(Order::factory() { refund_amount: 1_000 }).await;
    let unpaid_refund = create!(Order::factory() {
        order_status: OrderStatus::Cancelled,
        cancel_type: CancelType::Cashier,
        cancel_reason: "Batal",
        refund_amount: 1_000,
        refund_method: PaymentMethod::Cash,
        refunded_at: laravel::now(),
        refunded_by: staff.id,
    })
    .await;
    let valid_void = create!(Order::factory() {
        order_status: OrderStatus::Cancelled,
        payment_status: PaymentStatus::Paid,
        payment_method: PaymentMethod::Qris,
        paid_at: laravel::now(),
        paid_by: staff.id,
        accepted_at: laravel::now(),
        kitchen_status: KitchenStatus::Cooking,
        cancelled_at: laravel::now(),
        cancel_type: CancelType::Cashier,
        cancel_reason: "Bahan habis",
        cancelled_by: staff.id,
        refund_amount: 1_000,
        refund_method: PaymentMethod::Cash,
        refunded_at: laravel::now(),
        refunded_by: staff.id,
    })
    .await;

    assert!(partial.is_err());
    assert!(unpaid_refund.is_err());
    assert!(valid_void.is_ok());

    Ok(())
}

#[laravel::test]
async fn invalid_status_values_are_rejected_by_check_constraints(_app: Application) -> laravel::Result<()> {
    let order = Order::factory().create().await?;

    let invalid_status = db::query!("UPDATE orders SET order_status = 'unknown' WHERE id = {order.id}")
        .update()
        .await;

    assert!(invalid_status.is_err());

    Ok(())
}

#[laravel::test]
async fn order_status_logs_store_audit_entries_with_json_meta(_app: Application) -> laravel::Result<()> {
    let order = Order::factory().create().await?;
    let staff = User::factory().create().await?;

    let log = create!(OrderStatusLog {
        order: &order,
        field: StatusField::OrderStatus,
        from_value: Some("waiting"),
        to_value: "accepted",
        actor_user_id: Some(staff.id),
        actor_type: ActorType::Staff,
        reason: None::<String>,
        event: Some("accepted_with_unavailable_items"),
        meta: Some(json!({ "menu_ids": [3, 7] })),
    })
    .await?;

    assert_eq!(log.order_id, order.id);
    assert_eq!(log.event.as_deref(), Some("accepted_with_unavailable_items"));

    Ok(())
}

#[laravel::test]
async fn order_codes_reset_per_business_date(_app: Application) -> laravel::Result<()> {
    let first = create!(Order::factory() {
        business_date: date(2026, 1, 10),
        daily_seq: 12,
        order_code: "A-012",
    })
    .await?;
    let next_day = create!(Order::factory() {
        business_date: date(2026, 1, 11),
        daily_seq: 12,
        order_code: "A-012",
    })
    .await;
    let same_day = create!(Order::factory() {
        business_date: first.business_date,
        daily_seq: 12,
        order_code: "A-012",
    })
    .await;

    assert!(next_day.is_ok());
    assert!(same_day.is_err());

    Ok(())
}

#[laravel::test]
async fn idempotency_keys_are_unique_per_table_and_optional(_app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;
    let other_table = DiningTable::factory().create().await?;

    let first = create!(Order::factory() { table: &table, idempotency_key: "key-1" }).await;
    let repeat = create!(Order::factory() { table: &table, idempotency_key: "key-1" }).await;
    let elsewhere = create!(Order::factory() { table: &other_table, idempotency_key: "key-1" }).await;

    assert!(first.is_ok());
    assert!(repeat.is_err());
    assert!(elsewhere.is_ok());
    assert!(Order::factory().count(2).create().await.is_ok());

    Ok(())
}

#[laravel::test]
async fn order_items_reject_non_positive_quantities(_app: Application) {
    assert!(create!(OrderItem::factory() { qty: 0 }).await.is_err());
    assert!(create!(OrderItem::factory() { qty: -1 }).await.is_err());
}

#[laravel::test]
async fn menus_reject_negative_prices(_app: Application) {
    assert!(create!(Menu::factory() { price: -1 }).await.is_err());
}

#[laravel::test]
async fn a_menu_that_was_ordered_cannot_be_deleted(_app: Application) -> laravel::Result<()> {
    let item = OrderItem::factory().create().await?;
    let menu = Menu::find_or_fail(item.menu_id).await?;

    assert!(menu.delete().await.is_err());

    Ok(())
}

#[laravel::test]
async fn deleting_an_order_removes_its_items(app: Application) -> laravel::Result<()> {
    let item = OrderItem::factory().create().await?;
    let order = Order::find_or_fail(item.order_id).await?;

    order.delete().await?;

    app.assert_database_empty("order_items").await;

    Ok(())
}

#[laravel::test]
async fn table_numbers_and_qr_tokens_are_unique(_app: Application) -> laravel::Result<()> {
    let table = DiningTable::factory().create().await?;

    let same_number = create!(DiningTable {
        table_number: table.table_number.clone(),
        qr_token: "another-token"
    })
    .await;
    let same_token = create!(DiningTable {
        table_number: "X99",
        qr_token: table.qr_token.clone()
    })
    .await;

    assert!(same_number.is_err());
    assert!(same_token.is_err());

    Ok(())
}

#[laravel::test]
async fn staff_default_to_the_cashier_role(_app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;

    assert_eq!(user.role, UserRole::Cashier);
    assert!(user.is_active);

    Ok(())
}

#[laravel::test]
async fn the_seeder_creates_staff_tables_menus_and_settings(app: Application) {
    app.seed(seeders::database).await;

    app.assert_database_count("users", 3).await;
    app.assert_database_count("tables", 6).await;
    app.assert_database_count("menus", 12).await;
    app.assert_database_has("settings", json!({ "id": 1, "tax_bp": 1000, "service_bp": 0 }))
        .await;
    app.assert_database_has("menus", json!({ "name": "Sop Buntut", "is_available": false }))
        .await;
}
