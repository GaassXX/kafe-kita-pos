use app::models::{KitchenStatus, MenuPolicy, Order, OrderPolicy, User, UserRole};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::testing::prelude::*;

#[laravel::test]
async fn guests_are_redirected_to_login_from_staff_areas(app: Application) {
    app.get("/kasir").await.assert_redirect_to("/login");
    app.get("/dapur").await.assert_redirect_to("/login");
    app.get("/admin").await.assert_redirect_to("/login");

    app.get("/kasir")
        .header("accept", "application/json")
        .await
        .assert_unauthorized();
    app.get("/dapur")
        .header("accept", "application/json")
        .await
        .assert_unauthorized();
    app.get("/admin")
        .header("accept", "application/json")
        .await
        .assert_unauthorized();
}

#[laravel::test]
async fn login_page_renders_for_guests(app: Application) {
    app.get("/login").await.assert_ok();
}

#[laravel::test]
async fn staff_are_redirected_to_their_role_home_after_login(app: Application) -> laravel::Result<()> {
    let cashier = create!(User::factory() {
        email: "kasir@example.com",
        role: UserRole::Cashier,
    })
    .await?;
    let kitchen = create!(User::factory() {
        email: "dapur@example.com",
        role: UserRole::Kitchen,
    })
    .await?;
    let admin = create!(User::factory() {
        email: "admin@example.com",
        role: UserRole::Admin,
    })
    .await?;

    app.post("/login")
        .form([("email", "kasir@example.com"), ("password", "password")])
        .await
        .assert_redirect_to("/kasir")
        .assert_authenticated_as(&cashier);

    app.post("/login")
        .form([("email", "dapur@example.com"), ("password", "password")])
        .await
        .assert_redirect_to("/dapur")
        .assert_authenticated_as(&kitchen);

    app.post("/login")
        .form([("email", "ADMIN@EXAMPLE.COM"), ("password", "password")])
        .await
        .assert_redirect_to("/admin")
        .assert_authenticated_as(&admin);

    Ok(())
}

#[laravel::test]
async fn login_redirects_to_intended_url_when_present(app: Application) -> laravel::Result<()> {
    let admin = create!(User::factory() {
        email: "admin@example.com",
        role: UserRole::Admin,
    })
    .await?;

    let denied = app.get("/kasir").await;
    denied.assert_redirect_to("/login");

    app.post("/login")
        .with_cookies_from(&denied)
        .form([("email", admin.email.as_str()), ("password", "password")])
        .await
        .assert_redirect_to("/kasir")
        .assert_authenticated_as(&admin);

    Ok(())
}

#[laravel::test]
async fn login_fails_with_invalid_password(app: Application) -> laravel::Result<()> {
    let user = create!(User::factory() {
        email: "kasir@example.com",
        role: UserRole::Cashier,
    })
    .await?;

    app.post("/login")
        .form([("email", user.email.as_str()), ("password", "wrong-password")])
        .await
        .assert_invalid(&["email"])
        .assert_guest();

    Ok(())
}

#[laravel::test]
async fn inactive_staff_cannot_log_in(app: Application) -> laravel::Result<()> {
    let user = create!(User::factory().inactive() {
        email: "nonaktif@example.com",
        role: UserRole::Cashier,
    })
    .await?;

    app.post("/login")
        .form([("email", user.email.as_str()), ("password", "password")])
        .await
        .assert_invalid(&["email"])
        .assert_guest();

    Ok(())
}

#[laravel::test]
async fn staff_deactivated_after_login_are_logged_out_and_blocked(app: Application) -> laravel::Result<()> {
    let mut user = create!(User::factory() {
        email: "kasir@example.com",
        role: UserRole::Cashier,
    })
    .await?;

    let login = app
        .post("/login")
        .form([("email", user.email.as_str()), ("password", "password")])
        .await;
    login.assert_redirect_to("/kasir");

    update!(user { is_active: false }).await?;

    app.get("/kasir")
        .with_cookies_from(&login)
        .await
        .assert_redirect_to("/login")
        .assert_guest();

    app.get("/kasir")
        .acting_as(&user)
        .header("accept", "application/json")
        .await
        .assert_unauthorized();

    Ok(())
}

