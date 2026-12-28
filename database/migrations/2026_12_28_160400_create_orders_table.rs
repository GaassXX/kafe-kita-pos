use laravel::db::{self, Transaction};

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("orders", |table| {
            table.id();
            table.foreign_id("table_id").references("tables").restrict_on_delete();
            table.date("business_date").default(db::raw!("(now() AT TIME ZONE 'Asia/Jakarta')::date"));
            table.integer("daily_seq");
            table.string("order_code").length(20);
            table.string("status_token").length(64).unique();
            table.string("idempotency_key").length(64).nullable();

            table.integer("subtotal_amount");
            table.integer("tax_bp");
            table.integer("tax_amount");
            table.integer("service_bp").default(0);
            table.integer("service_amount").default(0);
            table.integer("total_amount");

            table.string("order_status").length(20).default("waiting");
            table.string("payment_status").length(20).default("unpaid");
            table.string("kitchen_status").length(20).default("pending");

            table.string("payment_method").length(20).nullable();
            table.integer("cash_received").nullable();
            table.timestamp_tz("paid_at").nullable();
            table.foreign_id("paid_by").nullable().references("users").restrict_on_delete();
            table.timestamp_tz("accepted_at").nullable();
            table.timestamp_tz("served_at").nullable();

            table.timestamp_tz("cancelled_at").nullable();
            table.string("cancel_type").length(20).nullable();
            table.text("cancel_reason").nullable();
            table.foreign_id("cancelled_by").nullable().references("users").restrict_on_delete();

            table.integer("refund_amount").nullable();
            table.string("refund_method").length(20).nullable();
            table.timestamp_tz("refunded_at").nullable();
            table.foreign_id("refunded_by").nullable().references("users").restrict_on_delete();

            table.timestamp_tz("created_at");
            table.timestamp_tz("updated_at");

            table.index("order_status");
            table.index("kitchen_status");
            table.index("table_id");
            table.index("created_at");
            table.index("business_date");
        })
        .await?;

    tx.query(
        "
        ALTER TABLE orders
            ADD CONSTRAINT orders_order_status_check CHECK (order_status IN ('waiting', 'accepted', 'cancelled')),
            ADD CONSTRAINT orders_payment_status_check CHECK (payment_status IN ('unpaid', 'paid')),
            ADD CONSTRAINT orders_kitchen_status_check CHECK (kitchen_status IN ('pending', 'cooking', 'ready', 'served')),
            ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cash', 'qris')),
            ADD CONSTRAINT orders_cancel_type_check CHECK (cancel_type IN ('customer', 'cashier', 'expired', 'rejected')),
            ADD CONSTRAINT orders_refund_method_check CHECK (refund_method IN ('cash', 'qris')),
            ADD CONSTRAINT orders_amounts_check CHECK (
                subtotal_amount >= 0 AND tax_bp >= 0 AND tax_amount >= 0
                AND service_bp >= 0 AND service_amount >= 0 AND total_amount >= 0
            ),
            ADD CONSTRAINT orders_total_check CHECK (total_amount = subtotal_amount + tax_amount + service_amount),
            ADD CONSTRAINT orders_accepted_is_paid_check CHECK (order_status <> 'accepted' OR payment_status = 'paid'),
            ADD CONSTRAINT orders_kitchen_progress_check CHECK (kitchen_status = 'pending' OR accepted_at IS NOT NULL),
            ADD CONSTRAINT orders_refund_complete_check CHECK (
                (refund_amount IS NULL AND refund_method IS NULL AND refunded_at IS NULL AND refunded_by IS NULL)
                OR (
                    refund_amount IS NOT NULL AND refund_method IS NOT NULL
                    AND refunded_at IS NOT NULL AND refunded_by IS NOT NULL
                    AND refund_amount BETWEEN 1 AND total_amount
                    AND payment_status = 'paid' AND order_status = 'cancelled'
                )
            ),
            ADD CONSTRAINT orders_paid_cancelled_refunded_check CHECK (
                NOT (payment_status = 'paid' AND order_status = 'cancelled')
                OR (refund_amount IS NOT NULL AND cancel_reason IS NOT NULL)
            ),
            ADD CONSTRAINT orders_cancel_reason_check CHECK (
                order_status <> 'cancelled' OR cancel_reason IS NOT NULL OR cancel_type IN ('customer', 'expired')
            )
        ",
    )
    .statement()
    .await?;

    tx.query(
        "
        CREATE UNIQUE INDEX orders_business_date_order_code_unique ON orders (business_date, order_code);
        CREATE UNIQUE INDEX orders_business_date_daily_seq_unique ON orders (business_date, daily_seq);
        CREATE UNIQUE INDEX orders_table_id_idempotency_key_unique ON orders (table_id, idempotency_key)
            WHERE idempotency_key IS NOT NULL;
        CREATE INDEX orders_kds_index ON orders (created_at)
            WHERE order_status = 'accepted' AND kitchen_status IN ('pending', 'cooking', 'ready');
        CREATE INDEX orders_waiting_index ON orders (created_at) WHERE order_status = 'waiting';
        CREATE INDEX orders_refund_date_index
            ON orders (((refunded_at AT TIME ZONE 'Asia/Jakarta')::date)) WHERE refunded_at IS NOT NULL
        ",
    )
    .unprepared()
    .await?;

    Ok(())
}
