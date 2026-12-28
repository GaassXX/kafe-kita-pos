use std::collections::{BTreeMap, HashSet};

use laravel::db;
use laravel::model::update;
use laravel::time::{Dates, Timestamp, ToSpan, civil::Date};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::actions::orders::{self, WAITING_EXPIRY_MINUTES};
use crate::models::{
    CancelType, KitchenStatus, Menu, Order, OrderItem, OrderStatus, OrderStatusLog, PaymentMethod, PaymentStatus,
    StatusField, User, UserRole,
};

const BUSINESS_TIMEZONE: &str = "Asia/Jakarta";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KasirFilter {
    #[default]
    Waiting,
    Active,
    InKitchen,
    Ready,
    Served,
    Cancelled,
}

impl KasirFilter {
    pub fn from_query(raw: Option<&str>) -> Self {
        match raw.unwrap_or("waiting") {
            "active" => Self::Active,
            "in_kitchen" => Self::InKitchen,
            "ready" => Self::Ready,
            "served" => Self::Served,
            "cancelled" => Self::Cancelled,
            _ => Self::Waiting,
        }
    }
}

#[derive(Serialize)]
pub struct KasirCounts {
    pub waiting: i64,
    pub active: i64,
    pub in_kitchen: i64,
    pub ready: i64,
    pub served: i64,
    pub cancelled: i64,
}

#[derive(Serialize)]
pub struct KasirOrderItem {
    pub menu_id: u64,
    pub menu_name: String,
    pub unit_price: i32,
    pub qty: i32,
    pub notes: Option<String>,
    pub line_total: i32,
    pub is_currently_available: bool,
}

#[derive(Serialize)]
pub struct KasirOrderLog {
    pub field: StatusField,
    pub from_value: Option<String>,
    pub to_value: String,
    pub actor_type: String,
    pub reason: Option<String>,
    pub event: Option<String>,
    pub created_at: Timestamp,
}

#[derive(Serialize)]
pub struct KasirOrder {
    pub id: u64,
    pub order_code: String,
    pub table_number: String,
    pub order_status: OrderStatus,
    pub payment_status: PaymentStatus,
    pub kitchen_status: KitchenStatus,
    pub payment_method: Option<PaymentMethod>,
    pub cash_received: Option<i32>,
    pub cancel_type: Option<CancelType>,
    pub cancel_reason: Option<String>,
    pub refund_amount: Option<i32>,
    pub refund_method: Option<PaymentMethod>,
    pub refunded_at: Option<Timestamp>,
    pub subtotal_amount: i32,
    pub tax_bp: i32,
    pub tax_amount: i32,
    pub service_bp: i32,
    pub service_amount: i32,
    pub total_amount: i32,
    pub created_at: Timestamp,
    pub accepted_at: Option<Timestamp>,
    pub served_at: Option<Timestamp>,
    pub age_seconds: i64,
    pub remaining_seconds: i64,
    pub item_count: i32,
    pub items: Vec<KasirOrderItem>,
    pub logs: Vec<KasirOrderLog>,
}

#[derive(Serialize)]
pub struct KasirMenu {
    pub id: u64,
    pub name: String,
    pub category: String,
    pub price: i32,
    pub is_available: bool,
}

#[derive(Serialize)]
pub struct KasirQueueSnapshot {
    pub filter: KasirFilter,
    pub counts: KasirCounts,
    pub orders: Vec<KasirOrder>,
    pub menus: Vec<KasirMenu>,
}

#[derive(Serialize)]
pub struct UnavailableMenu {
    pub id: u64,
    pub name: String,
}

pub struct AcceptOrderInput {
    pub payment_method: PaymentMethod,
    pub cash_received: Option<i32>,
    pub qris_confirmed: bool,
    pub confirm_unavailable: bool,
}