#[laravel::test]
async fn repeated_failed_logins_are_throttled(app: Application) -> laravel::Result<()> {
    let user = create!(User::factory() {
        email: "kasir@example.com",
        role: UserRole::Cashier,
    })
    .await?;

    for _ in 0..5 {
        app.post("/login")
            .json(json!({ "email": user.email, "password": "wrong" }))
            .await
            .assert_unprocessable();
    }

    app.post("/login")
        .json(json!({ "email": user.email, "password": "wrong" }))
        .await
        .assert_too_many_requests();

    Ok(())
}

#[laravel::test]
async fn logout_clears_the_session(app: Application) -> laravel::Result<()> {
    let user = User::factory().role(UserRole::Cashier).create().await?;

    let logged_in = app
        .post("/login")
        .form([("email", user.email.as_str()), ("password", "password")])
        .await;
    logged_in.assert_redirect_to("/kasir");

    let logged_out = app.post("/logout").with_cookies_from(&logged_in).await;
    logged_out.assert_redirect_to("/login").assert_guest();

    app.get("/kasir")
        .with_cookies_from(&logged_out)
        .await
        .assert_redirect_to("/login");

    Ok(())
}

#[laravel::test]
async fn authenticated_staff_are_redirected_away_from_login(app: Application) -> laravel::Result<()> {
    let user = User::factory().role(UserRole::Cashier).create().await?;

    app.get("/login").acting_as(&user).await.assert_redirect_to("/");

    Ok(())
}

#[laravel::test]
async fn role_matrix_is_enforced_across_staff_routes(app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let admin = User::factory().role(UserRole::Admin).create().await?;

    app.get("/kasir").acting_as(&cashier).await.assert_ok();
    app.get("/dapur").acting_as(&cashier).await.assert_forbidden();
    app.get("/admin").acting_as(&cashier).await.assert_forbidden();

    app.get("/dapur").acting_as(&kitchen).await.assert_ok();
    app.get("/kasir").acting_as(&kitchen).await.assert_forbidden();
    app.get("/admin").acting_as(&kitchen).await.assert_forbidden();

    app.get("/kasir").acting_as(&admin).await.assert_ok();
    app.get("/dapur").acting_as(&admin).await.assert_ok();
    app.get("/admin").acting_as(&admin).await.assert_ok();

    Ok(())
}

#[laravel::test]
async fn order_and_menu_policies_match_the_prd_role_matrix(_app: Application) -> laravel::Result<()> {
    let cashier = User::factory().role(UserRole::Cashier).create().await?;
    let kitchen = User::factory().role(UserRole::Kitchen).create().await?;
    let admin = User::factory().role(UserRole::Admin).create().await?;
    let inactive_admin = User::factory().role(UserRole::Admin).inactive().create().await?;

    let ready_order = Order::factory().ready().create().await?;
    let served_order = create!(Order::factory().accepted() {
        kitchen_status: KitchenStatus::Served,
        served_at: laravel::now(),
    })
    .await?;

    assert!(cashier.can(OrderPolicy::accept, ()).await?);
    assert!(cashier.can(OrderPolicy::reject, ()).await?);
    assert!(cashier.can(OrderPolicy::serve, ()).await?);
    assert!(cashier.can(OrderPolicy::view_history, ()).await?);
    assert!(!cashier.can(OrderPolicy::advance_kitchen, ()).await?);
    assert!(cashier.can(OrderPolicy::void, &ready_order).await?);
    assert!(!cashier.can(OrderPolicy::void, &served_order).await?);

    assert!(kitchen.can(OrderPolicy::advance_kitchen, ()).await?);
    assert!(!kitchen.can(OrderPolicy::accept, ()).await?);
    assert!(!kitchen.can(OrderPolicy::serve, ()).await?);
    assert!(!kitchen.can(OrderPolicy::void, &ready_order).await?);
    assert!(!kitchen.can(OrderPolicy::view_history, ()).await?);

    assert!(admin.can(OrderPolicy::accept, ()).await?);
    assert!(admin.can(OrderPolicy::advance_kitchen, ()).await?);
    assert!(admin.can(OrderPolicy::void, &ready_order).await?);
    assert!(admin.can(OrderPolicy::void, &served_order).await?);
    assert!(!inactive_admin.can(OrderPolicy::accept, ()).await?);

    assert!(cashier.can(MenuPolicy::toggle_availability, ()).await?);
    assert!(!cashier.can(MenuPolicy::manage, ()).await?);
    assert!(!kitchen.can(MenuPolicy::toggle_availability, ()).await?);
    assert!(admin.can(MenuPolicy::manage, ()).await?);

    Ok(())
}
