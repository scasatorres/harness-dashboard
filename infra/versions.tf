terraform {
  # Ephemeral outputs and write-only arguments.
  required_version = ">= 1.11"

  # The state holds secrets: its path is given to `init`, outside the repository.
  backend "local" {}

  required_providers {
    neon = {
      source = "neondatabase/neon"
      # A beta: it is only installed when pinned exactly.
      version = "0.19.0-beta.5"
    }
    random = {
      source  = "hashicorp/random"
      version = "3.9.1"
    }
    vercel = {
      source  = "vercel/vercel"
      version = "5.34.0"
    }
  }
}

# Both read their API key from the environment: NEON_API_KEY and VERCEL_API_TOKEN.
provider "neon" {}

provider "vercel" {
  team = var.vercel_team
}