pub enum AcceptOrderError {
    NotFound,
    InvalidInput { field: &'static str, message: String },
    UnavailableMenus(Vec<UnavailableMenu>),
    Conflict(String),
}

pub enum TransitionError {
    NotFound,
    Conflict(String),
}

pub struct VoidOrderInput {
    pub reason: String,
    pub refund_method: PaymentMethod,
    pub refund_amount: Option<i32>,
}

pub enum VoidOrderError {
    NotFound,
    Forbidden,
    InvalidInput { field: &'static str, message: String },
    Conflict(String),
}

#[derive(Serialize)]
pub struct HistoryTotals {
    pub sales_count: i64,
    pub sales_total: i64,
    pub refund_count: i64,
    pub refund_total: i64,
    pub net_total: i64,
}

#[derive(Serialize)]
pub struct DailySummary {
    pub date: Date,
    pub sales_count: i64,
    pub sales_total: i64,
    pub refund_count: i64,
    pub refund_total: i64,
    pub net_total: i64,
}

#[derive(Serialize)]
pub struct HistoryItem {
    pub menu_name: String,
    pub unit_price: i32,
    pub qty: i32,
    pub notes: Option<String>,
    pub line_total: i32,
}

#[derive(Serialize)]
pub struct HistorySale {
    pub id: u64,
    pub order_code: String,
    pub table_number: String,
    pub business_date: Date,
    pub order_status: OrderStatus,
    pub kitchen_status: KitchenStatus,
    pub payment_method: Option<PaymentMethod>,
    pub subtotal_amount: i32,
    pub tax_bp: i32,
    pub tax_amount: i32,
    pub service_bp: i32,
    pub service_amount: i32,
    pub total_amount: i32,
    pub paid_at: Option<Timestamp>,
    pub is_voided: bool,
    pub items: Vec<HistoryItem>,
}

#[derive(Serialize)]
pub struct HistoryRefund {
    pub id: u64,
    pub order_code: String,
    pub table_number: String,
    pub business_date: Date,
    pub refund_date: Date,
    pub total_amount: i32,
    pub refund_amount: i32,
    pub refund_method: String,
    pub cancel_reason: Option<String>,
    pub refunded_at: Timestamp,
    pub refunded_by_name: Option<String>,
}

#[derive(Serialize)]
pub struct HistoryReport {
    pub from: Date,
    pub to: Date,
    pub totals: HistoryTotals,
    pub daily_summaries: Vec<DailySummary>,
    pub sales: Vec<HistorySale>,
    pub refunds: Vec<HistoryRefund>,
}

#[derive(db::FromRow)]
struct RefundHistoryRow {
    id: i64,
    order_code: String,
    table_number: String,
    business_date: Date,
    refund_date: Date,
    total_amount: i32,
    refund_amount: i32,
    refund_method: String,
    cancel_reason: Option<String>,
    refunded_at: Timestamp,
    refunded_by_name: Option<String>,
}

#[derive(db::FromRow)]
struct CountsRow {
    waiting: i64,
    active: i64,
    in_kitchen: i64,
    ready: i64,
    served: i64,
    cancelled: i64,
}

#[derive(db::FromRow)]
struct UnavailableMenuRow {
    id: i64,
    name: String,
}

pub async fn list_queue(filter: KasirFilter) -> laravel::Result<KasirQueueSnapshot> {
    orders::expire_waiting_orders().await?;

    let today = laravel::now().in_tz(BUSINESS_TIMEZONE)?.date();

    let counts_row: CountsRow = db::query!(
        "SELECT
            COUNT(*) FILTER (WHERE order_status = 'waiting') AS waiting,
            COUNT(*) FILTER (
                WHERE order_status = 'waiting'
                   OR (order_status = 'accepted' AND kitchen_status IN ('pending', 'cooking', 'ready'))
            ) AS active,
            COUNT(*) FILTER (
                WHERE order_status = 'accepted' AND kitchen_status IN ('pending', 'cooking')
            ) AS in_kitchen,
            COUNT(*) FILTER (
                WHERE order_status = 'accepted' AND kitchen_status = 'ready'
            ) AS ready,
            COUNT(*) FILTER (
                WHERE order_status = 'accepted' AND kitchen_status = 'served' AND business_date = {today}
            ) AS served,
            COUNT(*) FILTER (
                WHERE order_status = 'cancelled' AND business_date = {today}
            ) AS cancelled
        FROM orders"
    )
    .select_one_as::<CountsRow>()
    .await?
    .unwrap_or(CountsRow {
        waiting: 0,
        active: 0,
        in_kitchen: 0,
        ready: 0,
        served: 0,
        cancelled: 0,
    });

    let query = Order::query().with((Order::table, Order::items, Order::status_logs));
    let filtered_orders = match filter {
        KasirFilter::Waiting => {
            query
                .filter(Order::order_status.eq(OrderStatus::Waiting))
                .order_by(Order::created_at.asc())
                .order_by(Order::id.asc())
                .get()
                .await?
        }
        KasirFilter::Active => {
            query
                .filter(
                    Order::order_status.eq(OrderStatus::Waiting)
                        | (Order::order_status.eq(OrderStatus::Accepted)
                            & Order::kitchen_status.is_in([
                                KitchenStatus::Pending,
                                KitchenStatus::Cooking,
                                KitchenStatus::Ready,
                            ])),
                )
                .order_by(Order::created_at.asc())
                .order_by(Order::id.asc())
                .get()
                .await?
        }
        KasirFilter::InKitchen => {
            query
                .filter(
                    Order::order_status.eq(OrderStatus::Accepted)
                        & Order::kitchen_status.is_in([KitchenStatus::Pending, KitchenStatus::Cooking]),
                )
                .order_by(Order::created_at.asc())
                .order_by(Order::id.asc())
                .get()
                .await?
        }
        KasirFilter::Ready => {
            query
                .filter(Order::order_status.eq(OrderStatus::Accepted) & Order::kitchen_status.eq(KitchenStatus::Ready))
                .order_by(Order::created_at.asc())
                .order_by(Order::id.asc())
                .get()
                .await?
        }
        KasirFilter::Served => {
            query
                .filter(
                    Order::order_status.eq(OrderStatus::Accepted)
                        & Order::kitchen_status.eq(KitchenStatus::Served)
                        & Order::business_date.eq(today),
                )
                .order_by(Order::updated_at.desc())
                .order_by(Order::id.desc())
                .get()
                .await?
        }
        KasirFilter::Cancelled => {
            query
                .filter(Order::order_status.eq(OrderStatus::Cancelled) & Order::business_date.eq(today))
                .order_by(Order::updated_at.desc())
                .order_by(Order::id.desc())
                .get()
                .await?
        }
    };

    let menus = list_menus().await?;
    let unavailable_ids: HashSet<u64> = menus
        .iter()
        .filter(|menu| !menu.is_available)
        .map(|menu| menu.id)
        .collect();

    let orders = filtered_orders
        .iter()
        .map(|order| build_kasir_order(order, &unavailable_ids))
        .collect();

    Ok(KasirQueueSnapshot {
        filter,
        counts: KasirCounts {
            waiting: counts_row.waiting,
            active: counts_row.active,
            in_kitchen: counts_row.in_kitchen,
            ready: counts_row.ready,
            served: counts_row.served,
            cancelled: counts_row.cancelled,
        },
        orders,
        menus,
    })
}

pub async fn list_menus() -> laravel::Result<Vec<KasirMenu>> {
    let menus = Menu::query()
        .order_by(Menu::category.asc())
        .order_by(Menu::name.asc())
        .get()
        .await?;

    Ok(menus
        .into_iter()
        .map(|menu| KasirMenu {
            id: menu.id,
            name: menu.name,
            category: menu.category,
            price: menu.price,
            is_available: menu.is_available,
        })
        .collect())
}

pub async fn accept_order(
    order_id: u64,
    actor: &User,
    input: AcceptOrderInput,
) -> laravel::Result<Result<KasirOrder, AcceptOrderError>> {
    let Some(order) = Order::find(order_id).await? else {
        return Ok(Err(AcceptOrderError::NotFound));
    };

    let cash_received = match input.payment_method {
        PaymentMethod::Cash => {
            if let Some(received) = input.cash_received
                && received < order.total_amount
            {
                return Ok(Err(AcceptOrderError::InvalidInput {
                    field: "cash_received",
                    message: "Uang diterima tidak boleh kurang dari total pesanan.".to_owned(),
                }));
            }
            input.cash_received
        }
        PaymentMethod::Qris => {
            if !input.qris_confirmed {
                return Ok(Err(AcceptOrderError::InvalidInput {
                    field: "qris_confirmed",
                    message: "Centang konfirmasi dana QRIS masuk terlebih dahulu.".to_owned(),
                }));
            }
            None
        }
    };

    let now = laravel::now();
    let now_ts = now.timestamp();
    let cutoff = now.minus(WAITING_EXPIRY_MINUTES.minutes()).timestamp();

    if order.order_status != OrderStatus::Waiting {
        return Ok(Err(AcceptOrderError::Conflict(
            "Status pesanan sudah berubah dan tidak dapat diterima.".to_owned(),
        )));
    }

    if order.created_at <= cutoff {
        orders::expire_waiting_order_if_needed(order_id).await?;
        return Ok(Err(AcceptOrderError::Conflict(
            "Pesanan sudah kedaluwarsa melewati 15 menit.".to_owned(),
        )));
    }

    let unavailable_rows: Vec<UnavailableMenuRow> = db::query!(
        "SELECT DISTINCT m.id, m.name
         FROM order_items oi
         JOIN menus m ON m.id = oi.menu_id
         WHERE oi.order_id = {order_id} AND m.is_available = false
         ORDER BY m.name ASC"
    )
    .select_as::<UnavailableMenuRow>()
    .await?;

    if !unavailable_rows.is_empty() && !input.confirm_unavailable {
        let unavailable = unavailable_rows
            .into_iter()
            .map(|row| UnavailableMenu {
                id: row.id as u64,
                name: row.name,
            })
            .collect();
        return Ok(Err(AcceptOrderError::UnavailableMenus(unavailable)));
    }

    let method_str = match input.payment_method {
        PaymentMethod::Cash => "cash",
        PaymentMethod::Qris => "qris",
    };
    let actor_id = actor.id;
    let unavailable_menu_ids: Vec<u64> = unavailable_rows.iter().map(|row| row.id as u64).collect();
    let has_unavailable = !unavailable_menu_ids.is_empty();

    let accepted = db::transaction(async |tx| {
        let updated = db::query!(
            tx,
            "UPDATE orders
             SET order_status = 'accepted',
                 payment_status = 'paid',
                 payment_method = {method_str},
                 cash_received = {cash_received},
                 paid_at = {now_ts},
                 paid_by = {actor_id},
                 accepted_at = {now_ts},
                 updated_at = {now_ts}
             WHERE id = {order_id}
               AND order_status = 'waiting'
               AND created_at > {cutoff}"
        )
        .update()
        .await?;

        if updated == 0 {
            return Ok(false);
        }

        let order_event: Option<&str> = if has_unavailable {
            Some("accepted_with_unavailable_items")
        } else {
            None
        };
        let order_meta: Option<serde_json::Value> = if has_unavailable {
            Some(json!({ "menu_ids": unavailable_menu_ids }))
        } else {
            None
        };

        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_user_id, actor_type, event, meta, created_at)
             VALUES ({order_id}, 'order_status', 'waiting', 'accepted', {actor_id}, 'staff', {order_event}, {order_meta}, {now_ts})"
        )
        .insert()
        .await?;

        let payment_meta = json!({
            "payment_method": method_str,
            "cash_received": cash_received,
        });
        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_user_id, actor_type, meta, created_at)
             VALUES ({order_id}, 'payment_status', 'unpaid', 'paid', {actor_id}, 'staff', {payment_meta}, {now_ts})"
        )
        .insert()
        .await?;

