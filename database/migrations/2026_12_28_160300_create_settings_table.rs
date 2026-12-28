use laravel::db::{self, Transaction, col};

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("settings", |table| {
            table.id();
            table.integer("tax_bp").default(0);
            table.integer("service_bp").default(0);
            table.foreign_id("updated_by").nullable().references("users").null_on_delete();
            table.timestamp_tz("updated_at").default(db::raw!("now()"));

            table.check("settings_single_row_check", col("id").eq(1));
            table.check("settings_tax_bp_check", col("tax_bp").ge(0) & col("tax_bp").le(10000));
            table.check("settings_service_bp_check", col("service_bp").ge(0) & col("service_bp").le(10000));
        })
        .await
}
