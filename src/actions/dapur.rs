use laravel::db;
use laravel::time::{Dates, Timestamp, ToSpan};
use serde::Serialize;

use crate::actions::kasir::TransitionError;
use crate::models::{KitchenStatus, Order, OrderItem, OrderStatus, User};

const RECENT_CANCEL_WINDOW_SECONDS: i64 = 60;

#[derive(Serialize)]
pub struct KdsOrderItem {
    pub menu_name: String,
    pub qty: i32,
    pub notes: Option<String>,
}

#[derive(Serialize)]
pub struct KdsOrder {
    pub id: u64,
    pub order_code: String,
    pub table_number: String,
    pub kitchen_status: KitchenStatus,
    pub accepted_at: Timestamp,
    pub age_seconds: i64,
    pub items: Vec<KdsOrderItem>,
}

#[derive(Serialize)]
pub struct KdsCancelledNotice {
    pub id: u64,
    pub order_code: String,
    pub table_number: String,
    pub cancel_reason: Option<String>,
    pub cancelled_at: Option<Timestamp>,
}

#[derive(Serialize)]
pub struct KdsSnapshot {
    pub orders: Vec<KdsOrder>,
    pub recently_cancelled: Vec<KdsCancelledNotice>,
}

pub async fn list_kds() -> laravel::Result<KdsSnapshot> {
    let active_orders = Order::query()
        .with((Order::table, Order::items))
        .filter(
            Order::order_status.eq(OrderStatus::Accepted)
                & Order::kitchen_status.is_in([KitchenStatus::Pending, KitchenStatus::Cooking, KitchenStatus::Ready]),
        )
        .order_by(Order::accepted_at.asc())
        .order_by(Order::id.asc())
        .get()
        .await?;

    let since = laravel::now().minus(RECENT_CANCEL_WINDOW_SECONDS.seconds()).timestamp();
    let cancelled_orders = Order::query()
        .with(Order::table)
        .filter(
            Order::order_status.eq(OrderStatus::Cancelled)
                & Order::accepted_at.is_not_null()
                & Order::cancelled_at.ge(since),
        )
        .order_by(Order::cancelled_at.desc())
        .order_by(Order::id.desc())
        .get()
        .await?;

    let orders = active_orders.iter().map(build_kds_order).collect();
    let recently_cancelled = cancelled_orders
        .iter()
        .map(|order| KdsCancelledNotice {
            id: order.id,
            order_code: order.order_code.clone(),
            table_number: order.table.table_number.clone(),
            cancel_reason: order.cancel_reason.clone(),
            cancelled_at: order.cancelled_at,
        })
        .collect();

    Ok(KdsSnapshot {
        orders,
        recently_cancelled,
    })
}

pub async fn advance_order(
    order_id: u64,
    actor: &User,
    expected_from: Option<KitchenStatus>,
) -> laravel::Result<Result<KdsOrder, TransitionError>> {
    let Some(order) = Order::find(order_id).await? else {
        return Ok(Err(TransitionError::NotFound));
    };

    if order.order_status != OrderStatus::Accepted {
        return Ok(Err(TransitionError::Conflict(
            "Pesanan ini tidak lagi aktif di dapur.".to_owned(),
        )));
    }

    let current = order.kitchen_status;
    if let Some(expected) = expected_from
        && expected != current
    {
        return Ok(Err(TransitionError::Conflict(
            "Status pesanan sudah berubah. Layar akan diperbarui.".to_owned(),
        )));
    }

    let (current_str, next_str, is_served) = match current {
        KitchenStatus::Pending => ("pending", "cooking", false),
        KitchenStatus::Cooking => ("cooking", "ready", false),
        KitchenStatus::Ready => ("ready", "served", true),
        KitchenStatus::Served => {
            return Ok(Err(TransitionError::Conflict(
                "Pesanan ini sudah berstatus Sudah Diantar.".to_owned(),
            )));
        }
    };

    let now_ts = laravel::now().timestamp();
    let actor_id = actor.id;

    let advanced = db::transaction(async |tx| {
        let updated = if is_served {
            db::query!(
                tx,
                "UPDATE orders
                 SET kitchen_status = 'served',
                     served_at = {now_ts},
                     updated_at = {now_ts}
                 WHERE id = {order_id}
                   AND order_status = 'accepted'
                   AND kitchen_status = {current_str}"
            )
            .update()
            .await?
        } else {
            db::query!(
                tx,
                "UPDATE orders
                 SET kitchen_status = {next_str},
                     updated_at = {now_ts}
                 WHERE id = {order_id}
                   AND order_status = 'accepted'
                   AND kitchen_status = {current_str}"
            )
            .update()
            .await?
        };

        if updated == 0 {
            return Ok(false);
        }

        db::query!(
            tx,
            "INSERT INTO order_status_logs (order_id, field, from_value, to_value, actor_user_id, actor_type, created_at)
             VALUES ({order_id}, 'kitchen_status', {current_str}, {next_str}, {actor_id}, 'staff', {now_ts})"
        )
        .insert()
        .await?;

        Ok(true)
    })
    .await?;

    if !advanced {
        return Ok(Err(TransitionError::Conflict(
            "Status pesanan sudah berubah. Layar akan diperbarui.".to_owned(),
        )));
    }

    let reloaded = Order::query()
        .filter(Order::id.eq(order_id))
        .with((Order::table, Order::items))
        .first_or_fail()
        .await?;

    Ok(Ok(build_kds_order(&reloaded)))
}

fn build_kds_order(order: &Order) -> KdsOrder {
    let accepted_at = order.accepted_at.unwrap_or(order.created_at);
    let now_sec = laravel::now().timestamp().as_second();
    let age_seconds = (now_sec - accepted_at.as_second()).max(0);

    let items = order
        .items
        .iter()
        .map(|item: &OrderItem| KdsOrderItem {
            menu_name: item.menu_name.clone(),
            qty: item.qty,
            notes: item.notes.clone(),
        })
        .collect();

    KdsOrder {
        id: order.id,
        order_code: order.order_code.clone(),
        table_number: order.table.table_number.clone(),
        kitchen_status: order.kitchen_status,
        accepted_at,
        age_seconds,
        items,
    }
}