        Ok(true)
    })
    .await?;

    if !accepted {
        orders::expire_waiting_order_if_needed(order_id).await?;
        return Ok(Err(AcceptOrderError::Conflict(
            "Status pesanan sudah berubah atau kedaluwarsa.".to_owned(),
        )));
    }

    let reloaded = load_kasir_order(order_id).await?;
    Ok(Ok(reloaded))
}

pub async fn reject_order(
    order_id: u64,
    actor: &User,
    reason: &str,
) -> laravel::Result<Result<KasirOrder, TransitionError>> {
    if Order::find(order_id).await?.is_none() {
        return Ok(Err(TransitionError::NotFound));
    }

    orders::expire_waiting_order_if_needed(order_id).await?;

    let now_ts = laravel::now().timestamp();
    let actor_id = actor.id;
    let reason = reason.trim();

    let rejected = db::transaction(async |tx| {
        let updated = db::query!(
            tx,
            "UPDATE orders
             SET order_status = 'cancelled',
                 cancel_type = 'rejected',
                 cancel_reason = {reason},
                 cancelled_at = {now_ts},
                 cancelled_by = {actor_id},
                 updated_at = {now_ts}
             WHERE id = {order_id} AND order_status = 'waiting'"
        )
        .update()
        .await?;

        if updated == 0 {
            return Ok(false);
        }

        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_user_id, actor_type, reason, created_at)
             VALUES ({order_id}, 'order_status', 'waiting', 'cancelled', {actor_id}, 'staff', {reason}, {now_ts})"
        )
        .insert()
        .await?;

        Ok(true)
    })
    .await?;

    if !rejected {
        return Ok(Err(TransitionError::Conflict(
            "Status pesanan sudah berubah dan tidak dapat ditolak.".to_owned(),
        )));
    }

    let reloaded = load_kasir_order(order_id).await?;
    Ok(Ok(reloaded))
}

