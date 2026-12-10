---
name: supermercados
description: Busca sin necesidad de login, normaliza por código de barras (EAN-13) y unidad de medida ($/kg o $/L), detecta promociones por cantidad (3x2, 2da al 70%/80%), aprende tus criterios de decisión, consumos habituales y medios de pago, y calcula la combinación teórica más económica de compra (Góndola vs Neto con Reintegro) en Coto Digital, Carrefour, Día Online, MásOnline y Disco.
version: 2.4.0
---

# Skill: Optimizador Teórico de Compras Multi-Supermercado en Node.js (Sin Login)

## The task
Transformar listas de compras informales en **la hoja de ruta de compra más económica** entre **Coto Digital, Carrefour, Día Online, MásOnline y Disco** usando exclusivamente sus **APIs públicas (sin login ni contraseñas)**. Cruza productos por **código de barras EAN-13** y precio por unidad de medida (`$/kg` y `$/L`), detecta **promociones por volumen (3x2, 2da al 70%/80%)** para sugerirte oportunidades de stockeo, aplica tus **criterios de decisión de marca**, tu **perfil de consumo habitual (`consumption_profile`)** y tus **medios de pago (`context/medios_pago.json`)**, y te devuelve **qué comprar en cada lugar y cuánto te queda el total teórico (en góndola y neto con reintegros)** para que vos armes la compra a mano. Además, registra tu **compra final real** para auditar subas de precios y aprender tu frecuencia de reposición vs. stockeo.

## Arquitectura de Memoria y Criterios de Decisión (5 Capas)
1. **Contexto Portátil, Matriz de Decisión, Perfil de Consumo y Medios de Pago (`context/`):**
   - `context/preferencias.md`: Ubicación, membresías (`Comunidad Coto`, `Mi Carrefour Clásico`, `Club Día`, `MásClub`), medios de pago y reglas de decisión.
   - `context/medios_pago.json`: Tarjetas y billeteras activas del usuario (`MODO`, `Mercado Pago`, bancos y fintechs configuradas por cada usuario), ubicación/CP, palabras clave de bancos excluidos y topes de reintegro para el cálculo teórico neto.
   - `context/catalogo_canonico.json`: Diccionario compartido que vincula nombres informales/alias con sus códigos `EAN-13` y **criterios de filtrado por ítem** (`tier_policy`: `"strict"`, `"flexible_brands"`, `"price_first"`, `preferred_brands`, `acceptable_brands`, `must_contain`, `exclude_terms`), fusionado en tiempo de ejecución con el **perfil de consumo local (`logs/consumption_profiles.json`)**.
   - `context/lista_actual.md`: Lista de compras activa de la semana.
2. **Ledger Inmutable de Lecciones Operativas (`logs/shopping_insights.jsonl`):**
   - Append-only JSONL con soporte de *tombstones* (`--prune`) y correcciones (`--corrects`).
3. **Historial de Precios, Falsas Promos y Compras Reales (`logs/price_snapshots.jsonl` + `logs/purchase_history.jsonl`):**
   - Cada corrida de `compare` guarda automáticamente un snapshot append-only por EAN y supermercado.
   - Cada corrida de `purchase` registra el ticket real pagado en `logs/purchase_history.jsonl`, agrega un snapshot `"COMPRA_REAL"` en `logs/price_snapshots.jsonl` y actualiza `consumption_profile` en `logs/consumption_profiles.json`.
4. **Context Pack Determinístico (`logs/primed_brief.json`):**
   - Generado con `node scripts/super_cli.mjs prime` bajo presupuesto estricto de bytes.
5. **Contratos de Integración (`references/integration_contracts.md`):**
   - Documenta endpoints públicos VTEX y Oracle ATG/Endeca de Coto.

## Comandos Determinísticos en Node.js (Fast-Path)

