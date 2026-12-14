# 🛒 Changuito AI — Optimizador de Compras para Argentina

Agente, skill y panel web interactivo en **Node.js (v20+, 0 dependencias externas)** para optimizar compras de supermercado en **Argentina** sin necesidad de login ni scraping con navegador pesado.

Consulta precios, stock regional y promociones por volumen (`2x1`, `3x2`, `2da al 70%/80%`) en tiempo real contra las APIs públicas de:
- **Coto Digital** (Oracle ATG / Endeca JSON)
- **Carrefour Argentina** (VTEX + simulación regional por Código Postal)
- **Día Online** (VTEX + stock por sucursal / seller local)
- **MásOnline / ChangoMás** (VTEX)
- **Disco** (VTEX)
- **Folletos Mayoristas:** **Supermayorista Vital**, **Mayorista Nini** y **Maxiconsumo**

Cruza productos por **código de barras EAN-13** y precio por unidad de medida (`$/kg`, `$/L`), aplica tus reglas de marca (`strict`, `flexible_brands`, `price_first`) y calcula el **total teórico real (Precio de Góndola vs. Neto con Reintegros Bancarios / Billeteras / Fidelidad)** tanto para **1 solo súper** como **dividiendo el carrito en 2 supermercados** o en distintos días de la semana.

---

## ✨ Características Principales

- **0 Dependencias NPM:** Corre directo con `node >= 20` usando `fetch` nativo.
- **Normalización por EAN-13:** Incluye un catálogo compartido (`context/catalogo_canonico.json`) con códigos de barra y sinónimos argentinos para comparar exactamente el mismo producto o advertir cuando es un sustituto.
- **Panel Web Local (`http://127.0.0.1:3456`):**
  - Comparativa visual por producto, día de la semana, modalidad (`Envío`, `Mixto`, `Todo Presencial`) y forma de pago (`Crédito mes siguiente` vs `Dinero en cuenta`).
  - **Carrito 1-Clic sin credenciales** para **Carrefour, Día y MásOnline** (`/checkout/cart/add?...`).
  - **Carga 1-Clic opcional en Coto Digital** vía REST (`POST /api/coto/sync-cart`) si configurás tus credenciales locales en `.env`.
  - Resumen listo para copiar/enviar por **WhatsApp**.
- **Listo para Agentes de IA (Dual-Runtime):**
  - **Google Antigravity / Gemini:** `.agents/` (`rules`, `skills/supermercados`, subagentes `cart_guardian`, `store_scout`, `scraper_fixer` y hook de seguridad `pre_super_guard.mjs`).
  - **Claude Code:** `.claude/` sincronizado automáticamente con `npm run sync` + `CLAUDE.md`.
  - Compatible también con **Cursor / Windsurf / Codex** vía `AGENTS.md`.

---

## 🚀 Inicio Rápido (4 pasos)

**Requisitos:** Node.js **v20 o superior** (sin `npm install`).

```bash
# 1. Inicializar tu perfil local (crea context/medios_pago.json, preferencias.md y lista_actual.md ignorados por Git)
npm run setup

# 2. Completar tu perfil (ciudad, súpers, bancos, membresías...). Los valores iniciales son DE EJEMPLO.
#    Lo más fácil: pedile a tu agente "configurá mi perfil de compras" y te va preguntando de a poco.
node scripts/super_cli.mjs onboarding --next

# 3. Verificar instalación, plantillas y memoria sin red
npm run doctor:offline
#    (opcional) conectividad en vivo con los 5 supermercados + Vital: npm run doctor

# 4. Cotizar tu lista de compras y abrir el panel web interactivo
npm run compare
npm run web
```

Luego abrí **`http://127.0.0.1:3456`** en tu navegador.

---

## ⚙️ Configurar tu Ciudad, Sucursales y Tarjetas

