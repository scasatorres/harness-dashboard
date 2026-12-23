module "database" {
  source = "./modules/database"

  name                      = var.project_name
  region_id                 = var.neon_region
  org_id                    = var.neon_org_id
  history_retention_seconds = var.neon_history_retention_seconds
}

resource "random_password" "ingest_token" {
  length  = 48
  special = false
}

# Never kept in the state: it is generated on each run and only sent to Vercel
# when session_secret_version changes.
ephemeral "random_password" "session_secret" {
  length  = 48
  special = false
}

module "app" {
  source = "./modules/app"

  name            = var.project_name
  domain          = var.domain
  database_url    = module.database.database_url
  database_region = var.neon_region
  ingest_token    = random_password.ingest_token.result
  session_secret  = ephemeral.random_password.session_secret.result

  session_secret_version = var.session_secret_version
  google_client_id       = var.google_client_id
  allowed_email          = var.allowed_email
  timezone               = var.timezone
}
