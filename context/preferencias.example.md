# Preferencias de Compras del Usuario (Plantilla)

> `npm run setup` copia este archivo a `context/preferencias.md` (ignorado por Git).
> **Los datos estructurados del perfil NO van acá:** ubicación, súpers que usás, medios de pago, membresías, hogar, restricciones y umbrales viven en `context/medios_pago.json` y se completan de a poco con el bootstrap progresivo:
>
> ```bash
> node scripts/super_cli.mjs onboarding          # estado de cada sección (pendiente = valor de ejemplo)
> node scripts/super_cli.mjs onboarding --next   # próximas preguntas para hacerle al usuario
> ```
>
> Este archivo es para **notas libres y reglas generales** que no entran en ningún campo (ej. "los sábados voy al Coto de la vuelta", "nada de marcas blancas en limpieza").

## 1. Notas Personales del Usuario
- _(pendiente — el agente agrega acá lo que el usuario cuente y no tenga un campo propio)_

## 2. Reglas de Normalización y Sustitución
- **Prioridad de emparejamiento:**
  1. Si el producto está en `context/catalogo_canonico.json` con código **EAN-13**, buscar exactamente ese EAN en los súpers que usa el usuario.
  2. Si no tiene EAN conocido, buscar por texto, identificar el EAN del producto que coincida con la marca y presentación pedida, y cruzarlo en los demás supermercados.
  3. Respetar la política de cada producto (`strict` = solo marca preferida; `flexible_brands` = marca preferida en Carrito A y alternativas aceptadas en Carrito B; `price_first` = mejor `$/kg` o `$/L`).
- **Promociones por cantidad (`2x1`, `3x2`, `2da al 70%`/`80%`):**
  - En productos no perecederos o de consumo frecuente, sugerir redondear unidades cuando active una promo por volumen conveniente.

## 3. Umbrales de Ahorro vs Complejidad
- Los montos concretos están en `saving_thresholds` de `context/medios_pago.json` (sección `umbrales` del onboarding).
- Por debajo del umbral marginal: priorizar simplicidad (1 solo súper o 1 solo día).
- Desde el umbral significativo: justifica dividir el carrito en 2 supermercados o aprovechar distintos días de reintegro.
