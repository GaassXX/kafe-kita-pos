use std::collections::HashMap;

use laravel::db;
use laravel::str;
use laravel::time::{Dates, Timestamp, ToSpan};
use serde::Serialize;

use crate::models::{
    CancelType, DiningTable, KitchenStatus, Menu, Order, OrderItem, OrderStatus, PaymentStatus, Setting,
};

pub const WAITING_EXPIRY_MINUTES: i64 = 15;
pub const MAX_ACTIVE_WAITING_PER_TABLE: i64 = 1;
pub const DEFAULT_TAX_BP: i32 = 1000;

const BUSINESS_TIMEZONE: &str = "Asia/Jakarta";
const MAX_CODE_RETRIES: usize = 3;
const MAX_QTY_PER_ITEM: i32 = 99;
const MAX_NOTES_LEN: usize = 255;

pub struct CheckoutItemInput {
    pub menu_id: u64,
    pub qty: i32,
    pub notes: Option<String>,
}

pub struct CheckoutOutcome {
    pub order: Order,
    pub replayed: bool,
}

pub enum CheckoutError {
    TableNotFound,
    InvalidInput { field: &'static str, message: String },
    UnavailableMenus(Vec<String>),
    TooManyWaitingOrders,
}

pub enum CancelError {
    NotFound,
    Conflict,
}

#[derive(db::FromRow)]
struct IdRow {
    id: i64,
}

#[derive(Serialize)]
pub struct PublicOrderItem {
    pub menu_name: String,
    pub unit_price: i32,
    pub qty: i32,
    pub notes: Option<String>,
    pub line_total: i32,
}

#[derive(Serialize)]
pub struct PublicOrderStatus {
    pub order_code: String,
    pub status_token: String,
    pub table_number: String,
    pub qr_token: String,
    pub order_status: OrderStatus,
    pub payment_status: PaymentStatus,
    pub kitchen_status: KitchenStatus,
    pub cancel_type: Option<CancelType>,
    pub cancel_reason: Option<String>,
    pub subtotal_amount: i32,
    pub tax_bp: i32,
    pub tax_amount: i32,
    pub service_bp: i32,
    pub service_amount: i32,
    pub total_amount: i32,
    pub created_at: Timestamp,
    pub remaining_seconds: i64,
    pub is_terminal: bool,
    pub items: Vec<PublicOrderItem>,
}

pub fn round_half_up_bp(amount: i32, bp: i32) -> i32 {
    let numerator = i64::from(amount) * i64::from(bp) + 5_000;
    (numerator / 10_000) as i32
}

pub fn format_order_code(daily_seq: i32) -> String {
    format!("A-{daily_seq:03}")
}

pub async fn load_settings() -> laravel::Result<(i32, i32)> {
    let setting = Setting::find(1).await?;
    Ok(setting.map_or((DEFAULT_TAX_BP, 0), |s| (s.tax_bp, s.service_bp)))
}

pub async fn checkout(
    qr_token: &str,
    items: Vec<CheckoutItemInput>,
    idempotency_key: Option<&str>,
) -> laravel::Result<Result<CheckoutOutcome, CheckoutError>> {
    let Some(table) = DiningTable::query()
        .filter(DiningTable::qr_token.eq(qr_token) & DiningTable::is_active.eq(true))
        .first()
        .await?
    else {
        return Ok(Err(CheckoutError::TableNotFound));
    };

    let idempotency_key = match normalize_idempotency_key(idempotency_key) {
        Ok(key) => key,
        Err(err) => return Ok(Err(err)),
    };

    if let Some(ref key) = idempotency_key
        && let Some(existing) = find_by_idempotency_key(table.id, key).await?
    {
        return Ok(Ok(CheckoutOutcome {
            order: existing,
            replayed: true,
        }));
    }

    let merged_items = match merge_items(items) {
        Ok(merged) => merged,
        Err(err) => return Ok(Err(err)),
    };

    let menu_ids: Vec<u64> = merged_items.iter().map(|item| item.menu_id).collect();
    let menus = Menu::query().filter(Menu::id.is_in(&menu_ids)).get().await?;
    let menu_map: HashMap<u64, Menu> = menus.into_iter().map(|menu| (menu.id, menu)).collect();

    let mut unavailable = Vec::new();
    let mut missing = false;
    for item in &merged_items {
        match menu_map.get(&item.menu_id) {
            None => missing = true,
            Some(menu) if !menu.is_available => unavailable.push(menu.name.clone()),
            Some(_) => {}
        }
    }

    if missing {
        return Ok(Err(CheckoutError::InvalidInput {
            field: "items",
            message: "Salah satu menu tidak ditemukan.".to_owned(),
        }));
    }

    if !unavailable.is_empty() {
        return Ok(Err(CheckoutError::UnavailableMenus(unavailable)));
    }

    let (tax_bp, service_bp) = load_settings().await?;

    let mut subtotal_i64: i64 = 0;
    let mut snapshots: Vec<(u64, String, i32, i32, Option<String>)> = Vec::with_capacity(merged_items.len());
    for item in merged_items {
        let menu = &menu_map[&item.menu_id];
        subtotal_i64 += i64::from(menu.price) * i64::from(item.qty);
        snapshots.push((menu.id, menu.name.clone(), menu.price, item.qty, item.notes));
    }

    let subtotal_amount =
        i32::try_from(subtotal_i64).map_err(|_| laravel::Error::msg("Order subtotal overflowed i32"))?;
    let tax_amount = round_half_up_bp(subtotal_amount, tax_bp);
    let service_amount = round_half_up_bp(subtotal_amount, service_bp);
    let total_amount = subtotal_amount + tax_amount + service_amount;

    let now = laravel::now();
    let now_ts = now.timestamp();
    let cutoff = now.minus(WAITING_EXPIRY_MINUTES.minutes()).timestamp();
    let business_date = now.in_tz(BUSINESS_TIMEZONE)?.date();

    enum TxResult {
        Created(u64),
        Replayed(u64),
        TooManyWaiting,
    }

    for attempt in 0..MAX_CODE_RETRIES {
        let table_id = table.id;
        let idem = idempotency_key.clone();
        let items_snapshot = snapshots.clone();

        let result = db::transaction(async |tx| {
            // Serialize checkouts per table so max-waiting and idempotency checks are race-free.
            let _locked: Option<i64> = db::query!(tx, "SELECT id FROM tables WHERE id = {table_id} FOR UPDATE")
                .scalar::<i64>()
                .await?;

            if let Some(ref key) = idem
                && let Some(existing_id) = db::query!(
                    tx,
                    "SELECT id FROM orders WHERE table_id = {table_id} AND idempotency_key = {key} LIMIT 1"
                )
                .scalar::<i64>()
                .await?
            {
                return Ok(TxResult::Replayed(existing_id as u64));
            }

            let expired_rows: Vec<IdRow> = db::query!(
                tx,
                "UPDATE orders
                 SET order_status = 'cancelled', cancel_type = 'expired', cancelled_at = {now_ts}, updated_at = {now_ts}
                 WHERE table_id = {table_id} AND order_status = 'waiting' AND created_at <= {cutoff}
                 RETURNING id"
            )
            .update_returning_all_as::<IdRow>()
            .await?;

            for row in &expired_rows {
                let expired_id = row.id;
                db::query!(
                    tx,
                    "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_type, reason, created_at)
                     VALUES ({expired_id}, 'order_status', 'waiting', 'cancelled', 'system', 'Pesanan kedaluwarsa melewati 15 menit', {now_ts})"
                )
                .insert()
                .await?;
            }

            let active_waiting: i64 = db::query!(
                tx,
                "SELECT COUNT(*) AS count FROM orders WHERE table_id = {table_id} AND order_status = 'waiting' AND created_at > {cutoff}"
            )
            .scalar::<i64>()
            .await?
            .unwrap_or(0);

            if active_waiting >= MAX_ACTIVE_WAITING_PER_TABLE {
                return Ok(TxResult::TooManyWaiting);
            }

            let max_seq: i32 = db::query!(
                tx,
                "SELECT COALESCE(MAX(daily_seq), 0)::integer AS max_seq FROM orders WHERE business_date = {business_date}"
            )
            .scalar::<i32>()
            .await?
            .unwrap_or(0);

            let daily_seq = max_seq + 1;
            let order_code = format_order_code(daily_seq);
            let status_token = str::random(43);

            let order_id: i64 = db::query!(
                tx,
                "INSERT INTO orders (
                    table_id, business_date, daily_seq, order_code, status_token, idempotency_key,
                    subtotal_amount, tax_bp, tax_amount, service_bp, service_amount, total_amount,
                    order_status, payment_status, kitchen_status, created_at, updated_at
                ) VALUES (
                    {table_id}, {business_date}, {daily_seq}, {order_code}, {status_token}, {idem},
                    {subtotal_amount}, {tax_bp}, {tax_amount}, {service_bp}, {service_amount}, {total_amount},
                    'waiting', 'unpaid', 'pending', {now_ts}, {now_ts}
                ) RETURNING id"
            )
            .insert_returning_id()
            .await?
            .ok_or_else(|| laravel::Error::msg("Failed to read inserted order id"))?;

            for (menu_id, menu_name, unit_price, qty, notes) in &items_snapshot {
                db::query!(
                    tx,
                    "INSERT INTO order_items (order_id, menu_id, menu_name, unit_price, qty, notes)
                     VALUES ({order_id}, {menu_id}, {menu_name}, {unit_price}, {qty}, {notes})"
                )
                .insert()
                .await?;
            }

            db::query!(
                tx,
                "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_type, created_at)
                 VALUES ({order_id}, 'order_status', NULL, 'waiting', 'customer', {now_ts})"
            )
            .insert()
            .await?;

            Ok(TxResult::Created(order_id as u64))
        })
        .await;

        match result {
            Ok(TxResult::Created(order_id)) => {
                let order = Order::find_or_fail(order_id).await?;
                return Ok(Ok(CheckoutOutcome { order, replayed: false }));
            }
            Ok(TxResult::Replayed(order_id)) => {
                let order = Order::find_or_fail(order_id).await?;
                return Ok(Ok(CheckoutOutcome { order, replayed: true }));
            }
            Ok(TxResult::TooManyWaiting) => {
                return Ok(Err(CheckoutError::TooManyWaitingOrders));
            }
            Err(err) if db::is_unique_violation(&err) => {
                if let Some(ref key) = idempotency_key
                    && let Some(existing) = find_by_idempotency_key(table.id, key).await?
                {
                    return Ok(Ok(CheckoutOutcome {
                        order: existing,
                        replayed: true,
                    }));
                }

                if attempt + 1 == MAX_CODE_RETRIES {
                    return Err(err);
                }
            }
            Err(err) => return Err(err),
        }
    }

