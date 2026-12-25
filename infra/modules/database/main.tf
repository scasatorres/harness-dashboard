# Plain Postgres. Moving to another provider means writing this module again with
# the same variables and output.
terraform {
  required_providers {
    neon = {
      source = "neondatabase/neon"
    }
  }
}

variable "name" {
  type = string
}

variable "region_id" {
  type = string
}

variable "org_id" {
  type    = string
  default = null
}

variable "history_retention_seconds" {
  type = number
}

resource "neon_project" "this" {
  name                      = var.name
  region_id                 = var.region_id
  org_id                    = var.org_id
  pg_version                = 17
  database_name             = "harness"
  database_user             = "harness"
  history_retention_seconds = var.history_retention_seconds

  # The smallest size, without autoscaling: the free plan counts size by time awake.
  primary_compute = {
    autoscaling_limit_min_cu = 0.25
    autoscaling_limit_max_cu = 0.25
  }

  # Replacing the project would delete the database: stop the plan instead.
  lifecycle {
    prevent_destroy = true
  }
}

# Read on each run and never stored: it holds the password.
ephemeral "neon_connection_uri" "this" {
  project_id  = neon_project.this.id
  branch_id   = neon_project.this.branch.id
  endpoint_id = neon_project.this.primary_compute.id
  database    = neon_project.this.database_name
  role        = neon_project.this.database_user
}

# The API connects as harness_app, a role without DDL that `npm run db:release`
# creates. Its password comes from the owner's, so there is no other secret to keep;
# apps/api/src/data/app-role.ts derives the same one.
locals {
  owner_uri    = ephemeral.neon_connection_uri.this.uri_pooler
  app_password = "Hd_${sha256("harness_app:${regex("^[^:]+://[^:@/]+:([^@/]+)@", local.owner_uri)[0]}")}"
  app_uri      = replace(local.owner_uri, "/\\/\\/[^@\\/]+@/", "//harness_app:${local.app_password}@")
}

output "database_url" {
  description = "Pooled connection, as serverless functions need, of the role of the API."
  value       = local.app_uri
  sensitive   = true
  ephemeral   = true
}
