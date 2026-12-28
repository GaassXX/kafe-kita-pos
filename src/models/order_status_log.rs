use laravel::model::{BelongsTo, model};
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};

use crate::models::Order;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum StatusField {
    OrderStatus,
    PaymentStatus,
    KitchenStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum ActorType {
    Customer,
    Staff,
    System,
}

#[model]
pub struct OrderStatusLog {
    pub id: u64,
    pub order_id: u64,
    pub field: StatusField,
    pub from_value: Option<String>,
    pub to_value: String,
    pub actor_user_id: Option<u64>,
    pub actor_type: ActorType,
    pub reason: Option<String>,
    pub event: Option<String>,
    pub meta: Option<serde_json::Value>,
    #[default]
    pub created_at: Timestamp,

    #[belongs_to]
    pub order: BelongsTo<Order>,
}
