---
id: IC-SUPER-01
title: Contratos de Integración de Catálogo y Carrito (VTEX + Coto Endeca)
type: integration-contract
status: validated
confidence: high
updated: 2026-10-17
last_validated: 2026-10-17
applies_to: [coto, carrefour, dia, masonline, disco]
---

# Contratos de Integración por Supermercado

## 1. Supermercados sobre Plataforma VTEX (`carrefour`, `dia`, `masonline`, `disco`)
- **Dominios:**
  - `carrefour`: `https://www.carrefour.com.ar`
  - `dia`: `https://diaonline.supermercadosdia.com.ar`
  - `masonline`: `https://www.masonline.com.ar`
  - `disco`: `https://www.disco.com.ar`
- **Búsqueda por texto libre (`GET`):**
  - `/api/catalog_system/pub/products/search?ft=<query>&_from=0&_to=7`
- **Búsqueda exacta por código de barras EAN-13 (`GET`):**
  - `/api/catalog_system/pub/products/search?fq=alternateIds_Ean:<ean13>`
- **Armado de Carrito Multi-SKU en 1 Clic (`GET`):**
  - `/checkout/cart/add?sku=<itemId_1>&qty=<qty_1>&seller=<sellerId_1>&sku=<itemId_2>&qty=<qty_2>&seller=<sellerId_2>&sc=1`
- **Quirks verificados:**
  - En `disco`, `commertialOffer.ListPrice` suele venir multiplicado por `100` cuando no hay descuento activo. Regla: si `ListPrice > Price * 10`, usar `ListPrice = Price`.

## 2. Coto Digital (`coto` - Plataforma Oracle ATG / Endeca)
- **Dominio:** `https://www.cotodigital.com.ar`
- **Búsqueda por texto libre (`GET`):**
  - `/sitios/cdigi/browse?_dyncharset=utf-8&Ntt=<query>&format=json`
- **Búsqueda exacta por código de barras EAN-13 (`GET`):**
  - `/sitios/cdigi/browse?_dyncharset=utf-8&Ntk=product.eanPrincipal&Ntt=<ean13>&format=json`
- **Campos clave en `records[i].records[0].attributes`:**
  - `product.displayName`: Nombre del producto
  - `product.eanPrincipal`: Código EAN-13
  - `sku.activePrice`: Precio de lista
  - `product.dtoDescuentos`: JSON string con promociones activas (`textoDescuento`, `precioDesc`, `comentarios`)
- **Ficha de producto y Carrito:**
  - URL construida desde `detailsAction.recordState` quitando `?format=json` bajo `/sitios/cdigi/productos/...`
  - Armado de carrito server-side vía REST (`scripts/coto_cart.mjs`, opcional con credenciales locales en `.env`) o links directos por producto.
