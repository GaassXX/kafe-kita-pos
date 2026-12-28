use laravel::db::{Transaction, col};

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("menus", |table| {
            table.id();
            table.string("name").length(150);
            table.string("category").length(80);
            table.integer("price");
            table.text("image_url").nullable();
            table.boolean("is_available").default(true);
            table.timestamp_tz("created_at");
            table.timestamp_tz("updated_at");

            table.check("menus_price_check", col("price").ge(0));
            table.index(["category", "is_available"]);
        })
        .await
}