pub async fn serve_order(order_id: u64, actor: &User) -> laravel::Result<Result<KasirOrder, TransitionError>> {
    if Order::find(order_id).await?.is_none() {
        return Ok(Err(TransitionError::NotFound));
    }

    let now_ts = laravel::now().timestamp();
    let actor_id = actor.id;

    let served = db::transaction(async |tx| {
        let updated = db::query!(
            tx,
            "UPDATE orders
             SET kitchen_status = 'served',
                 served_at = {now_ts},
                 updated_at = {now_ts}
             WHERE id = {order_id}
               AND order_status = 'accepted'
               AND kitchen_status = 'ready'"
        )
        .update()
        .await?;

        if updated == 0 {
            return Ok(false);
        }

        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_user_id, actor_type, created_at)
             VALUES ({order_id}, 'kitchen_status', 'ready', 'served', {actor_id}, 'staff', {now_ts})"
        )
        .insert()
        .await?;

        Ok(true)
    })
    .await?;

    if !served {
        return Ok(Err(TransitionError::Conflict(
            "Hanya pesanan berstatus Siap yang dapat ditandai Sudah Diantar.".to_owned(),
        )));
    }

    let reloaded = load_kasir_order(order_id).await?;
    Ok(Ok(reloaded))
}

pub async fn set_menu_availability(menu_id: u64, is_available: bool) -> laravel::Result<Option<KasirMenu>> {
    let Some(mut menu) = Menu::find(menu_id).await? else {
        return Ok(None);
    };

    update!(menu { is_available }).await?;

    Ok(Some(KasirMenu {
        id: menu.id,
        name: menu.name,
        category: menu.category,
        price: menu.price,
        is_available: menu.is_available,
    }))
}

