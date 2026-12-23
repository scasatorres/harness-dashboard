# The database URL is not an output: the Neon provider never writes it to the
# state, and it only goes from the database module to the app module.

output "public_url" {
  value = module.app.public_url
}

output "ingest_token" {
  description = "For the token file of the Mac: terraform output -raw ingest_token."
  value       = random_password.ingest_token.result
  sensitive   = true
}
