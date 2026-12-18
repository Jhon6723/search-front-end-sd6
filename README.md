# Mini UI de búsqueda documental

Aplicación de solo lectura con Next.js y React para buscar documentos indexados por Search Service. Implementa `search-front-end#1` según el ADR-0017 y retoma el trabajo iniciado en `search-service#7`.

La interfaz está disponible en [http://localhost:8000/search-ui](http://localhost:8000/search-ui). Kong conserva el prefijo `/search-ui` para Next.js y enruta `GET /v1/search` y `GET /v1/suggest` desde el mismo origen. La UI ofrece autocompletado, paginación y búsqueda en modos texto completo, semántico e híbrido.

## Arranque con Docker Compose

Requiere Docker Compose 2.24.4 o posterior, las imágenes de ACL y Paperless que usa el stack de OCR y estos tres repositorios clonados en carpetas hermanas:

- `ocr-service`
- `search-service`
- `search-front-end`

En el Compose de `ocr-service`, el contexto de compilación del servicio `search-ui` debe apuntar a `../search-front-end`. Si tu carpeta tiene otro nombre o ubicación, configura `SEARCH_UI_BUILD_CONTEXT` con la ruta al frontend desde `ocr-service`.

Desde `ocr-service`, levanta el stack y la UI (en desarrollo local `docker-compose.override.yml` habilita search-ui automáticamente; usa la bandera de perfil solo si ejecutas `docker-compose.yml` sin el override):

```sh
docker compose up -d --build
# O sin docker-compose.override.yml:
# docker compose -f docker-compose.yml --profile search-ui up -d --build
```

Si Kong ya estaba ejecutándose cuando aplicaste cambios a `kong.yml`, reinícialo para cargar la configuración:

```sh
docker compose restart kong
```

Desde `search-service`, levanta la API y el indexador:

```sh
docker compose -f docker-compose.yml -f docker-compose.capstone.yml up -d --build search-api search-indexer
```

La API y el indexador se conectan al stack por `capstone-network`. Search valida los tokens con las claves públicas de Keycloak y el indexador consume eventos del RabbitMQ de OCR. Si cambiaste las credenciales del broker, define `CAPSTONE_SEARCH_RABBITMQ_URL` con la URL AMQP interna correspondiente.

Antes de abrir la UI, verifica que [el endpoint de readiness de Search](http://localhost:8000/v1/health/ready) responda `200 OK` a través de Kong.

## Autenticación

La UI usa OIDC Authorization Code + PKCE S256 con el cliente público `search-ui` del realm `paperless-ocr`. El token de acceso debe incluir el scope `search` y la audiencia `search-api`. Consulta el README de `ocr-service` para usar la cuenta de desarrollo.

Si tu instancia de Keycloak ya tenía el realm antes de que se agregara el cliente `search-ui`, crea o actualiza el cliente con la configuración del export del realm en `ocr-service`.

Si cambias el origen público de la UI, registra en Keycloak la URI de redirección completa, incluido `/search-ui`, y el origen permitido. Si cambia el origen público de Keycloak, actualiza `SEARCH_UI_KEYCLOAK_URL` en el despliegue de la UI y `JWT_ISSUER` en Search. Mantén la URL de JWKS accesible desde la red interna.

### Token manual para desarrollo

El modo manual está deshabilitado por defecto. Para habilitarlo, configura `SEARCH_UI_ALLOW_MANUAL_TOKEN=true` en el entorno de Compose de `ocr-service` y recrea el contenedor `search-ui`. Pega un token de acceso de usuario del realm de desarrollo con el scope `search` y la audiencia `search-api`. El token permanece en memoria hasta cerrar sesión o recargar la página.

## Compilación y CI

El `Dockerfile` del repositorio genera una imagen standalone de Next.js con `node:22-alpine`. El pipeline de GitLab sigue el patrón de `acl-service`:

- `build_image` compila la imagen y la sube al Container Registry del proyecto con un tag candidato `ci:<pipeline>-<job>`.
- `verify_code` instala las dependencias desde el lockfile con `npm ci` y verifica la compilación con `npm run build`.
- `smoke_image` levanta la imagen candidata sin red y comprueba que `/search-ui` responda 200.
- `publish_image` promociona el digest del candidato al tag del commit (`:<sha>`) y a `develop` o `latest` según la rama.

Para usar la imagen publicada en el despliegue unificado, define `SEARCH_UI_IMAGE` en `ocr-service` con el tag o digest del registry; si no, el Compose la compila desde este checkout.

## Validación

1. Abre `/search-ui` vía Kong e inicia sesión con una cuenta autorizada.
2. Escribe al menos dos caracteres del título de un documento indexado. Espera a que aparezca una sugerencia y ejecuta la búsqueda.
3. Prueba los modos texto completo, semántico e híbrido con documentos visibles para tu cuenta. Los modos semántico e híbrido requieren embeddings habilitados y documentos indexados con vectores.
4. Usa una consulta con más de diez resultados para comprobar **Siguiente** y **Anterior**.
5. Busca una palabra presente en un PDF y verifica que aparezca resaltada cuando Search devuelva un fragmento con coincidencias. Si el resultado incluye una referencia numérica o con formato `paperless-<id>`, comprueba que **Abrir documento** lleve al archivo correcto. Para referencias opacas, la UI muestra la referencia de origen.
6. En **F12 → Red**, comprueba que `GET /v1/search` y `GET /v1/suggest` respondan desde el origen de Kong y que las peticiones incluyan `Authorization: Bearer …`. Oculta el valor del token si compartes capturas.