pub async fn void_order(
    order_id: u64,
    actor: &User,
    input: VoidOrderInput,
) -> laravel::Result<Result<KasirOrder, VoidOrderError>> {
    let Some(order) = Order::find(order_id).await? else {
        return Ok(Err(VoidOrderError::NotFound));
    };

    if order.order_status != OrderStatus::Accepted || order.payment_status != PaymentStatus::Paid {
        return Ok(Err(VoidOrderError::Conflict(
            "Hanya pesanan yang sudah dibayar dan aktif yang dapat dibatalkan dengan refund.".to_owned(),
        )));
    }

    if actor.role != UserRole::Admin && order.kitchen_status == KitchenStatus::Served {
        return Ok(Err(VoidOrderError::Forbidden));
    }

    let reason = input.reason.trim();
    if reason.is_empty() {
        return Ok(Err(VoidOrderError::InvalidInput {
            field: "reason",
            message: "Alasan pembatalan wajib diisi.".to_owned(),
        }));
    }

    let refund_amount = input.refund_amount.unwrap_or(order.total_amount);
    if refund_amount < 1 || refund_amount > order.total_amount {
        return Ok(Err(VoidOrderError::InvalidInput {
            field: "refund_amount",
            message: format!("Jumlah refund harus antara 1 sampai {}.", order.total_amount),
        }));
    }

    let refund_method_str = match input.refund_method {
        PaymentMethod::Cash => "cash",
        PaymentMethod::Qris => "qris",
    };
    let now_ts = laravel::now().timestamp();
    let actor_id = actor.id;
    let is_admin = actor.role == UserRole::Admin;

    let voided = db::transaction(async |tx| {
        let updated = if is_admin {
            db::query!(
                tx,
                "UPDATE orders
                 SET order_status = 'cancelled',
                     cancel_type = 'cashier',
                     cancel_reason = {reason},
                     cancelled_at = {now_ts},
                     cancelled_by = {actor_id},
                     refund_amount = {refund_amount},
                     refund_method = {refund_method_str},
                     refunded_at = {now_ts},
                     refunded_by = {actor_id},
                     updated_at = {now_ts}
                 WHERE id = {order_id}
                   AND order_status = 'accepted'
                   AND payment_status = 'paid'"
            )
            .update()
            .await?
        } else {
            db::query!(
                tx,
                "UPDATE orders
                 SET order_status = 'cancelled',
                     cancel_type = 'cashier',
                     cancel_reason = {reason},
                     cancelled_at = {now_ts},
                     cancelled_by = {actor_id},
                     refund_amount = {refund_amount},
                     refund_method = {refund_method_str},
                     refunded_at = {now_ts},
                     refunded_by = {actor_id},
                     updated_at = {now_ts}
                 WHERE id = {order_id}
                   AND order_status = 'accepted'
                   AND payment_status = 'paid'
                   AND kitchen_status <> 'served'"
            )
            .update()
            .await?
        };

        if updated == 0 {
            return Ok(false);
        }

        let meta = json!({
            "refund_amount": refund_amount,
            "refund_method": refund_method_str,
        });

        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_user_id, actor_type, reason, event, meta, created_at)
             VALUES ({order_id}, 'order_status', 'accepted', 'cancelled', {actor_id}, 'staff', {reason}, 'voided', {meta}, {now_ts})"
        )
        .insert()
        .await?;

        Ok(true)
    })
    .await?;

    if !voided {
        let current = Order::find(order_id).await?;
        if let Some(current) = current
            && !is_admin
            && current.order_status == OrderStatus::Accepted
            && current.kitchen_status == KitchenStatus::Served
        {
            return Ok(Err(VoidOrderError::Forbidden));
        }

        return Ok(Err(VoidOrderError::Conflict(
            "Status pesanan sudah berubah dan tidak dapat dibatalkan.".to_owned(),
        )));
    }

    let reloaded = load_kasir_order(order_id).await?;
    Ok(Ok(reloaded))
}

