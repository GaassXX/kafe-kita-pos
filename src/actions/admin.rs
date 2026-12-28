use laravel::db;
use laravel::hash::Password;
use laravel::model::{create, update};
use laravel::str;
use laravel::time::Timestamp;
use serde::Serialize;

use crate::actions::{kasir, orders};
use crate::models::{DiningTable, Menu, User, UserRole};

#[derive(Serialize)]
pub struct AdminDashboard {
    pub menus_total: i64,
    pub menus_unavailable: i64,
    pub tables_total: i64,
    pub tables_active: i64,
    pub users_total: i64,
    pub users_active: i64,
    pub tax_bp: i32,
    pub service_bp: i32,
    pub today_sales_total: i64,
    pub today_sales_count: i64,
}

#[derive(Serialize)]
pub struct AdminMenu {
    pub id: u64,
    pub name: String,
    pub category: String,
    pub price: i32,
    pub image_url: Option<String>,
    pub is_available: bool,
    pub has_orders: bool,
}

#[derive(Serialize)]
pub struct AdminTable {
    pub id: u64,
    pub table_number: String,
    pub qr_token: String,
    pub order_url: String,
    pub is_active: bool,
    pub created_at: Timestamp,
}

#[derive(Serialize)]
pub struct AdminSettings {
    pub tax_bp: i32,
    pub service_bp: i32,
    pub updated_at: Option<Timestamp>,
    pub updated_by_name: Option<String>,
}

#[derive(Serialize)]
pub struct AdminUser {
    pub id: u64,
    pub name: String,
    pub email: String,
    pub role: UserRole,
    pub is_active: bool,
    pub created_at: Timestamp,
}

pub struct SaveMenuInput {
    pub name: String,
    pub category: String,
    pub price: i32,
    pub image_url: Option<String>,
    pub is_available: bool,
}

pub struct SaveTableInput {
    pub table_number: String,
    pub is_active: bool,
}

pub struct CreateUserInput {
    pub name: String,
    pub email: String,
    pub password: Password,
    pub role: UserRole,
    pub is_active: bool,
}

pub struct UpdateUserInput {
    pub name: String,
    pub email: String,
    pub password: Option<Password>,
    pub role: UserRole,
    pub is_active: bool,
}

pub enum AdminError {
    NotFound,
    Conflict(String),
    InvalidInput { field: &'static str, message: String },
}

#[derive(db::FromRow)]
struct DashboardRow {
    menus_total: i64,
    menus_unavailable: i64,
    tables_total: i64,
    tables_active: i64,
    users_total: i64,
    users_active: i64,
    today_sales_total: i64,
    today_sales_count: i64,
}

#[derive(db::FromRow)]
struct AdminMenuRow {
    id: i64,
    name: String,
    category: String,
    price: i32,
    image_url: Option<String>,
    is_available: bool,
    has_orders: bool,
}

#[derive(db::FromRow)]
struct SettingsRow {
    tax_bp: i32,
    service_bp: i32,
    updated_at: Timestamp,
    updated_by_name: Option<String>,
}

pub async fn dashboard() -> laravel::Result<AdminDashboard> {
    let today = kasir::today_business_date()?;
    let counts = db::query!(
        "SELECT
            (SELECT COUNT(*) FROM menus) AS menus_total,
            (SELECT COUNT(*) FROM menus WHERE is_available = false) AS menus_unavailable,
            (SELECT COUNT(*) FROM tables) AS tables_total,
            (SELECT COUNT(*) FROM tables WHERE is_active = true) AS tables_active,
            (SELECT COUNT(*) FROM users) AS users_total,
            (SELECT COUNT(*) FROM users WHERE is_active = true) AS users_active,
            (SELECT COALESCE(SUM(total_amount), 0)::bigint FROM orders WHERE payment_status = 'paid' AND business_date = {today}) AS today_sales_total,
            (SELECT COUNT(*) FROM orders WHERE payment_status = 'paid' AND business_date = {today}) AS today_sales_count"
    )
    .select_one_as::<DashboardRow>()
    .await?
    .unwrap_or(DashboardRow {
        menus_total: 0,
        menus_unavailable: 0,
        tables_total: 0,
        tables_active: 0,
        users_total: 0,
        users_active: 0,
        today_sales_total: 0,
        today_sales_count: 0,
    });

    let (tax_bp, service_bp) = orders::load_settings().await?;

    Ok(AdminDashboard {
        menus_total: counts.menus_total,
        menus_unavailable: counts.menus_unavailable,
        tables_total: counts.tables_total,
        tables_active: counts.tables_active,
        users_total: counts.users_total,
        users_active: counts.users_active,
        tax_bp,
        service_bp,
        today_sales_total: counts.today_sales_total,
        today_sales_count: counts.today_sales_count,
    })
}

pub async fn list_menus() -> laravel::Result<Vec<AdminMenu>> {
    let rows = db::query!(
        "SELECT
            m.id,
            m.name,
            m.category,
            m.price,
            m.image_url,
            m.is_available,
            EXISTS (SELECT 1 FROM order_items oi WHERE oi.menu_id = m.id) AS has_orders
         FROM menus m
         ORDER BY m.category ASC, m.name ASC, m.id ASC"
    )
    .select_as::<AdminMenuRow>()
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| AdminMenu {
            id: row.id as u64,
            name: row.name,
            category: row.category,
            price: row.price,
            image_url: row.image_url,
            is_available: row.is_available,
            has_orders: row.has_orders,
        })
        .collect())
}

