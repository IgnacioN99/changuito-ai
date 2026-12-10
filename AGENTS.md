# Agente Optimizador de Compras Multi-Supermercado (`changuito-ai` v2.4 — Node.js, Sin Login)

Este workspace contiene el agente, subagentes y la skill `supermercados` en **Node.js (v20+, 0 dependencias externas)** para normalizar listas de compras informales, consultar precios/promociones en tiempo real **sin necesidad de login** entre **Coto Digital, Carrefour, Día Online, MásOnline y Disco** (más folletos mayoristas de **Vital**, **Nini** y **Maxiconsumo**), aprender tus preferencias de marca, medios de pago y **consumos habituales post-compra**, y devolverte **la lista optimizada por supermercado + el cálculo teórico de cuánto queda (Góndola vs Neto con Reintegro)** para que armes la compra.

## Arquitectura de Memoria en 5 Capas

1. **Capa 1 — Contexto Portátil, Catálogo Canónico, Perfil de Consumo y Medios de Pago (`context/`):**
   - `context/preferencias.md` (inicializado desde [`context/preferencias.example.md`](./context/preferencias.example.md)): Ubicación, membresías (`Comunidad Coto`, `Mi Carrefour Clásico`, `Club Día`, `MásClub`), medios de pago y reglas de sustitución.
   - `context/medios_pago.json` (inicializado desde [`context/medios_pago.example.json`](./context/medios_pago.example.json)): Tarjetas, bancos y billeteras activas del usuario (`MODO`, `Mercado Pago`, `BNA+`, `Santander`, `Galicia`, `Cuenta DNI`, `Personal Pay`, etc.), ubicación/sucursal local, filtro de promos ajenas y cálculo de reintegro teórico.
   - [`context/catalogo_canonico.json`](./context/catalogo_canonico.json): Diccionario compartido de normalización que vincula nombres informales/sinónimos con códigos de barra **EAN-13** (soporta múltiples EANs por producto), políticas de decisión (`strict`, `flexible_brands`, `price_first`), marcas preferidas/aceptables y términos excluidos. El perfil de consumo personal (`consumption_profile`) se guarda localmente en `logs/consumption_profiles.json` (ignorado por Git).
   - `context/lista_actual.md` (inicializado desde [`context/lista_actual.example.md`](./context/lista_actual.example.md)): Lista de compras activa de la semana.
2. **Capa 2 — Ledger Inmutable de Lecciones Operativas (`logs/shopping_insights.jsonl`):**
   - Gestionado con `node scripts/super_cli.mjs remember` y [`scripts/utils/lessons.mjs`](./scripts/utils/lessons.mjs).
3. **Capa 3 — Historial de Precios, Cotización de Listas y Detección de Drift (`logs/price_snapshots.jsonl` + `logs/quoted_lists_history.jsonl` + `logs/purchase_history.jsonl`):**
   - Cada vez que se arma o compara una lista, se congela un snapshot inmutable con `timestamp_utc`, tienda y precios cotizados en `logs/quoted_lists_history.jsonl`.
   - Cada ejecución de `compare` agrega automáticamente snapshots append-only por EAN y supermercado en `logs/price_snapshots.jsonl` (`event: "LIST_QUOTED"`).
   - Cuando el usuario informa la compra final con `node scripts/super_cli.mjs purchase`, el sistema calcula automáticamente la **variación y detección de patrones entre el precio cotizado en la lista y el precio real pagado (`drift_delta_pct`)**, guardando los hallazgos en `purchase_history.jsonl` y registrando lecciones en `shopping_insights.jsonl`. Consultable con `node scripts/super_cli.mjs drift`.
4. **Capa 4 — Empaquetador Determinista de Contexto (`logs/primed_brief.json`):**
   - Generado por `node scripts/super_cli.mjs prime` bajo presupuesto estricto de bytes.
5. **Capa 5 — Documentación e Integración (`README.md`) y Memoria Nativa de Agentes:**
   - [`README.md`](./README.md) documenta cómo configurar el perfil local, integrar agentes y sumar nuevos supermercados de Argentina.

## Subagentes, Reglas y Hooks (Dual-Runtime: `.agents/` -> `.claude/`)

