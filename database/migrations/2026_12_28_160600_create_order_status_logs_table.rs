use laravel::db::{self, Transaction};

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("order_status_logs", |table| {
            table.id();
            table.foreign_id("order_id").constrained().cascade_on_delete();
            table.string("field").length(20);
            table.string("from_value").length(20).nullable();
            table.string("to_value").length(20);
            table.foreign_id("actor_user_id").nullable().references("users").restrict_on_delete();
            table.string("actor_type").length(20);
            table.text("reason").nullable();
            table.string("event").length(60).nullable();
            table.jsonb("meta").nullable();
            table.timestamp_tz("created_at").default(db::raw!("now()"));

            table.index(["order_id", "created_at"]);
        })
        .await?;

    tx.query(
        "
        ALTER TABLE order_status_logs
            ADD CONSTRAINT order_status_logs_field_check CHECK (field IN ('order_status', 'payment_status', 'kitchen_status')),
            ADD CONSTRAINT order_status_logs_actor_type_check CHECK (actor_type IN ('customer', 'staff', 'system'))
        ",
    )
    .statement()
    .await?;

    Ok(())
}