> **Recomendado:** usá `node scripts/super_cli.mjs onboarding`, pedíselo a tu agente o completalo desde el panel web (botón **Completar perfil**, aparece mientras haya datos de ejemplo) en lugar de editar los JSON a mano. Cada sección queda marcada como `pending` (valor de ejemplo), `confirmed` u `skipped`.

Tus archivos personales están en `.gitignore` para que puedas hacer `git pull` o enviar PRs sin subir tus tarjetas ni tu historial de compras:

1. **`context/medios_pago.json`** *(creado desde `context/medios_pago.example.json`)*:
   - **`location`**: Definí tu `city`, `province` y `postal_code` (ej. `"1425"` CABA, `"1900"` La Plata, `"5000"` Córdoba).
   - **`store_channel_preferences`**: Configurá qué súpers tenés cerca para ir presencial (`$0` envío) y cuáles preferís solo con envío. Si en tu ciudad un súper (ej. Día) no hace envíos online, poné `"delivery_supported": false` y el `"vtex_seller"` de tu sucursal para validar stock presencial real.
   - **`owned_payment_methods` y `weekly_calendar`**: Tus bancos, tarjetas y billeteras (`MODO`, `Mercado Pago`, `BNA+`, `Santander`, `Galicia`, `BBVA`, `Cuenta DNI`, `Personal Pay`, etc.) y los topes/días vigentes del mes.
2. **`context/preferencias.md`** *(creado desde `context/preferencias.example.md`)*:
   - Notas libres y reglas de sustitución para tu agente. Los datos del perfil (ubicación, súpers, medios de pago y membresías) viven en `medios_pago.json` y se cargan con `onboarding set`.
3. **`.env` (Opcional, solo para Coto 1-Clic):**
   - Copiá `.env.example` a `.env` y completá `COTO_USER` y `COTO_PASS` únicamente si querés empujar el carrito armado directo a tu cuenta de Coto Digital desde el panel web.

---

## 💻 Comandos del CLI

```bash
# Comparar la lista activa (context/lista_actual.md) o ítems al vuelo
node scripts/super_cli.mjs compare --file context/lista_actual.md
node scripts/super_cli.mjs compare --items "4x leche descremada; 2x pan salvado; 1x cafe"

# Buscar un producto por texto o por código de barras EAN-13 en los 5 súpers
node scripts/super_cli.mjs search "yerba mate 1kg"
node scripts/super_cli.mjs ean 7790742363107

# Enseñar un nuevo EAN-13 o guardar preferencia de marcas en el catálogo canónico
node scripts/super_cli.mjs learn "aceite_natura_15l" "7790272001050" --name "Aceite Girasol Natura 1.5L" --aliases "aceite,aceite natura"
node scripts/super_cli.mjs prefer "aceite_natura_15l" --policy flexible_brands --preferred "Natura" --acceptable "Cocinero,Cañuelas"

# Ver calendario semanal de promos bancarias o consultar promos/folletos mayoristas en vivo
npm run dias
npm run promos

# Registrar una compra real para medir variación vs. lista cotizada (drift) y consumo habitual
node scripts/super_cli.mjs purchase --store carrefour --items "4x leche_liviana_serenisima_1l @ 2100" --total 8400 --paid 6720 --payment "Mercado Pago" --motive reposicion
npm run consumption
npm run drift
```

---

## 🧩 Cómo Sumar Nuevos Supermercados de Argentina

El motor está diseñado para que sumar cadenas nacionales o regionales sea muy directo:

### Caso A: Cadena basada en VTEX (la mayoría en Argentina)
Cadenas como **Jumbo** (`jumbo.com.ar`), **Vea** (`vea.com.ar`), **Libertad / Hiperlibertad** (`hiperlibertad.com.ar`) o varias regionales usan **VTEX Intelligent Search / Catalog API**:
1. Agregá la clave y `baseUrl` en `VTEX_STORES` dentro de `scripts/super_cli.mjs`.
2. Agregá la tienda en `ALL_STORES`, `STORE_NAMES` y `CART_REDIRECT_SUPPORT` (si soporta permalink `/checkout/cart/add?...`, poné `supported: true`).
3. Sumala al array `DEFAULT_STORES` en `web/app.js`.
4. Corré `npm run doctor` para validar tiempos de respuesta y parseo de precios/EAN-13.
5. Sumá un test offline con una respuesta JSON grabada (fixture) en `test/` para que el parseo quede cubierto sin pegarle a la API real.

