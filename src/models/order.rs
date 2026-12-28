use laravel::auth::policy;
use laravel::model::{BelongsTo, Faker, HasMany, IntoCreate, create, factory, model};
use laravel::prelude::*;
use laravel::time::{Timestamp, civil::Date};
use serde::{Deserialize, Serialize};

use crate::models::{DiningTable, OrderItem, OrderStatusLog, User, UserRole};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum OrderStatus {
    Waiting,
    Accepted,
    Cancelled,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum PaymentStatus {
    Unpaid,
    Paid,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum KitchenStatus {
    Pending,
    Cooking,
    Ready,
    Served,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum PaymentMethod {
    Cash,
    Qris,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum CancelType {
    Customer,
    Cashier,
    Expired,
    Rejected,
}

#[model]
pub struct Order {
    pub id: u64,
    pub table_id: u64,
    #[default]
    pub business_date: Date,
    pub daily_seq: i32,
    pub order_code: String,
    pub status_token: String,
    pub idempotency_key: Option<String>,

    pub subtotal_amount: i32,
    pub tax_bp: i32,
    pub tax_amount: i32,
    #[default]
    pub service_bp: i32,
    #[default]
    pub service_amount: i32,
    pub total_amount: i32,

    #[default]
    pub order_status: OrderStatus,
    #[default]
    pub payment_status: PaymentStatus,
    #[default]
    pub kitchen_status: KitchenStatus,

    pub payment_method: Option<PaymentMethod>,
    pub cash_received: Option<i32>,
    pub paid_at: Option<Timestamp>,
    pub paid_by: Option<u64>,
    pub accepted_at: Option<Timestamp>,
    pub served_at: Option<Timestamp>,

    pub cancelled_at: Option<Timestamp>,
    pub cancel_type: Option<CancelType>,
    pub cancel_reason: Option<String>,
    pub cancelled_by: Option<u64>,

    pub refund_amount: Option<i32>,
    pub refund_method: Option<PaymentMethod>,
    pub refunded_at: Option<Timestamp>,
    pub refunded_by: Option<u64>,

    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[belongs_to]
    pub table: BelongsTo<DiningTable>,
    #[has_many]
    pub items: HasMany<OrderItem>,
    #[has_many]
    pub status_logs: HasMany<OrderStatusLog>,
}

pub struct OrderPolicy;

#[policy]
impl OrderPolicy {
    pub fn accept(user: &User) -> bool {
        Self::is_cashier_or_admin(user)
    }

    pub fn reject(user: &User) -> bool {
        Self::is_cashier_or_admin(user)
    }

    pub fn serve(user: &User) -> bool {
        Self::is_cashier_or_admin(user)
    }

    pub fn advance_kitchen(user: &User) -> bool {
        user.is_active && matches!(user.role, UserRole::Kitchen | UserRole::Admin)
    }

    pub fn void(user: &User, order: &Order) -> bool {
        if !user.is_active {
            return false;
        }

        match user.role {
            UserRole::Admin => true,
            UserRole::Cashier => order.kitchen_status != KitchenStatus::Served,
            UserRole::Kitchen => false,
        }
    }

    pub fn view_history(user: &User) -> bool {
        Self::is_cashier_or_admin(user)
    }
}

impl OrderPolicy {
    fn is_cashier_or_admin(user: &User) -> bool {
        user.is_active && matches!(user.role, UserRole::Cashier | UserRole::Admin)
    }
}

#[factory(Order)]
pub struct OrderFactory;

impl OrderFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<Order> {
        let seq: i32 = fake.unique().number(1..=900_000);
        let subtotal = fake.number(1..=20) * 10_000;
        let tax = subtotal / 10;

        create!(Order {
            table: DiningTable::factory(),
            daily_seq: seq,
            order_code: format!("A-{seq:03}"),
            status_token: fake.unique().alphanumeric(43),
            idempotency_key: None::<String>,
            subtotal_amount: subtotal,
            tax_bp: 1000,
            tax_amount: tax,
            total_amount: subtotal + tax,
            payment_method: None::<PaymentMethod>,
            cash_received: None::<i32>,
            paid_at: None::<Timestamp>,
            paid_by: None::<u64>,
            accepted_at: None::<Timestamp>,
            served_at: None::<Timestamp>,
            cancelled_at: None::<Timestamp>,
            cancel_type: None::<CancelType>,
            cancel_reason: None::<String>,
            cancelled_by: None::<u64>,
            refund_amount: None::<i32>,
            refund_method: None::<PaymentMethod>,
            refunded_at: None::<Timestamp>,
            refunded_by: None::<u64>,
        })
    }

    pub fn accepted(self) -> Self {
        self.state(|order, _| {
            order
                .order_status(OrderStatus::Accepted)
                .payment_status(PaymentStatus::Paid)
                .payment_method(PaymentMethod::Cash)
                .paid_at(laravel::now())
                .accepted_at(laravel::now())
        })
    }

    pub fn cooking(self) -> Self {
        self.accepted()
            .state(|order, _| order.kitchen_status(KitchenStatus::Cooking))
    }

    pub fn ready(self) -> Self {
        self.accepted()
            .state(|order, _| order.kitchen_status(KitchenStatus::Ready))
    }

    pub fn cancelled_by_customer(self) -> Self {
        self.state(|order, _| {
            order
                .order_status(OrderStatus::Cancelled)
                .cancel_type(CancelType::Customer)
                .cancelled_at(laravel::now())
        })
    }
}
