use laravel::model::{BelongsTo, Faker, IntoCreate, create, factory, model};

use crate::models::{Menu, Order};

#[model]
pub struct OrderItem {
    pub id: u64,
    pub order_id: u64,
    pub menu_id: u64,
    pub menu_name: String,
    pub unit_price: i32,
    pub qty: i32,
    pub notes: Option<String>,

    #[belongs_to]
    pub order: BelongsTo<Order>,
    #[belongs_to]
    pub menu: BelongsTo<Menu>,
}

#[factory(OrderItem)]
pub struct OrderItemFactory;

impl OrderItemFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<OrderItem> {
        create!(OrderItem {
            order: Order::factory(),
            menu: Menu::factory(),
            menu_name: fake.words(2),
            unit_price: fake.number(10..=60) * 1000,
            qty: fake.number(1..=3),
            notes: None::<String>,
        })
    }
}
