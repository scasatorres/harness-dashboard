# Set them with TF_VAR_<name> in the environment.

variable "google_client_id" {
  description = "Client ID of the Google OAuth web client, created by hand."
  type        = string

  validation {
    condition     = var.google_client_id != ""
    error_message = "google_client_id is empty."
  }
}

variable "allowed_email" {
  description = "The only Google account that can sign in."
  type        = string
  sensitive   = true

  validation {
    condition     = var.allowed_email != ""
    error_message = "allowed_email is empty."
  }
}

variable "timezone" {
  description = "Time zone of the machine that sends, such as Europe/Madrid."
  type        = string
}

variable "project_name" {
  description = "Name of the Vercel and Neon projects, and of the vercel.app address."
  type        = string
  default     = "harness-dashboard"
}

variable "domain" {
  description = "A domain of your own. Without one, <project_name>.vercel.app."
  type        = string
  default     = null
}

variable "vercel_team" {
  description = "Vercel team slug or ID; leave unset for a personal account."
  type        = string
  default     = null
}

variable "neon_org_id" {
  description = "Neon organization, shown in its console under Settings."
  type        = string
  default     = null
}

variable "neon_region" {
  type    = string
  default = "aws-eu-central-1"
}

variable "neon_history_retention_seconds" {
  description = "Point-in-time restore history. The free plan allows 6 hours."
  type        = number
  default     = 21600
}

variable "session_secret_version" {
  description = "Raise it to replace the session secret, which signs everyone out."
  type        = number
  default     = 1
}
