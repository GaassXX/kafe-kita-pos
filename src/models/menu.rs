use laravel::auth::policy;
use laravel::model::{Faker, IntoCreate, create, factory, model};
use laravel::time::Timestamp;

use crate::models::{User, UserRole};

#[model]
pub struct Menu {
    pub id: u64,
    pub name: String,
    pub category: String,
    pub price: i32,
    pub image_url: Option<String>,
    #[default]
    pub is_available: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

pub struct MenuPolicy;

#[policy]
impl MenuPolicy {
    pub fn toggle_availability(user: &User) -> bool {
        user.is_active && matches!(user.role, UserRole::Cashier | UserRole::Admin)
    }

    pub fn manage(user: &User) -> bool {
        user.is_active && user.role == UserRole::Admin
    }
}

#[factory(Menu)]
pub struct MenuFactory;

impl MenuFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<Menu> {
        create!(Menu {
            name: fake.words(2),
            category: *fake.pick(&["Kopi", "Makanan", "Camilan"]),
            price: fake.number(10..=60) * 1000,
            image_url: None::<String>,
        })
    }

    pub fn unavailable(self) -> Self {
        self.state(|menu, _| menu.is_available(false))
    }
}
