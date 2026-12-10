# Preferencias de Compras y Medios de Pago del Usuario (Plantilla)

> Copiá o dejá que `npm run setup` inicialice este archivo como `context/preferencias.md` (ignorado por Git) y personalizalo con tu ciudad, membresías y tarjetas.

## 1. Ubicación, Supermercados y Mayoristas Habilitados
- **Ubicación del usuario:** **CABA / GBA (configurable a cualquier ciudad de Argentina)**.
- **Modalidad de compra y cercanía:**
  - **Envío Online o Presencial:** **Coto**, **Carrefour**, **Día**, **MásOnline (ChangoMás)** y **Disco**.
  - **Mayoristas de Referencia (folletos públicos):** **Supermayorista Vital**, **Mayorista Nini** y **Maxiconsumo**.
  - *Tip regional:* Si algún supermercado no realiza envíos a domicilio en tu código postal (por ejemplo, Día en ciertas ciudades), configurá `delivery_supported: false` y su `vtex_seller` / `postal_code` de sucursal en `context/medios_pago.json` para cotizar stock real presencial en modo **Mixto (Envío + Presencial)**.

## 2. Membresías de Fidelidad Activas
- **Mi Carrefour (Fidelidad / Clásico):** `SI`
- **Comunidad Coto:** `SI`
- **Club Día:** `SI`
- **MásClub (MásOnline / ChangoMás):** `SI`
- **Jumbo Prime / Tarjeta Cencosud (Disco):** `NO`

## 3. Tarjetas, Bancos y Billeteras Disponibles
Editá esta lista y `context/medios_pago.json` con tus bancos y billeteras reales para que el optimizador filtre promociones de bancos que no tenés:

1. **MODO** — Billetera vinculada a tus bancos adheridos.
2. **Mercado Pago** — Dinero en cuenta / QR.
3. **Banco Nación (BNA+)** — Crédito / Débito vía MODO.
4. **Cuenta DNI (Banco Provincia)** / **Personal Pay** / **Bancos privados (Santander, Galicia, BBVA, Macro, etc.)**.

> [!NOTE]
> **Gestión Dinámica de Promociones:** Los días, descuentos bancarios y topes de reintegro rotan mensualmente y se administran en `context/medios_pago.json` (o mediante `node scripts/super_cli.mjs dias`, `promo-card` y `promo-day`).

## 4. Reglas de Normalización y Sustitución
- **Prioridad de emparejamiento:**
  1. Si el producto está en `context/catalogo_canonico.json` con código **EAN-13**, buscar exactamente ese EAN en los 5 supermercados.
  2. Si no tiene EAN conocido, buscar por texto, identificar el EAN del producto que coincida con la marca y presentación pedida, y cruzarlo en los demás supermercados.
  3. Respetar la política de cada producto (`strict` = solo marca preferida; `flexible_brands` = marca preferida en Carrito A y alternativas aceptadas en Carrito B; `price_first` = mejor `$/kg` o `$/L`).
- **Promociones por cantidad (`2x1`, `3x2`, `2da al 70%`/`80%`):**
  - En productos no perecederos o de consumo frecuente, sugerir redondear unidades cuando active una promo por volumen conveniente.

## 5. Umbrales de Ahorro vs Complejidad
- **Diferencia menor a \$5.000:** Priorizar simplicidad (1 solo súper o 1 solo día).
- **Diferencia de \$10.000 o más:** Justifica dividir el carrito en 2 supermercados o aprovechar distintos días de reintegro bancario.