    unreachable!("checkout retry loop always returns on the final attempt")
}

pub async fn load_public_status(status_token: &str) -> laravel::Result<Option<PublicOrderStatus>> {
    let Some(order) = Order::query()
        .filter(Order::status_token.eq(status_token))
        .first()
        .await?
    else {
        return Ok(None);
    };

    if order.order_status == OrderStatus::Waiting {
        expire_waiting_order_if_needed(order.id).await?;
    }

    let order = Order::query()
        .filter(Order::id.eq(order.id))
        .with((Order::table, Order::items))
        .first_or_fail()
        .await?;

    Ok(Some(build_public_status(&order)))
}

pub async fn cancel_by_customer(status_token: &str) -> laravel::Result<Result<PublicOrderStatus, CancelError>> {
    let Some(order) = Order::query()
        .filter(Order::status_token.eq(status_token))
        .first()
        .await?
    else {
        return Ok(Err(CancelError::NotFound));
    };

    expire_waiting_order_if_needed(order.id).await?;

    let now = laravel::now();
    let now_ts = now.timestamp();
    let cutoff = now.minus(WAITING_EXPIRY_MINUTES.minutes()).timestamp();
    let order_id = order.id;

    let cancelled = db::transaction(async |tx| {
        let updated = db::query!(
            tx,
            "UPDATE orders
             SET order_status = 'cancelled', cancel_type = 'customer', cancelled_at = {now_ts}, updated_at = {now_ts}
             WHERE id = {order_id} AND order_status = 'waiting' AND created_at > {cutoff}"
        )
        .update()
        .await?;

        if updated == 0 {
            return Ok(false);
        }

        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_type, created_at)
             VALUES ({order_id}, 'order_status', 'waiting', 'cancelled', 'customer', {now_ts})"
        )
        .insert()
        .await?;

        Ok(true)
    })
    .await?;

    if !cancelled {
        return Ok(Err(CancelError::Conflict));
    }

    let updated = Order::query()
        .filter(Order::id.eq(order_id))
        .with((Order::table, Order::items))
        .first_or_fail()
        .await?;

    Ok(Ok(build_public_status(&updated)))
}

