#!/usr/bin/env bash
#
# Asistente de puesta en marcha de la copia en la nube, paso a paso
# (ver docs/puesta-en-marcha.md).

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────────
# Wizard library.
# ──────────────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold); DIM=$(tput dim); RESET=$(tput sgr0)
  BLUE=$(tput setaf 4); GREEN=$(tput setaf 2); YELLOW=$(tput setaf 3)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

# Set at the start of run_wizard.
TOTAL_STAGES=0

_STAGE_INDEX=0
ENV_FILE="${ENV_FILE:-.env}"
WRITTEN_ENV=()    # KEYs written to ENV_FILE this run
SKIPPED=()        # what is left to do by hand

# _clear wipes the terminal so only the current step is on screen. No-op when
# output isn't a terminal, so piped logs stay readable.
_clear() {
  [[ -t 1 ]] || return 0
  if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
  printf '\033[2J\033[3J\033[H'
}

# banner "Title" shows the opening frame: what this wizard does.
banner() {
  _clear
  printf '\n%s%s  %s%s\n' "$BOLD" "$BLUE" "$1" "$RESET"
  printf '%s  %s pasos%s\n\n' "$DIM" "$TOTAL_STAGES" "$RESET"
  printf '%s  Tú manejas el navegador; el asistente te dice qué hacer y recoge los\n' "$DIM"
  printf '  valores que copies. Puedes parar con Ctrl-C y volver a ejecutarlo:\n'
  printf '  recuerda tus respuestas.%s\n' "$RESET"
  pause "Pulsa Intro para empezar."
}

# stage "Name" clears the screen, then announces a stage and shows progress.
# Clearing keeps only the current step on screen.
stage() {
  _clear
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ Paso %s/%s · %s%s\n' \
    "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}

# say "..." prints a plain instruction line.
say()  { printf '  %s\n' "$1"; }
# step "..." is a numbered-feeling action the human takes in the browser.
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }

# open_url URL opens it in the human's browser, cross-platform incl. WSL.
open_url() {
  local url="$1"
  printf '  %s↗ abriendo%s %s\n' "$GREEN" "$RESET" "$url"
  { if   command -v wslview     >/dev/null 2>&1; then wslview "$url"
    elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$url"
    elif command -v xdg-open    >/dev/null 2>&1; then xdg-open "$url"
    elif command -v open        >/dev/null 2>&1; then open "$url"
    else false; fi
  } >/dev/null 2>&1 || warn "No he podido abrir el navegador; visita: $url"
}

# pause "msg" waits for the human to confirm they've done the manual part.
pause() {
  printf '  %s%s%s ' "$DIM" "${1:-Pulsa Intro para continuar}" "$RESET"
  read -r _ || true
}

# confirm "question" is a s/N gate; returns success on yes.
confirm() {
  local reply=""
  printf '  %s? %s [s/N] ' "$YELLOW" "$1"
  read -r reply || true
  [[ "$reply" =~ ^[SsYy] ]]
}