pub fn today_business_date() -> laravel::Result<Date> {
    Ok(laravel::now().in_tz(BUSINESS_TIMEZONE)?.date())
}

pub async fn list_history(from: Date, to: Date) -> laravel::Result<HistoryReport> {
    let (from, to) = if from <= to { (from, to) } else { (to, from) };

    let paid_orders = Order::query()
        .with((Order::table, Order::items))
        .filter(
            Order::payment_status.eq(PaymentStatus::Paid) & Order::business_date.ge(from) & Order::business_date.le(to),
        )
        .order_by(Order::business_date.desc())
        .order_by(Order::paid_at.desc())
        .order_by(Order::id.desc())
        .get()
        .await?;

    let refund_rows: Vec<RefundHistoryRow> = db::query!(
        "SELECT
            o.id,
            o.order_code,
            t.table_number,
            o.business_date,
            (o.refunded_at AT TIME ZONE 'Asia/Jakarta')::date AS refund_date,
            o.total_amount,
            o.refund_amount,
            o.refund_method,
            o.cancel_reason,
            o.refunded_at,
            u.name AS refunded_by_name
         FROM orders o
         JOIN tables t ON t.id = o.table_id
         LEFT JOIN users u ON u.id = o.refunded_by
         WHERE o.refunded_at IS NOT NULL
           AND (o.refunded_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN {from} AND {to}
         ORDER BY o.refunded_at DESC, o.id DESC"
    )
    .select_as::<RefundHistoryRow>()
    .await?;

    let mut daily_map: BTreeMap<Date, (i64, i64, i64, i64)> = BTreeMap::new();
    let mut total_sales_count: i64 = 0;
    let mut total_sales_amount: i64 = 0;

    let sales: Vec<HistorySale> = paid_orders
        .iter()
        .map(|order| {
            let entry = daily_map.entry(order.business_date).or_insert((0, 0, 0, 0));
            entry.0 += 1;
            entry.1 += i64::from(order.total_amount);
            total_sales_count += 1;
            total_sales_amount += i64::from(order.total_amount);

            let items = order
                .items
                .iter()
                .map(|item: &OrderItem| HistoryItem {
                    menu_name: item.menu_name.clone(),
                    unit_price: item.unit_price,
                    qty: item.qty,
                    notes: item.notes.clone(),
                    line_total: item.unit_price * item.qty,
                })
                .collect();

            HistorySale {
                id: order.id,
                order_code: order.order_code.clone(),
                table_number: order.table.table_number.clone(),
                business_date: order.business_date,
                order_status: order.order_status,
                kitchen_status: order.kitchen_status,
                payment_method: order.payment_method,
                subtotal_amount: order.subtotal_amount,
                tax_bp: order.tax_bp,
                tax_amount: order.tax_amount,
                service_bp: order.service_bp,
                service_amount: order.service_amount,
                total_amount: order.total_amount,
                paid_at: order.paid_at,
                is_voided: order.order_status == OrderStatus::Cancelled,
                items,
            }
        })
        .collect();

    let mut total_refund_count: i64 = 0;
    let mut total_refund_amount: i64 = 0;

    let refunds: Vec<HistoryRefund> = refund_rows
        .into_iter()
        .map(|row| {
            let entry = daily_map.entry(row.refund_date).or_insert((0, 0, 0, 0));
            entry.2 += 1;
            entry.3 += i64::from(row.refund_amount);
            total_refund_count += 1;
            total_refund_amount += i64::from(row.refund_amount);

            HistoryRefund {
                id: row.id as u64,
                order_code: row.order_code,
                table_number: row.table_number,
                business_date: row.business_date,
                refund_date: row.refund_date,
                total_amount: row.total_amount,
                refund_amount: row.refund_amount,
                refund_method: row.refund_method,
                cancel_reason: row.cancel_reason,
                refunded_at: row.refunded_at,
                refunded_by_name: row.refunded_by_name,
            }
        })
        .collect();

    let daily_summaries: Vec<DailySummary> = daily_map
        .into_iter()
        .rev()
        .map(
            |(date, (sales_count, sales_total, refund_count, refund_total))| DailySummary {
                date,
                sales_count,
                sales_total,
                refund_count,
                refund_total,
                net_total: sales_total - refund_total,
            },
        )
        .collect();

    Ok(HistoryReport {
        from,
        to,
        totals: HistoryTotals {
            sales_count: total_sales_count,
            sales_total: total_sales_amount,
            refund_count: total_refund_count,
            refund_total: total_refund_amount,
            net_total: total_sales_amount - total_refund_amount,
        },
        daily_summaries,
        sales,
        refunds,
    })
}

async fn load_kasir_order(order_id: u64) -> laravel::Result<KasirOrder> {
    let order = Order::query()
        .filter(Order::id.eq(order_id))
        .with((Order::table, Order::items, Order::status_logs))
        .first_or_fail()
        .await?;

    let unavailable_ids: HashSet<u64> = Menu::query()
        .filter(Menu::is_available.eq(false))
        .get()
        .await?
        .into_iter()
        .map(|menu| menu.id)
        .collect();

    Ok(build_kasir_order(&order, &unavailable_ids))
}

fn build_kasir_order(order: &Order, unavailable_menu_ids: &HashSet<u64>) -> KasirOrder {
    let now_sec = laravel::now().timestamp().as_second();
    let age_seconds = (now_sec - order.created_at.as_second()).max(0);
    let expires_at = order.created_at.plus(WAITING_EXPIRY_MINUTES.minutes());
    let remaining_seconds = if order.order_status == OrderStatus::Waiting {
        (expires_at.as_second() - now_sec).max(0)
    } else {
        0
    };

    let items: Vec<KasirOrderItem> = order
        .items
        .iter()
        .map(|item: &OrderItem| KasirOrderItem {
            menu_id: item.menu_id,
            menu_name: item.menu_name.clone(),
            unit_price: item.unit_price,
            qty: item.qty,
            notes: item.notes.clone(),
            line_total: item.unit_price * item.qty,
            is_currently_available: !unavailable_menu_ids.contains(&item.menu_id),
        })
        .collect();

    let item_count = items.iter().map(|item| item.qty).sum();

    let mut logs: Vec<&OrderStatusLog> = order.status_logs.iter().collect();
    logs.sort_by_key(|log| (log.created_at, log.id));
    let logs = logs
        .into_iter()
        .map(|log| KasirOrderLog {
            field: log.field,
            from_value: log.from_value.clone(),
            to_value: log.to_value.clone(),
            actor_type: format!("{:?}", log.actor_type).to_lowercase(),
            reason: log.reason.clone(),
            event: log.event.clone(),
            created_at: log.created_at,
        })
        .collect();

    KasirOrder {
        id: order.id,
        order_code: order.order_code.clone(),
        table_number: order.table.table_number.clone(),
        order_status: order.order_status,
        payment_status: order.payment_status,
        kitchen_status: order.kitchen_status,
        payment_method: order.payment_method,
        cash_received: order.cash_received,
        cancel_type: order.cancel_type,
        cancel_reason: order.cancel_reason.clone(),
        refund_amount: order.refund_amount,
        refund_method: order.refund_method,
        refunded_at: order.refunded_at,
        subtotal_amount: order.subtotal_amount,
        tax_bp: order.tax_bp,
        tax_amount: order.tax_amount,
        service_bp: order.service_bp,
        service_amount: order.service_amount,
        total_amount: order.total_amount,
        created_at: order.created_at,
        accepted_at: order.accepted_at,
        served_at: order.served_at,
        age_seconds,
        remaining_seconds,
        item_count,
        items,
        logs,
    }
}