pub async fn expire_waiting_orders() -> laravel::Result<u64> {
    let now = laravel::now();
    let now_ts = now.timestamp();
    let cutoff = now.minus(WAITING_EXPIRY_MINUTES.minutes()).timestamp();

    db::transaction(async |tx| {
        let expired_rows: Vec<IdRow> = db::query!(
            tx,
            "UPDATE orders
             SET order_status = 'cancelled', cancel_type = 'expired', cancelled_at = {now_ts}, updated_at = {now_ts}
             WHERE order_status = 'waiting' AND created_at <= {cutoff}
             RETURNING id"
        )
        .update_returning_all_as::<IdRow>()
        .await?;

        for row in &expired_rows {
            let order_id = row.id;
            db::query!(
                tx,
                "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_type, reason, created_at)
                 VALUES ({order_id}, 'order_status', 'waiting', 'cancelled', 'system', 'Pesanan kedaluwarsa melewati 15 menit', {now_ts})"
            )
            .insert()
            .await?;
        }

        Ok(expired_rows.len() as u64)
    })
    .await
}

pub async fn expire_waiting_order_if_needed(order_id: u64) -> laravel::Result<bool> {
    let now = laravel::now();
    let now_ts = now.timestamp();
    let cutoff = now.minus(WAITING_EXPIRY_MINUTES.minutes()).timestamp();

    db::transaction(async |tx| {
        let updated = db::query!(
            tx,
            "UPDATE orders
             SET order_status = 'cancelled', cancel_type = 'expired', cancelled_at = {now_ts}, updated_at = {now_ts}
             WHERE id = {order_id} AND order_status = 'waiting' AND created_at <= {cutoff}"
        )
        .update()
        .await?;

        if updated == 0 {
            return Ok(false);
        }

        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_type, reason, created_at)
             VALUES ({order_id}, 'order_status', 'waiting', 'cancelled', 'system', 'Pesanan kedaluwarsa melewati 15 menit', {now_ts})"
        )
        .insert()
        .await?;

        Ok(true)
    })
    .await
}

