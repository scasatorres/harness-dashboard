# Puesta en marcha de tu copia en la nube

Tu copia del panel: Vercel sirve la web y la API, Neon guarda los datos, entras con tu cuenta de Google y tu Mac envía cada 15 minutos lo que cambia. Las dos cuentas tienen plan gratuito (Vercel Hobby es solo para uso no comercial); comprueba sus límites al crearlas.

**Las claves no se pegan en un chat ni se guardan en el repositorio.** Se escriben en la terminal y viven en variables de entorno de esa sesión.

**Con asistente:** `./scripts/deploy-wizard.sh` te lleva por estos pasos en tu terminal, abre cada página y pide confirmación antes de crear, publicar o activar nada. Necesita Node, `jq`, `curl` y Terraform instalados y, para guardar el secreto del CI, `gh` con la sesión iniciada. Se ejecuta desde cualquier rama: publica lo que haya en la carpeta. Lo que sigue es el mismo recorrido a mano.

El asistente guarda las claves de Neon y Vercel en el llavero de macOS cuando Terraform las ha usado bien, y macOS pide permiso antes de dejar leerlas: pulsa «Permitir», no «Permitir siempre». Para borrarlas: `./scripts/deploy-wizard.sh --olvidar-claves`.

## 1. Requisitos

- Node 22.12 o posterior, `jq` y este repositorio con `npm ci` hecho.
- Terraform 1.11 o posterior (`brew install hashicorp/tap/terraform`).
- Cuentas en [Vercel](https://vercel.com), [Neon](https://neon.com) y Google.

Elige el nombre del proyecto: la dirección será `https://<nombre>.vercel.app` (o un dominio tuyo). Los nombres de `vercel.app` son únicos, así que usa uno poco común.

## 2. Cliente OAuth de Google (a mano)

En [Google Cloud Console](https://console.cloud.google.com/), con un proyecto creado:

1. «Google Auth Platform»: configura la pantalla de consentimiento (público externo) y añade tu correo como usuario de prueba.
2. «Clients» → «Create client» → tipo «Web application».
3. En «Authorized JavaScript origins», la dirección de tu panel, sin barra final. No hacen falta URI de redirección.
4. Apunta el «Client ID». No es secreto; el «client secret» no se usa.

## 3. Claves de API

- Neon: en los ajustes de tu cuenta, «API keys». Apunta también el identificador de tu organización (ajustes de la organización).
- Vercel: en los ajustes de tu cuenta, «Tokens».

En la terminal que vas a usar (`read -rs` no muestra lo que pegas ni lo guarda en el historial):

```sh
read -rs NEON_API_KEY && export NEON_API_KEY
read -rs VERCEL_API_TOKEN && export VERCEL_API_TOKEN

export TF_VAR_project_name=<nombre>
export TF_VAR_google_client_id=<client id>
export TF_VAR_allowed_email=<tu correo de Google>
export TF_VAR_timezone=Europe/Madrid
export TF_VAR_neon_org_id=<organización de Neon>
```

Opcionales: `TF_VAR_domain`, `TF_VAR_vercel_team`, `TF_VAR_neon_region` (por defecto `aws-eu-central-1`) y `TF_VAR_neon_history_retention_seconds` (por defecto 21600, 6 horas). Para cambiar el secreto de sesión, sube `TF_VAR_session_secret_version` (por defecto 1), aplica y vuelve a desplegar. Mantén después ese valor en todas las ejecuciones: si vuelve al anterior, se genera otro secreto.

## 4. Infraestructura

El estado de Terraform contiene secretos: se guarda fuera del repositorio y solo tu usuario puede leerlo. Pasa siempre la ruta a `init`; sin ella, el estado quedaría en `infra/`.

```sh
umask 077
mkdir -p ~/.config/harness-dashboard/terraform
terraform -chdir=infra init -backend-config="path=$HOME/.config/harness-dashboard/terraform/terraform.tfstate"
terraform -chdir=infra apply
terraform -chdir=infra plan     # no debe proponer cambios
```

Las versiones y sumas de los proveedores ya vienen fijadas en `infra/.terraform.lock.hcl`, que está en el repositorio. Solo si cambias la versión de un proveedor, actualízalo con `terraform -chdir=infra providers lock -platform=darwin_arm64 -platform=linux_amd64` y súbelo con un commit.

Si Terraform falla con «Unexpected Identity Change» en `vercel_project` (un fallo del proveedor de Vercel), vuelve a importar el proyecto. Solo cambia el estado local, no toca nada en Vercel. El identificador (`prj_…`) sale en el mensaje de error:

```sh
terraform -chdir=infra state rm -backup="$HOME/.config/harness-dashboard/terraform/terraform.tfstate.before-reimport" module.app.vercel_project.this
terraform -chdir=infra import module.app.vercel_project.this <prj_…>
```

Si el `import` falla, repítelo antes de cualquier `apply`.

Las funciones de Vercel se colocan junto a la base de datos según `TF_VAR_neon_region` (`aws-eu-central-1` → `fra1`); solo valen las regiones de AWS de Neon. Tras desplegar, comprueba la región en el resumen del despliegue.

Crea el proyecto de Neon, el de Vercel y sus variables, con un token de envío y un secreto de sesión aleatorios. El secreto de sesión no queda en el estado, y las previsualizaciones piden iniciar sesión en Vercel. La dirección de la base de datos no se guarda en el estado ni se muestra: pasa de Neon a Vercel.

Haz copia del archivo de estado en un sitio seguro. Si lo pierdes, hay que importar los recursos (`terraform import`).

### Límite de peticiones

Terraform crea en el cortafuegos de Vercel una sola regla: más de 100 peticiones en un minuto a `/api` desde una misma IP reciben un 429 hasta que acaba el minuto. La web estática no cuenta. Si un envío topa con el límite, lo pendiente sale en el siguiente. La regla se aplica con `terraform apply` (lo ejecuta el asistente), no desde el CI.

Esa configuración es la del cortafuegos entero: **al aplicarla, Terraform sobrescribe lo que hayas creado a mano** en el panel de Vercel (reglas, bloqueos de IP o conjuntos gestionados). El plan gratuito solo admite una regla de este tipo por proyecto.

### Roles de la base de datos

| Rol | Quién lo usa | Qué puede hacer |
| --- | --- | --- |
| `harness` (propietario, lo crea Terraform) | `npm run db:release`: el asistente, el CI y tú desde la consola | Todo, incluidas las migraciones |
| `harness_app` (lo crea `db:release`) | La API desplegada | Leer, insertar y actualizar filas. No crea, cambia ni borra tablas, no borra filas ni crea tablas temporales |

La contraseña de `harness_app` es el SHA-256 de `harness_app:<contraseña del propietario, tal como va en su URL>`: la calculan Terraform, para la variable de Vercel, y `db:release`, para la base. No hay otro secreto que guardar. El rol se crea por SQL: no lo crees desde la consola ni la API de Neon, que lo harían miembro de `neon_superuser`.

`npm run db:release` lee `MIGRATION_DATABASE_URL` (la conexión de propietario, con «Connection pooling» activado), aplica las migraciones pendientes, crea o actualiza `harness_app` y comprueba que entra, lee y no puede crear tablas. Se puede repetir. Si algo falla, termina con error y no hay que publicar.

La API solo lee `schema_migrations` al arrancar: con una migración pendiente, `harness_app` no puede aplicarla y la función no arranca; el error dice que ejecutes `db:release`. En Docker u otro servidor con una sola URL de propietario, las migraciones se siguen aplicando al arrancar.

**Cambiar las contraseñas** (con un corte breve, desde que `db:release` cambia la de `harness_app` hasta que termina el despliegue):

1. En Neon, restablece la contraseña del rol `harness`.
2. Sube en uno el `default` de `database_url_version` en `infra/modules/app/main.tf` y súbelo con un commit: sin eso, Terraform no vuelve a enviar la dirección a Vercel.
3. Ejecuta `./scripts/deploy-wizard.sh`: aplica Terraform, prepara el rol, guarda de nuevo el secreto `MIGRATION_DATABASE_URL` (responde «s») y publica. A mano: `terraform apply`, `db:release`, `gh secret set MIGRATION_DATABASE_URL` y publicar.

## 5. Despliegue

Antes de publicar, prepara la base de datos. La conexión de propietario está en la consola de Neon, «Connect»: rol `harness`, base `harness`, con «Connection pooling».

```sh
read -rs MIGRATION_DATABASE_URL && export MIGRATION_DATABASE_URL
npm run db:release
unset MIGRATION_DATABASE_URL
```

Después, publica:

```sh
npx vercel@69.8.0 link          # elige el equipo y el proyecto que ha creado Terraform
npx vercel@69.8.0 deploy --prod
```

Antes de seguir, comprueba en Vercel → Settings → Domains que la dirección es de tu proyecto: si el nombre de `vercel.app` ya era de otra persona, el tuyo tendrá otra dirección y no debes enviar nada a la primera.

`.vercelignore` evita subir `.env`, `infra/` y las pruebas. Abre la dirección del panel (`terraform -chdir=infra output public_url`): pide entrar con Google y solo admite tu correo. La sesión dura 7 días.

## 6. Token de envío en tu Mac

```sh
(umask 077; terraform -chdir=infra output -raw ingest_token > ~/.config/harness-dashboard/ingest-token)
chmod 600 ~/.config/harness-dashboard/ingest-token
```

## 7. Envío y servicio automático

Guarda la dirección en `.env`, en la raíz del repositorio (Git lo ignora), y prueba un envío:

```sh
echo 'HARNESS_DASHBOARD_SYNC_URL=https://<nombre>.vercel.app' >> .env
npm run setup             # si aún no capturabas la cuota
npm run sync
npm run service:install   # recoge y envía cada 15 minutos, también tras reiniciar
```

El servicio es un agente de `launchd` (`~/Library/LaunchAgents/com.harness-dashboard.sync.plist`). Su registro, `service.log`, está en la carpeta de datos. El token no se copia al agente: se lee del archivo en cada envío. Repite `service:install` si mueves el repositorio, cambias de versión de Node o cambias la dirección. Para quitarlo, `npm run service:uninstall`. Para que el servicio se actualice solo, instálalo desde su copia propia: ver «Envío automático» en el [README](../README.es.md). El asistente no toca un servicio instalado así.

## Publicar al fusionar

GitHub Actions puede publicar cada cambio de `main` cuando pasan las comprobaciones. Antes de publicar aplica las migraciones con `npm run db:release`; si falla o falta el secreto, no publica nada. No aplica Terraform: los cambios de `infra/` siguen siendo con el asistente.

1. En Vercel, «Tokens», crea uno solo para esto, limitado a tu equipo y con caducidad.
2. En el repositorio, guarda el token (lo pide sin mostrarlo) y los dos identificadores, que no son secretos. Están en `.vercel/project.json`, que crean el asistente y `npx vercel@69.8.0 link`:

```sh
gh secret set VERCEL_TOKEN
gh secret set MIGRATION_DATABASE_URL   # conexión de propietario, con pooling; el asistente ya la guarda
gh variable set VERCEL_PROJECT_ID --body "$(jq -r .projectId .vercel/project.json)"
gh variable set VERCEL_ORG_ID --body "$(jq -r .orgId .vercel/project.json)"
```

Sin la variable `VERCEL_PROJECT_ID` no se publica nada. El token controla tu equipo de Vercel y `MIGRATION_DATABASE_URL`, tu base de datos entera: quien pueda cambiar el CI de `main` podría usarlos. Para dejar de publicar, borra la variable (`gh variable delete VERCEL_PROJECT_ID`) y el token en Vercel. Si una publicación sale mal, vuelve a la anterior desde el panel de Vercel; las migraciones ya aplicadas no se deshacen.

## Publicar desde la consola

Siempre disponible, con o sin CI: usa tu sesión de Vercel y, para las migraciones, la conexión de propietario. Hace falta que la carpeta esté enlazada (`.vercel/project.json`): la enlaza el asistente, o `npx vercel@69.8.0 link` eligiendo el proyecto que creó Terraform. Sin enlace, `npm run deploy` se detiene. Publica lo que haya en la carpeta, también lo que no esté en un commit.

```sh
git switch main && git pull && npm ci
npm run typecheck && npm test
read -rs MIGRATION_DATABASE_URL && export MIGRATION_DATABASE_URL   # conexión de propietario, con pooling
npm run db:release && unset MIGRATION_DATABASE_URL && npm run deploy
```

Los minutos de GitHub Actions son limitados. Para no gastarlos en publicar, borra la variable `VERCEL_PROJECT_ID` y publica así. Si se agotan del todo, tampoco corren las comprobaciones de los PR: pasa antes `npm run typecheck`, `npm test` y `npm run test:e2e` en tu equipo.

## Después

- Actualizar: primero se despliega (al fusionar, o con `db:release` y `npm run deploy`) y luego actualizas tu Mac.
- Neon duerme la base a los 5 minutos sin uso y el plan gratuito cuenta el tiempo despierta. Por eso se envía cada 15 minutos, la base tiene 0,25 CU fijos y la web solo consulta al abrirla, al volver a ella, con «Actualizar» y cada 15 minutos mientras está visible. Para enviar al momento: `npm run sync`.
- Cambiar de proveedor: el `Dockerfile` sirve en cualquier sitio con un Postgres; en Terraform hay que escribir de nuevo `infra/modules/`.
