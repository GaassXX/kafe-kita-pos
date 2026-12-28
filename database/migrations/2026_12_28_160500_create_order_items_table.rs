use laravel::db::{Transaction, col};

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("order_items", |table| {
            table.id();
            table.foreign_id("order_id").constrained().cascade_on_delete();
            table.foreign_id("menu_id").constrained().restrict_on_delete();
            table.string("menu_name").length(150);
            table.integer("unit_price");
            table.integer("qty");
            table.string("notes").length(255).nullable();

            table.check("order_items_qty_check", col("qty").gt(0));
            table.check("order_items_unit_price_check", col("unit_price").ge(0));
            table.index("order_id");
        })
        .await
}