async fn find_by_idempotency_key(table_id: u64, key: &str) -> laravel::Result<Option<Order>> {
    Order::query()
        .filter(Order::table_id.eq(table_id) & Order::idempotency_key.eq(key))
        .first()
        .await
}

fn normalize_idempotency_key(key: Option<&str>) -> Result<Option<String>, CheckoutError> {
    let Some(raw) = key.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };

    if raw.len() > 64 {
        return Err(CheckoutError::InvalidInput {
            field: "idempotency_key",
            message: "Idempotency-Key maksimal 64 karakter.".to_owned(),
        });
    }

    Ok(Some(raw.to_owned()))
}

fn merge_items(items: Vec<CheckoutItemInput>) -> Result<Vec<CheckoutItemInput>, CheckoutError> {
    let mut merged: Vec<CheckoutItemInput> = Vec::with_capacity(items.len());
    let mut positions: HashMap<u64, usize> = HashMap::with_capacity(items.len());

    for item in items {
        let cleaned_note = item
            .notes
            .as_deref()
            .map(str::trim)
            .filter(|note| !note.is_empty())
            .map(str::to_owned);

        if let Some(&idx) = positions.get(&item.menu_id) {
            let existing = &mut merged[idx];
            let next_qty = existing.qty.saturating_add(item.qty);
            if next_qty > MAX_QTY_PER_ITEM {
                return Err(CheckoutError::InvalidInput {
                    field: "items",
                    message: format!("Jumlah total untuk satu menu maksimal {MAX_QTY_PER_ITEM}."),
                });
            }
            existing.qty = next_qty;

            if let Some(next_note) = cleaned_note {
                let combined = match existing.notes.take() {
                    Some(prev) => format!("{prev}; {next_note}"),
                    None => next_note,
                };
                if combined.chars().count() > MAX_NOTES_LEN {
                    return Err(CheckoutError::InvalidInput {
                        field: "items",
                        message: format!("Gabungan catatan untuk satu menu maksimal {MAX_NOTES_LEN} karakter."),
                    });
                }
                existing.notes = Some(combined);
            }
        } else {
            positions.insert(item.menu_id, merged.len());
            merged.push(CheckoutItemInput {
                menu_id: item.menu_id,
                qty: item.qty,
                notes: cleaned_note,
            });
        }
    }

    Ok(merged)
}

fn build_public_status(order: &Order) -> PublicOrderStatus {
    let table = &*order.table;
    let order_items = &*order.items;

    let expires_at = order.created_at.plus(WAITING_EXPIRY_MINUTES.minutes());
    let remaining_seconds = if order.order_status == OrderStatus::Waiting {
        let diff = expires_at.as_second() - laravel::now().timestamp().as_second();
        diff.max(0)
    } else {
        0
    };

    let is_terminal = order.order_status == OrderStatus::Cancelled || order.kitchen_status == KitchenStatus::Served;

    let items = order_items
        .iter()
        .map(|item: &OrderItem| PublicOrderItem {
            menu_name: item.menu_name.clone(),
            unit_price: item.unit_price,
            qty: item.qty,
            notes: item.notes.clone(),
            line_total: item.unit_price * item.qty,
        })
        .collect();

    PublicOrderStatus {
        order_code: order.order_code.clone(),
        status_token: order.status_token.clone(),
        table_number: table.table_number.clone(),
        qr_token: table.qr_token.clone(),
        order_status: order.order_status,
        payment_status: order.payment_status,
        kitchen_status: order.kitchen_status,
        cancel_type: order.cancel_type,
        cancel_reason: order.cancel_reason.clone(),
        subtotal_amount: order.subtotal_amount,
        tax_bp: order.tax_bp,
        tax_amount: order.tax_amount,
        service_bp: order.service_bp,
        service_amount: order.service_amount,
        total_amount: order.total_amount,
        created_at: order.created_at,
        remaining_seconds,
        is_terminal,
        items,
    }
}
