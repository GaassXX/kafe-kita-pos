use laravel::model::model;
use laravel::time::Timestamp;

#[model]
pub struct Setting {
    pub id: u64,
    #[default]
    pub tax_bp: i32,
    #[default]
    pub service_bp: i32,
    pub updated_by: Option<u64>,
    #[default]
    pub updated_at: Timestamp,
}
