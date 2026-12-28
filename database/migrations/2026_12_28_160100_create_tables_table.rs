use laravel::db::{self, Transaction};

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("tables", |table| {
            table.id();
            table.string("table_number").length(20).unique();
            table.string("qr_token").length(64).unique();
            table.boolean("is_active").default(true);
            table.timestamp_tz("created_at").default(db::raw!("now()"));
        })
        .await
}
