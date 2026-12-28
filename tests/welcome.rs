use app::models::{User, UserRole};
use laravel::testing::prelude::*;

#[laravel::test]
async fn home_redirects_guests_to_login_and_staff_to_their_workspace(app: Application) -> laravel::Result<()> {
    app.get("/").await.assert_redirect_to("/login");

    let admin = User::factory().role(UserRole::Admin).create().await?;
    app.get("/").acting_as(&admin).await.assert_redirect_to("/admin");

    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    app.get("/").acting_as(&cashier).await.assert_redirect_to("/kasir");

    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    app.get("/").acting_as(&kitchen).await.assert_redirect_to("/dapur");

    Ok(())
}