- **Fuente de la Verdad (`.agents/`):** Nunca edites `.claude/agents/` ni `.claude/skills/` a mano. Edita en `.agents/` y sincroniza con `node scripts/dev/sync_claude_assets.mjs`.
- **Subagentes Especializados:**
  - [`cart_guardian`](./.agents/agents/cart_guardian/agent.md): Auditor independiente de planes de compra con `## Precondition Checklist` y `## Found vs Held`.
  - [`store_scout`](./.agents/agents/store_scout/agent.md): Explorador rápido para desambiguar productos y descubrir EAN-13 en paralelo.
  - [`scraper_fixer`](./.agents/agents/scraper_fixer/agent.md): Diagnosticador y reparador de conectores de API.

## Comandos Principales (Node.js)

```bash
# 0. Inicializar archivos locales de perfil (context/*.json|md y logs/) desde las plantillas .example
node scripts/super_cli.mjs setup
# (o: npm run setup)

# 1. Calcular la combinación más económica y el total teórico (Góndola vs Neto con Reintegro)
node scripts/super_cli.mjs compare --file context/lista_actual.md
# (o: npm run compare)

# 1b. Levantar el Panel Web Interactivo (precios, descuentos, tarjetas, carrito 1-clic Carrefour/Día/MásOnline y carga server-side Coto vía .env)
node scripts/super_cli.mjs web --port 3456
# (o: npm run web)

# 2. Registrar la compra final realizada (precios pagados, cantidades, motivo y notas)
node scripts/super_cli.mjs purchase --store coto --items "2x leche_serenisima_protein_1l @ 2100 (sachet); 1x pan_salvado_grande_560g @ 3450 (Fargo 600g)" --total 5550 --paid 4440 --payment "Personal Pay Débito" --motive reposicion --notes "Elegí Fargo 600g porque estaba más barato"
node scripts/super_cli.mjs purchase --list

# 3. Ver el perfil de consumo habitual, último precio pagado y alertas de reposición
node scripts/super_cli.mjs consumption

# 4. Guardar criterio de decisión de un producto
node scripts/super_cli.mjs prefer "<key>" --policy <strict|flexible_brands|price_first> --preferred "<marcas>" --acceptable "<marcas>" --exclude "<terminos>"

# 5. Empaquetar el brief determinístico de contexto + lecciones + perfil de consumo
node scripts/super_cli.mjs prime

# 6. Consultar calendario semanal de promociones y estrategia multi-día (Online vs Presencial)
node scripts/super_cli.mjs dias

# 7. Actualizar promociones rotativas de tarjetas o días en context/medios_pago.json
node scripts/super_cli.mjs promo-card carrefour --pct 0.20 --cap 8000 --label "Santander Gold MODO 20%"
node scripts/super_cli.mjs promo-day miercoles --store carrefour --title "Miércoles Santander" --discount "20% reintegro MODO" --payment "Santander Gold"

# 8. Registrar o listar lecciones operativas en logs/shopping_insights.jsonl
node scripts/super_cli.mjs remember "Regla aprendida..." --store coto --category PROMO --tags coto,promo
node scripts/super_cli.mjs remember --list

# 9. Consultar promociones bancarias en vivo (Jina Reader) + folletos vigentes de Vital, Nini y Maxiconsumo
node scripts/super_cli.mjs promos

# 10. Consultar evolución histórica de precios por EAN o producto
node scripts/super_cli.mjs history 7790742363107

# 11. Consultar historial de variaciones entre lista cotizada y compra real (Detección de Drift y Patrones)
node scripts/super_cli.mjs drift

# 12. Ver o actualizar lista de compras activa en context/lista_actual.md
node scripts/super_cli.mjs list
node scripts/super_cli.mjs list --set "2x leche; 1x pan; 4x salchichas"

# 13. Ejecutar diagnóstico completo (conectividad 5 súpers, memoria y sync .agents <-> .claude)
node scripts/super_doctor.mjs
```

## Ubicación Configurable, Mayoristas (`Vital`, `Nini`, `Maxiconsumo`) y Radar Opcional de Promos en Gmail
- **Ubicación y sucursales:** Se configuran en `context/medios_pago.json` (`location` y `store_channel_preferences`: ciudad, código postal y seller/sucursal VTEX para validar stock real por zona en Argentina).
- **Chequeo opcional de Promos en Gmail:** Si el usuario tiene conectado un MCP de Gmail y configuró `gmail_promo_sources.account` en `context/medios_pago.json`, usa `gmail_gmail:search_gmail_messages` con esa cuenta y la `recommended_query` definida allí.


