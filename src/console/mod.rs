mod inspire;

use laravel::schedule::{self, Schedule};

use crate::actions;

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.command("inspire").hourly();
    schedule.call(expire_waiting_orders).every_minute();
}

async fn expire_waiting_orders() -> laravel::Result<()> {
    actions::orders::expire_waiting_orders().await?;
    Ok(())
}
