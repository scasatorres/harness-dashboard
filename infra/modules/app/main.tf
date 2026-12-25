# Where the Express app runs. vercel.json says how it is built.
terraform {
  required_providers {
    vercel = {
      source = "vercel/vercel"
    }
  }
}

variable "name" {
  type = string
}

variable "domain" {
  type    = string
  default = null
}

variable "database_region" {
  description = "Neon region of the database, such as aws-eu-central-1."
  type        = string
}

variable "database_url" {
  type      = string
  sensitive = true
  ephemeral = true
}

variable "database_url_version" {
  description = "Raise it to send the database URL again, such as after changing its password."
  type        = number
  # 2: the role of the API instead of the owner.
  default = 2
}

variable "ingest_token" {
  type      = string
  sensitive = true
}

variable "session_secret" {
  type      = string
  sensitive = true
  ephemeral = true
}

variable "session_secret_version" {
  type = number
}

variable "google_client_id" {
  type = string
}

variable "allowed_email" {
  type      = string
  sensitive = true
}

variable "timezone" {
  type = string
}

locals {
  # The Vercel region in the same place as each AWS region of Neon.
  function_regions = {
    "aws-us-east-1"      = "iad1"
    "aws-us-east-2"      = "cle1"
    "aws-us-west-2"      = "pdx1"
    "aws-eu-central-1"   = "fra1"
    "aws-eu-west-2"      = "lhr1"
    "aws-ap-southeast-1" = "sin1"
    "aws-ap-southeast-2" = "syd1"
    "aws-sa-east-1"      = "gru1"
  }
}

resource "vercel_project" "this" {
  name         = var.name
  node_version = "24.x"

  # Previews and per-deployment URLs ask for a Vercel login; the production
  # address stays open and has the Google sign-in of the app.
  vercel_authentication = {
    deployment_type = "standard_protection_new"
  }

  # Next to the database: by default, functions run in iad1.
  resource_config = {
    function_default_regions = [local.function_regions[var.database_region]]
  }
}

resource "vercel_project_environment_variable" "database_url" {
  project_id       = vercel_project.this.id
  key              = "HARNESS_DASHBOARD_DATABASE_URL"
  value_wo         = var.database_url
  value_wo_version = var.database_url_version
  target           = ["production"]
  sensitive        = true
}

resource "vercel_project_environment_variable" "ingest_token" {
  project_id = vercel_project.this.id
  key        = "HARNESS_DASHBOARD_INGEST_TOKEN"
  value      = var.ingest_token
  target     = ["production"]
  sensitive  = true
}

resource "vercel_project_environment_variable" "session_secret" {
  project_id = vercel_project.this.id
  key        = "HARNESS_DASHBOARD_SESSION_SECRET"
  value_wo   = var.session_secret
  # Write-only, so Terraform only sends it again when this number changes.
  value_wo_version = var.session_secret_version
  target           = ["production"]
  sensitive        = true
}

resource "vercel_project_environment_variable" "google_client_id" {
  project_id = vercel_project.this.id
  key        = "GOOGLE_CLIENT_ID"
  value      = var.google_client_id
  target     = ["production"]
  sensitive  = false
}

resource "vercel_project_environment_variable" "allowed_email" {
  project_id = vercel_project.this.id
  key        = "ALLOWED_EMAIL"
  value      = var.allowed_email
  target     = ["production"]
  sensitive  = true
}

resource "vercel_project_environment_variable" "timezone" {
  project_id = vercel_project.this.id
  key        = "HARNESS_DASHBOARD_TZ"
  value      = var.timezone
  target     = ["production"]
  sensitive  = false
}

# Limits the requests to the API of one address before they reach the function and
# wake the database. It only matches /api: the static web always loads. It is the
# whole firewall configuration: applying it replaces what was set by hand.
resource "vercel_firewall_config" "this" {
  project_id = vercel_project.this.id
  enabled    = true

  rules {
    rule {
      name = "api-rate-limit"

      condition_group = [{
        conditions = [{
          type  = "path"
          op    = "pre"
          value = "/api"
        }]
      }]

      action = {
        action = "rate_limit"
        rate_limit = {
          algo   = "fixed_window"
          window = 60
          limit  = 100
          keys   = ["ip"]
          action = "rate_limit"
        }
      }
    }
  }
}

resource "vercel_project_domain" "custom" {
  count = var.domain == null ? 0 : 1

  project_id = vercel_project.this.id
  domain     = var.domain
}

output "public_url" {
  value = "https://${coalesce(var.domain, "${var.name}.vercel.app")}"
}