pub async fn create_menu(input: SaveMenuInput) -> laravel::Result<AdminMenu> {
    let menu = create!(Menu {
        name: input.name.trim(),
        category: input.category.trim(),
        price: input.price,
        image_url: normalize_optional(input.image_url),
        is_available: input.is_available,
    })
    .await?;

    Ok(AdminMenu {
        id: menu.id,
        name: menu.name,
        category: menu.category,
        price: menu.price,
        image_url: menu.image_url,
        is_available: menu.is_available,
        has_orders: false,
    })
}

pub async fn update_menu(menu_id: u64, input: SaveMenuInput) -> laravel::Result<Result<AdminMenu, AdminError>> {
    let Some(mut menu) = Menu::find(menu_id).await? else {
        return Ok(Err(AdminError::NotFound));
    };

    let name = input.name.trim().to_owned();
    let category = input.category.trim().to_owned();
    let image_url = normalize_optional(input.image_url);

    update!(menu {
        name: &name,
        category: &category,
        price: input.price,
        image_url: image_url,
        is_available: input.is_available,
    })
    .await?;

    let has_orders = db::query!("SELECT EXISTS (SELECT 1 FROM order_items WHERE menu_id = {menu_id})")
        .scalar::<bool>()
        .await?
        .unwrap_or(false);

    Ok(Ok(AdminMenu {
        id: menu.id,
        name: menu.name,
        category: menu.category,
        price: menu.price,
        image_url: menu.image_url,
        is_available: menu.is_available,
        has_orders,
    }))
}

pub async fn delete_menu(menu_id: u64) -> laravel::Result<Result<(), AdminError>> {
    let Some(menu) = Menu::find(menu_id).await? else {
        return Ok(Err(AdminError::NotFound));
    };

    match menu.delete().await {
        Ok(_) => Ok(Ok(())),
        Err(err) if db::is_foreign_key_violation(&err) => Ok(Err(AdminError::Conflict(
            "Menu ini sudah pernah dipesan sehingga tidak dapat dihapus permanen. Ubah status menjadi Habis sebagai gantinya.".to_owned(),
        ))),
        Err(err) => Err(err),
    }
}

pub async fn list_tables() -> laravel::Result<Vec<AdminTable>> {
    let tables = DiningTable::query()
        .order_by(DiningTable::table_number.asc())
        .order_by(DiningTable::id.asc())
        .get()
        .await?;

    Ok(tables.into_iter().map(build_admin_table).collect())
}

pub async fn create_table(input: SaveTableInput) -> laravel::Result<Result<AdminTable, AdminError>> {
    let table_number = input.table_number.trim().to_owned();
    let qr_token = str::random(43);

    match create!(DiningTable {
        table_number: &table_number,
        qr_token: &qr_token,
        is_active: input.is_active,
    })
    .await
    {
        Ok(table) => Ok(Ok(build_admin_table(table))),
        Err(err) if db::is_unique_violation(&err) => Ok(Err(AdminError::InvalidInput {
            field: "table_number",
            message: "Nomor meja sudah digunakan.".to_owned(),
        })),
        Err(err) => Err(err),
    }
}

pub async fn update_table(table_id: u64, input: SaveTableInput) -> laravel::Result<Result<AdminTable, AdminError>> {
    let Some(mut table) = DiningTable::find(table_id).await? else {
        return Ok(Err(AdminError::NotFound));
    };

    let table_number = input.table_number.trim().to_owned();
    match update!(table {
        table_number: &table_number,
        is_active: input.is_active,
    })
    .await
    {
        Ok(()) => Ok(Ok(build_admin_table(table))),
        Err(err) if db::is_unique_violation(&err) => Ok(Err(AdminError::InvalidInput {
            field: "table_number",
            message: "Nomor meja sudah digunakan.".to_owned(),
        })),
        Err(err) => Err(err),
    }
}

pub async fn delete_table(table_id: u64) -> laravel::Result<Result<(), AdminError>> {
    let Some(table) = DiningTable::find(table_id).await? else {
        return Ok(Err(AdminError::NotFound));
    };

    match table.delete().await {
        Ok(_) => Ok(Ok(())),
        Err(err) if db::is_foreign_key_violation(&err) => Ok(Err(AdminError::Conflict(
            "Meja ini sudah memiliki riwayat pesanan sehingga tidak dapat dihapus. Nonaktifkan meja sebagai gantinya."
                .to_owned(),
        ))),
        Err(err) => Err(err),
    }
}