### Caso B: Cadena con API propia (ej. La Anónima, Cooperativa Obrera, Toledo, Pingüino)
1. Creá una función `async function searchMiSuper({ query = "", ean = "", limit = 8 })` en `scripts/super_cli.mjs` que devuelva objetos con el contrato estándar:
   ```js
   {
     store: "misuper",
     sku: "12345",
     ean: "779...",
     name: "Nombre del producto",
     brand: "Marca",
     price: 2150.0,       // Precio efectivo unitario en góndola
     list_price: 2500.0,  // Precio regular sin oferta
     unit_price: 2150.0,  // Precio por kg o L (usando extractUnitMeasure)
     unit_base: "L",      // "kg" | "L" | "u"
     promos: ["2da al 70%"],
     stock: 100,
     image_url: "https://...",
     url: "https://..."
   }
   ```
2. Registrala en `searchSingleStore()` en `scripts/super_cli.mjs` y verificá con `npm run doctor`.
3. Sumá un test offline con una respuesta grabada (fixture) en `test/`: `npm test` nunca debe depender de la red.

> **Importante si editás skills o subagentes:** Editá siempre en `.agents/` (única fuente de verdad) y ejecutá `npm run sync` para regenerar `.claude/` antes de commitear.

---

## 🧪 Desarrollo

```bash
npm test          # tests con node --test, 100% offline (sin pegarle a los supermercados)
npm run check     # chequeos estáticos + sync .agents/ -> .claude/ (--check)
```

- **CI:** matriz `ubuntu-latest` / `windows-latest` × Node **20 / 22 / 24**. Los tests no deben depender de la red ni de tu perfil local.
- **Agentes, skills y reglas:** editá siempre en `.agents/` y nunca en `.claude/agents/` ni `.claude/skills/` (se regeneran con `npm run sync`).
- **Catálogo compartido vs personal:** `context/catalogo_canonico.json` (versionado) solo tiene EAN, alias y búsquedas. Tus marcas, políticas y productos propios van a `context/catalogo_personal.json` (ignorado por Git), así que `prefer`, `learn` y `compare` nunca ensucian el diff. Para aportar un producto al catálogo compartido usá `learn ... --shared` y revisá el diff antes del PR.
- **¿Venís de una versión anterior y guardaste preferencias?** Antes de `git pull`, corré `node scripts/super_cli.mjs migrate-catalog`: copia tus marcas y políticas a `context/catalogo_personal.json`. Después podés descartar tus cambios locales del catálogo compartido (`git checkout context/catalogo_canonico.json`) y actualizar sin conflictos.
- **Conectores nuevos:** incluí un test offline con fixture (ver "Cómo Sumar Nuevos Supermercados").

---

## 🗺️ Roadmap e Ideas Abiertas para Contribuir

- **Conectores adicionales:** Sumar **Jumbo**, **Vea**, **Hiperlibertad**, **La Anónima**, **Cooperativa Obrera** y **Toledo**.
- **Umbrales dinámicos de envío gratis por cadena:** Modelar el mínimo de envío bonificado de cada supermercado al comparar 1 vs. 2 carritos.
- **Detector automático de "Falsas Ofertas":** Cruzar snapshots históricos de `price_snapshots.jsonl` para alertar cuando un descuento porcentual aplica sobre un precio de lista inflado recientemente.
- **Ingesta de tickets / facturas PDF o mail:** Auto-poblar `catalogo_canonico.json` y registrar compras (`purchase`) leyendo el ticket digital de Coto, Carrefour, Día o MásOnline.

---

## 📄 Licencia

Distribuido bajo licencia **MIT**.
