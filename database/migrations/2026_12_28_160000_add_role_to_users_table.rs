use laravel::db::Transaction;

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("users", |table| {
            table.string("role").length(20).default("cashier");
            table.boolean("is_active").default(true);
        })
        .await?;

    tx.query("ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('cashier', 'kitchen', 'admin'))")
        .statement()
        .await?;

    Ok(())
}