pub async fn regenerate_table_qr(table_id: u64) -> laravel::Result<Result<AdminTable, AdminError>> {
    let Some(mut table) = DiningTable::find(table_id).await? else {
        return Ok(Err(AdminError::NotFound));
    };

    let new_token = str::random(43);
    update!(table { qr_token: &new_token }).await?;

    Ok(Ok(build_admin_table(table)))
}

pub async fn get_settings() -> laravel::Result<AdminSettings> {
    let row = db::query!(
        "SELECT s.tax_bp, s.service_bp, s.updated_at, u.name AS updated_by_name
         FROM settings s
         LEFT JOIN users u ON u.id = s.updated_by
         WHERE s.id = 1"
    )
    .select_one_as::<SettingsRow>()
    .await?;

    Ok(match row {
        Some(row) => AdminSettings {
            tax_bp: row.tax_bp,
            service_bp: row.service_bp,
            updated_at: Some(row.updated_at),
            updated_by_name: row.updated_by_name,
        },
        None => AdminSettings {
            tax_bp: orders::DEFAULT_TAX_BP,
            service_bp: 0,
            updated_at: None,
            updated_by_name: None,
        },
    })
}

pub async fn update_settings(tax_bp: i32, service_bp: i32, actor: &User) -> laravel::Result<AdminSettings> {
    let now_ts = laravel::now().timestamp();
    let actor_id = actor.id;

    db::query!(
        "INSERT INTO settings (id, tax_bp, service_bp, updated_by, updated_at)
         VALUES (1, {tax_bp}, {service_bp}, {actor_id}, {now_ts})
         ON CONFLICT (id) DO UPDATE
         SET tax_bp = {tax_bp},
             service_bp = {service_bp},
             updated_by = {actor_id},
             updated_at = {now_ts}"
    )
    .statement()
    .await?;

    get_settings().await
}

pub async fn list_users() -> laravel::Result<Vec<AdminUser>> {
    let users = User::query().order_by(User::id.asc()).get().await?;

    Ok(users.into_iter().map(build_admin_user).collect())
}

pub async fn create_user(input: CreateUserInput) -> laravel::Result<Result<AdminUser, AdminError>> {
    let name = input.name.trim().to_owned();
    let email = input.email.trim().to_lowercase();

    match create!(User {
        name: &name,
        email: &email,
        password: &input.password,
        role: input.role,
        is_active: input.is_active,
    })
    .await
    {
        Ok(user) => Ok(Ok(build_admin_user(user))),
        Err(err) if db::is_unique_violation(&err) => Ok(Err(AdminError::InvalidInput {
            field: "email",
            message: "Email sudah terdaftar.".to_owned(),
        })),
        Err(err) => Err(err),
    }
}

pub async fn update_user(
    target_id: u64,
    actor: &User,
    input: UpdateUserInput,
) -> laravel::Result<Result<AdminUser, AdminError>> {
    let Some(mut user) = User::find(target_id).await? else {
        return Ok(Err(AdminError::NotFound));
    };

    if target_id == actor.id {
        if !input.is_active {
            return Ok(Err(AdminError::InvalidInput {
                field: "is_active",
                message: "Anda tidak dapat menonaktifkan akun sendiri.".to_owned(),
            }));
        }
        if input.role != UserRole::Admin {
            return Ok(Err(AdminError::InvalidInput {
                field: "role",
                message: "Anda tidak dapat menurunkan peran akun sendiri dari Admin.".to_owned(),
            }));
        }
    }

    let name = input.name.trim().to_owned();
    let email = input.email.trim().to_lowercase();

    let result = match input.password {
        Some(password) => {
            update!(user {
                name: &name,
                email: &email,
                password: &password,
                role: input.role,
                is_active: input.is_active,
            })
            .await
        }
        None => {
            update!(user {
                name: &name,
                email: &email,
                role: input.role,
                is_active: input.is_active,
            })
            .await
        }
    };

    match result {
        Ok(()) => Ok(Ok(build_admin_user(user))),
        Err(err) if db::is_unique_violation(&err) => Ok(Err(AdminError::InvalidInput {
            field: "email",
            message: "Email sudah digunakan akun lain.".to_owned(),
        })),
        Err(err) => Err(err),
    }
}

fn normalize_optional(value: Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

fn build_admin_table(table: DiningTable) -> AdminTable {
    let order_url = laravel::url::to(&format!("/order/{}", table.qr_token));

    AdminTable {
        id: table.id,
        table_number: table.table_number,
        qr_token: table.qr_token,
        order_url,
        is_active: table.is_active,
        created_at: table.created_at,
    }
}

fn build_admin_user(user: User) -> AdminUser {
    AdminUser {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
        created_at: user.created_at,
    }
}
