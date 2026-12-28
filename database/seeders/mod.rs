use laravel::config::app::Environment;
use laravel::db::{self, seeder};
use laravel::model::create;
use laravel::str;

use crate::models::{DiningTable, Menu, User, UserRole};

#[seeder(default, without_events)]
pub async fn database() -> laravel::Result<()> {
    db::query!("INSERT INTO settings (id, tax_bp, service_bp) VALUES (1, 1000, 0) ON CONFLICT (id) DO NOTHING")
        .statement()
        .await?;

    seed_menus().await?;
    seed_tables().await?;

    if matches!(&laravel::config().app.env, Environment::Local | Environment::Testing) {
        seed_staff().await?;
    }

    Ok(())
}

async fn seed_staff() -> laravel::Result<()> {
    let staff = [
        ("Admin", "admin@example.com", UserRole::Admin),
        ("Kasir", "kasir@example.com", UserRole::Cashier),
        ("Dapur", "dapur@example.com", UserRole::Kitchen),
    ];

    for (name, email, role) in staff {
        create!(User::factory() { name: name, email: email, role: role }).await?;
    }

    Ok(())
}

async fn seed_tables() -> laravel::Result<()> {
    for number in 1..=6 {
        let table_number = format!("T{number:02}");
        let qr_token = str::random(43);

        create!(DiningTable {
            table_number: table_number,
            qr_token: qr_token
        })
        .await?;
    }

    Ok(())
}

async fn seed_menus() -> laravel::Result<()> {
    let menus = [
        ("Kopi Susu", "Kopi", 22_000, true),
        ("Americano", "Kopi", 18_000, true),
        ("Latte", "Kopi", 25_000, true),
        ("Teh Tarik", "Non-Kopi", 16_000, true),
        ("Coklat Panas", "Non-Kopi", 20_000, true),
        ("Jus Jeruk", "Non-Kopi", 18_000, true),
        ("Nasi Goreng", "Makanan", 28_000, true),
        ("Mie Goreng", "Makanan", 26_000, true),
        ("Ayam Bakar", "Makanan", 35_000, true),
        ("Kentang Goreng", "Makanan", 20_000, true),
        ("Roti Bakar", "Makanan", 18_000, true),
        ("Sop Buntut", "Makanan", 55_000, false),
    ];

    for (name, category, price, is_available) in menus {
        create!(Menu {
            name: name,
            category: category,
            price: price,
            is_available: is_available
        })
        .await?;
    }

    Ok(())
}
