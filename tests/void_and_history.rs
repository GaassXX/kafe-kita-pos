use app::models::{
    CancelType, KitchenStatus, Menu, Order, OrderItem, OrderStatus, OrderStatusLog, PaymentMethod, PaymentStatus, User,
    UserRole,
};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::testing::prelude::*;
use laravel::time::ToSpan;

#[laravel::test]
async fn cashier_can_void_active_paid_order_and_kds_receives_cancellation_notice(
    app: Application,
) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let order = create!(Order::factory().cooking() {
        subtotal_amount: 30_000,
        tax_bp: 0,
        tax_amount: 0,
        total_amount: 30_000,
    })
    .await?;

    // Validation failures -> 422
    app.post(format!("/kasir/orders/{}/void", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "", "refund_method": "cash" }))
        .await
        .assert_unprocessable();

    app.post(format!("/kasir/orders/{}/void", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "Bahan habis" }))
        .await
        .assert_unprocessable();

    app.post(format!("/kasir/orders/{}/void", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "Bahan habis", "refund_method": "cash", "refund_amount": 35_000 }))
        .await
        .assert_unprocessable();

    // Valid void (default refund_amount = total_amount)
    app.post(format!("/kasir/orders/{}/void", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "Bahan habis", "refund_method": "qris" }))
        .await
        .assert_ok();

    let voided = Order::find_or_fail(order.id).await?;
    assert_eq!(voided.order_status, OrderStatus::Cancelled);
    assert_eq!(voided.payment_status, PaymentStatus::Paid);
    assert_eq!(voided.cancel_type, Some(CancelType::Cashier));
    assert_eq!(voided.cancel_reason.as_deref(), Some("Bahan habis"));
    assert_eq!(voided.refund_amount, Some(30_000));
    assert_eq!(voided.refund_method, Some(PaymentMethod::Qris));
    assert_eq!(voided.refunded_by, Some(cashier.id));
    assert!(voided.refunded_at.is_some());

    // Audit log written
    let logs = OrderStatusLog::query()
        .filter(OrderStatusLog::order_id.eq(order.id) & OrderStatusLog::event.eq("voided"))
        .get()
        .await?;
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].actor_user_id, Some(cashier.id));
    assert_eq!(logs[0].reason.as_deref(), Some("Bahan habis"));

    // Order disappears from KDS active cards and shows up in recently_cancelled banner
    let kds = app
        .get("/dapur")
        .acting_as(&kitchen)
        .header("accept", "application/json")
        .await;
    kds.assert_ok();
    assert!(kds.json()["orders"].as_array().unwrap().is_empty());
    assert_eq!(kds.json()["recently_cancelled"][0]["id"], order.id);

    // Second void on already cancelled order -> 409
    app.post(format!("/kasir/orders/{}/void", order.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "Dobel", "refund_method": "cash" }))
        .await
        .assert_status(409);

    Ok(())
}

#[laravel::test]
async fn only_admin_can_void_a_served_order_and_partial_refund_is_recorded(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let admin = User::factory().role(UserRole::Admin).create().await?;

    let served = create!(Order::factory().accepted() {
        kitchen_status: KitchenStatus::Served,
        served_at: laravel::now(),
        subtotal_amount: 50_000,
        tax_bp: 0,
        tax_amount: 0,
        total_amount: 50_000,
    })
    .await?;

    // Kitchen forbidden
    app.post(format!("/kasir/orders/{}/void", served.id))
        .acting_as(&kitchen)
        .json(json!({ "reason": "Salah", "refund_method": "cash" }))
        .await
        .assert_forbidden();

    // Cashier forbidden on served order
    app.post(format!("/kasir/orders/{}/void", served.id))
        .acting_as(&cashier)
        .json(json!({ "reason": "Komplain", "refund_method": "cash" }))
        .await
        .assert_forbidden();

    // Waiting order cannot be voided -> 409
    let waiting = Order::factory().create().await?;
    app.post(format!("/kasir/orders/{}/void", waiting.id))
        .acting_as(&admin)
        .json(json!({ "reason": "Belum bayar", "refund_method": "cash" }))
        .await
        .assert_status(409);

    // Admin voids served order with partial refund
    app.post(format!("/kasir/orders/{}/void", served.id))
        .acting_as(&admin)
        .json(json!({
            "reason": "Komplain satu item",
            "refund_method": "cash",
            "refund_amount": 20_000
        }))
        .await
        .assert_ok();

    let reloaded = Order::find_or_fail(served.id).await?;
    assert_eq!(reloaded.order_status, OrderStatus::Cancelled);
    assert_eq!(reloaded.payment_status, PaymentStatus::Paid);
    assert_eq!(reloaded.refund_amount, Some(20_000));
    assert_eq!(reloaded.refund_method, Some(PaymentMethod::Cash));

    Ok(())
}

