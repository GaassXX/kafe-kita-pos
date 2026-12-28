use laravel::model::{Faker, HasMany, IntoCreate, create, factory, model};
use laravel::time::Timestamp;

use crate::models::Order;

#[model(table = "tables")]
pub struct DiningTable {
    pub id: u64,
    pub table_number: String,
    pub qr_token: String,
    #[default]
    pub is_active: bool,
    #[default]
    pub created_at: Timestamp,

    #[has_many(foreign_key = "table_id")]
    pub orders: HasMany<Order>,
}

#[factory(DiningTable)]
pub struct DiningTableFactory;

impl DiningTableFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<DiningTable> {
        create!(DiningTable {
            table_number: fake.unique().alphanumeric(8),
            qr_token: fake.unique().alphanumeric(43),
        })
    }

    pub fn inactive(self) -> Self {
        self.state(|table, _| table.is_active(false))
    }
}