# _existing KEY: current value of KEY in ENV_FILE, if any, with write_env's single
# quotes or a plain dotenv double-quoted value undone.
_existing() {
  [[ -f "$ENV_FILE" ]] || return 1
  local line value sq="'\\''"; line=$(grep -E "^${1}=" "$ENV_FILE" | tail -n1) || return 1
  value="${line#*=}"
  if [[ "$value" == \'*\' ]]; then value="${value:1:${#value}-2}"; value="${value//"$sq"/\'}"
  elif [[ "$value" == \"*\" ]]; then
    value="${value:1:${#value}-2}"
    [[ "$value" == *[\\\$\"]* ]] && return 1   # escapes, $ or ": can't decode safely; ask again
  fi
  printf '%s' "$value"
}

# ask KEY "Prompt" reads a value into $KEY. Offers the existing .env value as
# a default on re-runs (Enter keeps it). Visible input (non-secret), edited
# with Readline. Fails at EOF with no input.
ask() {
  local key="$1" prompt="$2" current input s=$'\001' e=$'\002' p rc=0
  current=$(_existing "$key" || true)
  # Readline needs the colour codes wrapped in \001..\002 to place the cursor.
  p="  $s$BOLD$e$prompt$s$RESET$e "
  [[ -n "$current" ]] && p+="$s$DIM$e[Intro conserva el actual]$s$RESET$e "
  read -e -r -p "$p" input || rc=1
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# ask_secret KEY "Prompt" is like ask, but input is hidden.
ask_secret() {
  local key="$1" prompt="$2" current input rc=0
  current=$(_existing "$key" || true)
  if [[ -n "$current" ]]; then
    printf '  %s%s%s %s[Intro conserva el actual]%s ' "$BOLD" "$prompt" "$RESET" "$DIM" "$RESET"
  else
    printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
  fi
  read -rs input || rc=1
  printf '\n'
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# write_env KEY VALUE upserts KEY='VALUE' into ENV_FILE (replaces any existing
# line) and sets $KEY. Idempotent. Creates ENV_FILE at mode 0600; writes through
# a symlink and keeps an existing file's mode.
write_env() {
  local key="$1" value="$2" tmp sq="'\\''"
  [[ -e "$ENV_FILE" ]] || (umask 077 && : > "$ENV_FILE")
  tmp=$(mktemp)
  grep -vE "^${key}=" "$ENV_FILE" > "$tmp" || true
  printf "%s='%s'\n" "$key" "${value//\'/$sq}" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
  printf -v "$key" '%s' "$value"
  WRITTEN_ENV+=("$key")
  printf '  %s✓ guardado%s %s → %s\n' "$GREEN" "$RESET" "$key" "$ENV_FILE"
}

# finish clears, then shows a closing summary of everything configured.
finish() {
  _clear
  printf '\n%s%s  ✓ Puesta en marcha terminada%s\n' "$BOLD" "$GREEN" "$RESET"
  (( ${#WRITTEN_ENV[@]} ))    && note "Valores guardados: ${WRITTEN_ENV[*]}"
  if (( ${#SKIPPED[@]} )); then
    printf '\n'; warn "Falta por hacer a mano:"
    for s in "${SKIPPED[@]}"; do note "  - $s"; done
  fi
  printf '\n'
}

# ──────────────────────────────────────────────────────────────────────────
# STAGES: one stage() per step the human takes.
# Keep every stage inside run_wizard and the last block as is: bash then parses
# the whole file before the first prompt, so an edit mid-run can't break it.
# ──────────────────────────────────────────────────────────────────────────

# The Vercel provider (5.34.0) stores a new project without its team, then reads it
# back with one and fails with "Unexpected Identity Change". Importing it again
# rewrites the local state only; nothing changes in Vercel. A marker file keeps the
# project ID until the import succeeds.
repair_project_state() {
  local address=module.app.vercel_project.this id="" pending="$STATE.reimport-pending"
  [[ -s "$STATE" ]] || return 0
  if jq -e '[.resources[] | select(.type == "vercel_project")] | length == 0' "$STATE" >/dev/null; then
    # An earlier repair stopped half way.
    if [[ -s "$pending" ]]; then
      id=$(<"$pending")
    else
      jq -e 'any(.resources[]; .type == "vercel_project_environment_variable")' "$STATE" >/dev/null || return 0
      id="$PROJECT_NAME"
    fi
  else
    id=$(jq -r '.resources[] | select(.type == "vercel_project") | .instances[0]
      | select(.identity != null and .identity.team_id == null) | .identity.project_id' "$STATE")
    [[ -n "$id" ]] || { rm -f "$pending"; return 0; }
    printf '%s\n' "$id" > "$pending"
    # Without -backup, Terraform leaves a copy of the state, secrets included, in infra/.
    terraform -chdir=infra state rm -backup="$STATE.before-reimport" "$address"
  fi
  say "Vuelvo a importar el proyecto de Vercel en el estado de Terraform."
  terraform -chdir=infra import -input=false "$address" "$id" || {
    warn "No he podido importar el proyecto. Si ya lo borraste en Vercel, borra $pending y vuelve a ejecutar. Si el token de Vercel ha caducado: ./scripts/deploy-wizard.sh --olvidar-claves"
    return 1
  }
  rm -f "$pending"
}

# GET on the Vercel API. The token goes through stdin, out of the process list.
vercel_api() {
  printf 'header = "Authorization: Bearer %s"\n' "$VERCEL_API_TOKEN" \
    | curl -K - -fsS --max-time 30 "https://api.vercel.com$1"
}

# The owner connection of the database, through the Neon pooler. The API key goes
# through stdin, out of the process list.
neon_owner_url() {
  local project
  project=$(jq -r 'first(.resources[] | select(.type == "neon_project") | .instances[0].attributes.id) // empty' "$STATE")
  [[ -n "$project" ]] || return 1
  printf 'header = "Authorization: Bearer %s"\n' "$NEON_API_KEY" \
    | curl -K - -fsS --max-time 30 "https://console.neon.tech/api/v2/projects/$project/connection_uri?database_name=harness&role_name=harness&pooled=true" \
    | jq -r '.uri // empty'
}

# Migrates as the owner, prepares the role of the API and, if wanted, gives the CI
# the owner connection. Nothing is published unless all of it works.
prepare_database() {
  local owner_url
  owner_url=$(neon_owner_url) && [[ -n "$owner_url" ]] \
    || { warn "No he podido obtener la conexión de la base en Neon. No he publicado nada."; exit 1; }
  unset NEON_API_KEY
  MIGRATION_DATABASE_URL="$owner_url" npm run db:release \
    || { warn "No he podido preparar la base de datos. No he publicado nada: corrige el error de arriba y vuelve a ejecutar."; exit 1; }
  say "El CI necesita la conexión de propietario para aplicar las migraciones al fusionar."
  if confirm "¿Guardo en GitHub el secreto MIGRATION_DATABASE_URL (con gh)?"; then
    printf '%s' "$owner_url" | gh secret set MIGRATION_DATABASE_URL \
      || { warn "No he podido guardar el secreto. No he publicado nada: comprueba «gh auth status» y vuelve a ejecutar."; exit 1; }
  else
    SKIPPED+=("Para publicar al fusionar, el secreto MIGRATION_DATABASE_URL: ver «Publicar al fusionar» en docs/puesta-en-marcha.md")
  fi
}

# Undoes the escaping of the plist written by service.ts.
unxml() { sed 's/&lt;/</g; s/&gt;/>/g; s/&amp;/\&/g'; }

# Installing from here would point at this folder a service that runs from its own
# copy, which updates itself. Leaves that one alone, and says how to reinstall it if
# the address changed. Fails if there is no such service.
keep_service_copy() {
  local plist="$HOME/Library/LaunchAgents/com.harness-dashboard.sync.plist" copy settings
  # Only the service of a dedicated copy is started through a shell.
  grep -qF '<string>/bin/sh</string>' "$plist" 2>/dev/null || return 1
  copy=$(sed -n 's|.*<string>\(.*\)/packages/collector/src/service-run.ts</string>.*|\1|p' "$plist")
  copy=$(printf '%s' "$copy" | unxml)
  [[ -n "$copy" && "$copy" != "$REPO" ]] || return 1
  say "El envío automático ya corre desde su copia propia ($copy): no lo toco."
  grep -qF "<string>$PUBLIC_URL</string>" "$plist" && return 0
  # The other settings of the installed service, which installing again would drop.
  settings=$(sed -n "s|.*<key>\(HARNESS_DASHBOARD_[A-Z_]*\)</key><string>\(.*\)</string>.*|\1='\2'|p;
    s|.*<key>\(CLAUDE_CONFIG_DIR\)</key><string>\(.*\)</string>.*|\1='\2'|p" "$plist" \
    | grep -v '^HARNESS_DASHBOARD_SYNC_URL=' | unxml | tr '\n' ' ' || true)
  SKIPPED+=("La dirección ha cambiado: cd '$copy' && ${settings}HARNESS_DASHBOARD_SYNC_URL=$PUBLIC_URL npm run service:install")
}

offer_service() {
  if ! keep_service_copy; then
    say "Instala un agente de launchd que recoge y envía cada 15 minutos, también tras reiniciar."
    note "Para quitarlo: npm run service:uninstall"
    if confirm "¿Lo activo?"; then npm run service:install; else note "Más tarde: npm run service:install"; fi
  fi
  pause
}

# Points the Vercel CLI at the project Terraform created, whatever scope the CLI
# login has. Sets VERCEL_QUERY for later API calls.
pin_vercel_project() {
  local team
  VERCEL_PROJECT_ID=$(jq -r 'first(.resources[] | select(.type == "vercel_project")
    | .instances[0].attributes.id) // empty' "$STATE")
  team=$(jq -r 'first(.resources[] | select(.type == "vercel_project")
    | .instances[0].attributes.team_id) // empty' "$STATE")
  [[ -n "$VERCEL_PROJECT_ID" ]] || { warn "El estado de Terraform no tiene el proyecto de Vercel."; exit 1; }
  case "$team" in
    "") VERCEL_QUERY="" ;;
    team_*) VERCEL_QUERY="?teamId=$team" ;;
    *) VERCEL_QUERY="?slug=$team" ;;
  esac
  VERCEL_ORG_ID=$(vercel_api "/v9/projects/$VERCEL_PROJECT_ID$VERCEL_QUERY" | jq -r '.accountId // empty') \
    && [[ -n "$VERCEL_ORG_ID" ]] || { warn "No he podido consultar el proyecto en Vercel."; exit 1; }
  export VERCEL_ORG_ID VERCEL_PROJECT_ID
  # The link `npm run deploy` needs, as `vercel link` would write it. Git ignores it.
  mkdir -p .vercel
  printf '{"projectId":"%s","orgId":"%s"}\n' "$VERCEL_PROJECT_ID" "$VERCEL_ORG_ID" > .vercel/project.json
}

# Stops unless the public address is served by this project: a vercel.app name
# can belong to someone else, who would receive the token and the data.
check_public_domain() {
  local host="${PUBLIC_URL#https://}"
  local answer
  answer=$(vercel_api "/v9/projects/$VERCEL_PROJECT_ID/domains/$host$VERCEL_QUERY") \
    || stop_wrong_domain "No he podido confirmar $host (error de arriba). Un 404 significa que no es de tu proyecto; si es otra cosa (red, token), solo vuelve a ejecutar."
  printf '%s' "$answer" \
    | jq -e --arg id "$VERCEL_PROJECT_ID" '.projectId == $id and .verified == true and .redirect == null' >/dev/null \
    || stop_wrong_domain "$host no es un dominio verificado de tu proyecto de Vercel."
  [[ -n "${TF_VAR_domain:-}" ]] || return 0
  # A domain of your own can be on the project while its DNS still points elsewhere.
  vercel_api "/v6/domains/$host/config${VERCEL_QUERY:-?}&projectIdOrName=$VERCEL_PROJECT_ID" 2>/dev/null \
    | jq -e '.misconfigured == false' >/dev/null \
    || stop_wrong_domain "El DNS de $host todavía no apunta a Vercel."
}

stop_wrong_domain() {
  warn "$1"
  say "No he enviado el token ni tus datos. Mira la dirección en Vercel → Settings → Domains."
  say "Si no es la tuya, quítala de los orígenes del cliente de Google y usa otro nombre."
  say "Si usas un dominio propio, configura su DNS. Después vuelve a ejecutar el asistente."
  exit 1
}

# Optional settings are remembered: running again without one would make Terraform
# undo it, and another region means replacing the database.
remember_options() {
  local key value
  for key in TF_VAR_domain TF_VAR_vercel_team TF_VAR_neon_region TF_VAR_neon_history_retention_seconds TF_VAR_timezone TF_VAR_session_secret_version; do
    if [[ -n "${!key:-}" ]]; then
      write_env "$key" "${!key}"
    else
      value=$(_existing "$key" || true)
      [[ -z "$value" ]] || export "$key=$value"
    fi
  done
}

# The API keys of Neon and Vercel live in the macOS keychain, never in a file.
# Without `security` (not a Mac) they are asked for every time.
KEYCHAIN_SERVICE=harness-dashboard
KEY_ACCOUNTS=(neon-api-key vercel-token)

has_keychain() { command -v security >/dev/null; }

# read_key VAR account prompt: from the keychain if it is there, else asked.
read_key() {
  local value=""
  if has_keychain; then
    value=$(security find-generic-password -s "$KEYCHAIN_SERVICE" -a "$2" -w 2>/dev/null) || value=""
  fi
  if [[ -n "$value" ]]; then
    printf -v "$1" '%s' "$value"
    say "Uso la clave guardada en el llavero."
  else
    ask_secret "$1" "$3"
  fi
}

# save_key account value. Through stdin, out of the process list. No program is
# trusted with it (-T ""), so macOS asks before anyone reads it.
save_key() {
  has_keychain || return 0
  [[ "$2" =~ ^[A-Za-z0-9._~-]+$ ]] || { note "No guardo la clave: tiene caracteres inesperados."; return 0; }
  security delete-generic-password -s "$KEYCHAIN_SERVICE" -a "$1" >/dev/null 2>&1 || true
  printf 'add-generic-password -s %s -a %s -T "" -w "%s"\n' "$KEYCHAIN_SERVICE" "$1" "$2" \
    | security -i >/dev/null || warn "No he podido guardar la clave en el llavero."
}

forget_keys() {
  has_keychain || return 0
  local account status failed=0
  for account in "${KEY_ACCOUNTS[@]}"; do
    status=0
    security delete-generic-password -s "$KEYCHAIN_SERVICE" -a "$account" >/dev/null 2>&1 || status=$?
    # 44: there was no such key.
    if ((status != 0 && status != 44)); then
      warn "No he podido borrar «$account»: bórrala en Acceso a Llaveros."
      failed=1
    fi
  done
  ((failed)) && return 1
  say "Claves borradas del llavero."
}

run_wizard() {
if [[ "${1:-}" == --olvidar-claves ]]; then forget_keys; return 0; fi

TOTAL_STAGES=10

# Keys exported in the calling shell must not reach npm.
export -n NEON_API_KEY VERCEL_API_TOKEN
local vercel_cli=vercel@69.8.0

cd "$(dirname "${BASH_SOURCE[0]}")/.."
REPO="$PWD"
CONFIG_DIR="$HOME/.config/harness-dashboard"
STATE="$CONFIG_DIR/terraform/terraform.tfstate"
umask 077
mkdir -p "$CONFIG_DIR/terraform"
# Answers that are not secret are kept here, outside the repository, for re-runs.
ENV_FILE="$CONFIG_DIR/deploy.env"

banner "harness-dashboard: tu copia en la nube"
remember_options

stage "Requisitos"
for tool in node npm npx jq curl terraform; do
  command -v "$tool" >/dev/null || { warn "Falta $tool. Instálalo y vuelve a ejecutar el asistente."; exit 1; }
done
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' \
  || { warn "Hace falta Node 22.12 o posterior."; exit 1; }
# Checked before Terraform changes anything: the secret is stored with gh.
if ! { command -v gh >/dev/null && gh auth status >/dev/null 2>&1; }; then
  warn "Sin «gh» con sesión iniciada no puedo guardar el secreto en GitHub (gh auth login)."
  confirm "¿Sigo? Cuando pregunte por el secreto, responde «n» y guárdalo a mano." || exit 1
fi
say "Instalo las dependencias del proyecto."
npm ci --silent

stage "Nombre del proyecto"
say "La dirección del panel será https://${TF_VAR_domain:-<nombre>.vercel.app}."
note "Los nombres de vercel.app son únicos: usa uno poco común, en minúsculas y con guiones."
ask PROJECT_NAME "Nombre:"
[[ "$PROJECT_NAME" =~ ^[a-z0-9][a-z0-9-]{2,50}$ ]] || { warn "Solo minúsculas, números y guiones."; exit 1; }
write_env PROJECT_NAME "$PROJECT_NAME"
PUBLIC_URL="https://${TF_VAR_domain:-$PROJECT_NAME.vercel.app}"

stage "Cliente OAuth de Google"
say "Se crea a mano. Crea antes un proyecto si no tienes ninguno."
open_url "https://console.cloud.google.com/auth/overview"
step "Configura la pantalla de consentimiento: público «External» y tu correo como usuario de prueba."
step "«Clients» → «Create client» → tipo «Web application»."
step "En «Authorized JavaScript origins» añade, sin barra final: $PUBLIC_URL"
step "Crea el cliente y copia el «Client ID». El «client secret» no se usa."
ask GOOGLE_CLIENT_ID "Client ID:"
[[ "$GOOGLE_CLIENT_ID" == *.apps.googleusercontent.com ]] || { warn "No parece un Client ID de Google."; exit 1; }
write_env GOOGLE_CLIENT_ID "$GOOGLE_CLIENT_ID"
ask ALLOWED_EMAIL "Correo de Google que podrá entrar:"
write_env ALLOWED_EMAIL "$ALLOWED_EMAIL"

stage "Neon (base de datos)"
open_url "https://console.neon.tech/app/settings/api-keys"
step "Crea la cuenta si no la tienes (plan gratuito) y crea una clave en «API keys»."
note "Se guarda en el llavero cuando funcione. Si macOS pregunta al leerla, pulsa «Permitir», no «Permitir siempre»."
read_key NEON_API_KEY neon-api-key "Pega la clave (no se muestra):"
open_url "https://console.neon.tech/app/settings"
step "Copia el identificador de tu organización, en los ajustes de la organización."
ask NEON_ORG_ID "Identificador de la organización:"
write_env NEON_ORG_ID "$NEON_ORG_ID"

stage "Vercel (web y API)"
open_url "https://vercel.com/account/settings/tokens"
step "Crea la cuenta si no la tienes (plan Hobby, solo uso no comercial) y crea un token."
read_key VERCEL_API_TOKEN vercel-token "Pega el token (no se muestra):"

stage "Infraestructura con Terraform"
say "Crea la base de Neon, el proyecto de Vercel y sus variables."
note "El estado, que contiene secretos, queda en $STATE"
export NEON_API_KEY VERCEL_API_TOKEN
export TF_VAR_project_name="$PROJECT_NAME" TF_VAR_google_client_id="$GOOGLE_CLIENT_ID"
export TF_VAR_allowed_email="$ALLOWED_EMAIL" TF_VAR_neon_org_id="$NEON_ORG_ID"
export TF_VAR_timezone="${TF_VAR_timezone:-Europe/Madrid}"
terraform -chdir=infra init -input=false -backend-config="path=$STATE"
repair_project_state
say "Terraform muestra lo que va a crear y pide que escribas «yes»."
terraform -chdir=infra apply || {
  warn "Terraform ha fallado. Si la causa es una clave caducada o borrada: ./scripts/deploy-wizard.sh --olvidar-claves"
  exit 1
}
save_key neon-api-key "$NEON_API_KEY"
save_key vercel-token "$VERCEL_API_TOKEN"
repair_project_state
say "Compruebo que no quedan cambios pendientes."
terraform -chdir=infra plan -detailed-exitcode >/dev/null \
  && say "Sin cambios pendientes." \
  || warn "El plan propone cambios o ha fallado: revísalo con «terraform -chdir=infra plan»."
# npm and npx do not need the keys: they stay only for the calls to Neon and Vercel.
export -n NEON_API_KEY VERCEL_API_TOKEN
PUBLIC_URL="$(terraform -chdir=infra output -raw public_url)"
pin_vercel_project
pause

stage "Base de datos: migraciones y rol de la API"
say "Aplico las migraciones y preparo harness_app, el rol de la API, que no puede cambiar las tablas."
prepare_database
pause

stage "Despliegue en Vercel"
say "Vercel abre el navegador para iniciar sesión."
npx --yes "$vercel_cli" login
confirm "¿Publico el panel en $PUBLIC_URL?" || exit 0
npx --yes "$vercel_cli" deploy --prod
check_public_domain
unset VERCEL_API_TOKEN
open_url "$PUBLIC_URL"
step "Entra con $ALLOWED_EMAIL. Prueba también otra cuenta: debe rechazarla."
step "En el resumen del despliegue en Vercel, comprueba que la región de la función es fra1."
pause "Pulsa Intro cuando hayas entrado."

stage "Primer envío desde este Mac"
(umask 077; terraform -chdir=infra output -raw ingest_token > "$CONFIG_DIR/ingest-token")
chmod 600 "$CONFIG_DIR/ingest-token"
say "Token de envío guardado en $CONFIG_DIR/ingest-token."
ENV_FILE="$REPO/.env"
write_env HARNESS_DASHBOARD_SYNC_URL "$PUBLIC_URL"
ENV_FILE="$CONFIG_DIR/deploy.env"
confirm "¿Activo también la captura de cuota (cambia la línea de estado, con copia previa)?" && npm run setup
if confirm "¿Envío ahora las cifras y los títulos de tus sesiones a $PUBLIC_URL?"; then
  npm run sync
  say "Recarga la web: deben aparecer tus datos."
  pause

  stage "Envío automático cada 15 minutos"
  offer_service
else
  SKIPPED+=("Primer envío: npm run sync")
  keep_service_copy || SKIPPED+=("Envío automático: npm run service:install")
fi

finish
warn "Haz copia de $STATE en un sitio seguro."
}

# Sourced (by its tests), it only defines the functions.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  run_wizard "$@"; exit
fi