#[laravel::test]
async fn cross_day_void_keeps_yesterdays_sales_and_deducts_refund_on_todays_date(
    app: Application,
) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let admin = User::factory().role(UserRole::Admin).create().await?;

    let mut menu = create!(Menu::factory() { name: "Latte", price: 25_000 }).await?;
    let day_one = laravel::now().in_tz("Asia/Jakarta")?.date();

    let yesterday_order = create!(Order::factory().accepted() {
        business_date: day_one,
        kitchen_status: KitchenStatus::Served,
        served_at: laravel::now(),
        subtotal_amount: 50_000,
        tax_bp: 0,
        tax_amount: 0,
        total_amount: 50_000,
    })
    .await?;
    create!(OrderItem {
        order: &yesterday_order,
        menu: &menu,
        menu_name: menu.name.clone(),
        unit_price: menu.price,
        qty: 2,
        notes: None::<String>,
    })
    .await?;

    // Mutate master menu afterwards to ensure history shows snapshot values.
    update!(menu {
        name: "Latte Premium",
        price: 99_000
    })
    .await?;

    // Move to next day (day_two) and create today's sale + void yesterday's order today.
    app.travel(1.day());
    let day_two = laravel::now().in_tz("Asia/Jakarta")?.date();
    assert_ne!(day_one, day_two);

    let _today_order = create!(Order::factory().accepted() {
        business_date: day_two,
        subtotal_amount: 80_000,
        tax_bp: 0,
        tax_amount: 0,
        total_amount: 80_000,
    })
    .await?;

    app.post(format!("/kasir/orders/{}/void", yesterday_order.id))
        .acting_as(&admin)
        .json(json!({
            "reason": "Refund keesokan hari",
            "refund_method": "cash",
            "refund_amount": 50_000
        }))
        .await
        .assert_ok();

    // Kitchen cannot access /kasir/riwayat -> 403
    app.get("/kasir/riwayat")
        .acting_as(&kitchen)
        .header("accept", "application/json")
        .await
        .assert_forbidden();

    // Day 1 report (accessible by Cashier read-only): full 50_000 sales, 0 refund!
    let day1_res = app
        .get(format!("/kasir/riwayat?from={day_one}&to={day_one}"))
        .acting_as(&cashier)
        .header("accept", "application/json")
        .await;
    day1_res.assert_ok();
    let day1 = day1_res.json();
    assert_eq!(day1["totals"]["sales_total"], 50_000);
    assert_eq!(day1["totals"]["refund_total"], 0);
    assert_eq!(day1["totals"]["net_total"], 50_000);
    assert_eq!(day1["sales"][0]["items"][0]["menu_name"], "Latte");
    assert_eq!(day1["sales"][0]["items"][0]["unit_price"], 25_000);

    // Day 2 report: 80_000 sales - 50_000 refund = 30_000 net!
    let day2_res = app
        .get(format!("/kasir/riwayat?from={day_two}&to={day_two}"))
        .acting_as(&cashier)
        .header("accept", "application/json")
        .await;
    day2_res.assert_ok();
    let day2 = day2_res.json();
    assert_eq!(day2["totals"]["sales_total"], 80_000);
    assert_eq!(day2["totals"]["refund_total"], 50_000);
    assert_eq!(day2["totals"]["net_total"], 30_000);
    assert_eq!(day2["refunds"].as_array().unwrap().len(), 1);
    assert_eq!(day2["refunds"][0]["business_date"], day_one.to_string());
    assert_eq!(day2["refunds"][0]["refund_date"], day_two.to_string());

    // Combined range day_one..day_two: 130_000 sales - 50_000 refund = 80_000 net
    let range_res = app
        .get(format!("/kasir/riwayat?from={day_one}&to={day_two}"))
        .acting_as(&admin)
        .header("accept", "application/json")
        .await;
    range_res.assert_ok();
    let range = range_res.json();
    assert_eq!(range["totals"]["sales_total"], 130_000);
    assert_eq!(range["totals"]["refund_total"], 50_000);
    assert_eq!(range["totals"]["net_total"], 80_000);
    assert_eq!(range["daily_summaries"].as_array().unwrap().len(), 2);

    Ok(())
}