```bash
# 1. Calcular las combinaciones más económicas de la lista activa (Góndola + Neto Teórico con Reintegro)
node scripts/super_cli.mjs compare --file context/lista_actual.md

# 1b. Levantar el Panel Web Interactivo (comparativa, descuentos, tarjetas y redirección a carrito armado)
node scripts/super_cli.mjs web --port 3456

# 2. Registrar la compra final realizada y cuánto costó
node scripts/super_cli.mjs purchase --store coto --items "2x leche_serenisima_protein_1l @ 2100 (sachet); 1x pan_salvado_grande_560g @ 3450 (Fargo 600g)" --total 5550 --paid 4440 --payment "Personal Pay Débito" --motive reposicion --notes "Elegí Fargo 600g porque estaba más barato"
node scripts/super_cli.mjs purchase --list

# 3. Consultar el perfil de consumo habitual, último precio pagado y alertas de reposición
node scripts/super_cli.mjs consumption

# 4. Guardar o actualizar el criterio de decisión de un producto (marcas, política y exclusiones)
node scripts/super_cli.mjs prefer "<key>" --policy <strict|flexible_brands|price_first> --preferred "<marcas>" --acceptable "<marcas>" --exclude "<terminos>"

# 5. Generar el Context Pack determinístico (logs/primed_brief.json)
node scripts/super_cli.mjs prime

# 6. Consultar calendario semanal de promociones y estrategia multi-día (Online vs Presencial)
node scripts/super_cli.mjs dias

# 7. Actualizar promociones rotativas de tarjetas o días en context/medios_pago.json
node scripts/super_cli.mjs promo-card carrefour --pct 0.20 --cap 8000 --label "Santander Gold MODO 20%"
node scripts/super_cli.mjs promo-day miercoles --store carrefour --title "Miércoles Santander" --discount "20% reintegro MODO" --payment "Santander Gold"

# 8. Registrar o listar lecciones operativas en el ledger append-only
node scripts/super_cli.mjs remember "Regla aprendida..." --store coto --category PROMO --tags promo
node scripts/super_cli.mjs remember --list

# 9. Consultar promociones bancarias en vivo (Jina Reader) + folletos de Vital, Nini y Maxiconsumo
node scripts/super_cli.mjs promos

# 10. Consultar historial de precios de un producto o EAN
node scripts/super_cli.mjs history 7790742363107

# 11. Enseñar un nuevo producto/EAN al catálogo canónico
node scripts/super_cli.mjs learn "aceite_natura_15l" "7790272001050" --name "Aceite de Girasol Natura 1.5L" --aliases "aceite,aceite natura"

# 11. Diagnóstico Pre-Flight de conectores, memoria y sincronización
node scripts/super_doctor.mjs
```

## Protocolo Post-Compra (Entrevista de Consumo y Decisiones)
Cuando el usuario comparta la compra final que realizó y cuánto le costó:
1. **Registra el ticket inmediatamente** con `node scripts/super_cli.mjs purchase ...` mapeando cada ítem a su clave canónica de `context/catalogo_canonico.json` (o su nombre si es nuevo), el precio unitario real pagado (`@ <precio>`), la cantidad (`<qty>x`) y la presentación elegida (`(<nota>)`).
2. **Muestra el resumen de variación (`Δ%`)** entre lo que pagó esta vez y su compra previa (o el precio online visto en `compare`).
3. **Haz las preguntas de refinamiento post-compra** (si el usuario aún no lo aclaró en su mensaje):
   - **¿Reposición o Stockeo?**: *"¿Compraste esa cantidad porque se te había terminado (consumo habitual) o para stockearte por el precio/promo?"*
   - **¿Por qué esa presentación o marca?**: *"Vi que llevaste [presentación/marca X] en lugar de [presentación/marca Y]: ¿fue por diferencia de precio, porque no había stock de la otra o porque te gustó más esa opción?"*
4. Con su respuesta, actualiza el motivo o guarda la regla aprendida con `prefer` o `remember`.

## Radar Opcional de Promociones en Gmail
Cuando el usuario tenga conectado el MCP de Gmail y quiera actualizar las promociones bancarias/de fin de semana antes de comparar su lista:
1. Lee `gmail_promo_sources.account` y `gmail_promo_sources.recommended_query` desde `context/medios_pago.json` y usa `gmail_gmail:search_gmail_messages`:
   `from:(cotodigital@cotomailing2.com.ar OR newsletter@news.supermercadosdia.com.ar OR info@changomas.com.ar OR no_responder@experiencia.carrefour.com.ar OR novedades@modo.com.ar) newer_than:7d`
2. **Reglas de extracción por remitente:**
   - **Día (`newsletter@news.supermercadosdia.com.ar`):** El cuerpo `text/plain` ya incluye la transcripción completa de cada banner promocional (ej. *20% de reintegro al pagar con MODO*, *70% en la 2da unidad de limpieza*, *hasta 40% en productos Día*).
   - **Coto (`cotodigital@cotomailing2.com.ar`):** El cuerpo `text/plain` incluye el link de vista online de Emblue (`https://app.embluemail.com/15126/OnlineV3/VON.aspx?data=...`). Dentro de ese HTML están los banners de `www.coto.com.ar/mailing/ofertas_finde/images/...`, que podés inspeccionar para distinguir si aplican en Coto Digital o solo en sucursales físicas.
   - **ChangoMás / MásOnline (`info@changomas.com.ar`):** Informa el especial del fin de semana (ej. *3x2 en vinos/cervezas, 30% en dulces, Especial Parrilla*).
   - **MODO (`novedades@modo.com.ar`) y newsletters bancarias:** Informan topes mensuales acumulables y días especiales de reintegro.

## Subagentes Especializados (`.agents/agents/` y `.claude/agents/`)
- **`store_scout`**: Explorador rápido para desambiguar productos nuevos y descubrir EAN-13 en paralelo.
- **`cart_guardian`**: Auditor independiente que verifica el plan teórico propuesto contra `logs/primed_brief.json`, tus reglas de marca y tus medios de pago.
- **`scraper_fixer`**: Diagnosticador de conectores de API si `super_doctor.mjs` detecta un fallo.
