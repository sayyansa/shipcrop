/**
 * OrderFlow PDF - E-Commerce PDF Order Extraction Engine
 * Pure Client-Side JavaScript (HTML5 + WebAssembly + Canvas)
 * 
 * Hierarchy & Core Detection:
 * 1. COURIER Detection (Delhivery, DTDC, XpressBees, Shadowfax, Ekart, ATS, Valmo, Blue Dart, etc.)
 * 2. ORDER ID Detection (OD..., Amazon 3-7-7, Meesho numeric, Healthmug, Shopify/WooCommerce 29817..., etc.)
 * 3. Product & SKU Extraction (Independent detection, tabular parsing, multi-item support, strict zero guessing)
 * 4. 100% Lossless Original PDF Preservation
 */

class OrderFlowExtractor {
  /**
   * Main entrypoint: Extracts Courier, Order ID, Product, and Metadata from a PDF page.
   * @param {Array} textItems - Array of { str, transform, width, height } from PDF.js getTextContent()
   * @param {number} pageWidth - Page width in pt
   * @param {number} pageHeight - Page height in pt
   * @param {string} fileName - Original uploaded PDF file name
   * @param {number} pageNumber - 1-based page number
   */
  static extractPageData(textItems, pageWidth, pageHeight, fileName = 'order.pdf', pageNumber = 1) {
    if (!textItems || !Array.isArray(textItems) || textItems.length === 0) {
      return this._createDefaultOrder(fileName, pageNumber);
    }

    // 1. Build line-by-line structured text and combined string
    const lines = this._extractStructuredLines(textItems);
    const fullText = textItems.map(it => it.str || '').join(' ');
    const lowerFull = fullText.toLowerCase();

    // 2. Detect Platform
    const platform = this._detectPlatform(lowerFull, lines);

    // 3. Detect Courier
    const courier = this._detectCourier(lowerFull, lines, textItems);

    // 4. Platform / Courier-Specific Extraction
    let extracted = null;
    if (platform === 'Healthmug') {
      extracted = this._extractHealthmug(textItems, lines, fullText, lowerFull);
    } else if (platform === 'Meesho') {
      extracted = this._extractMeesho(textItems, lines, fullText, lowerFull);
    } else if (platform === 'Flipkart' || courier === 'Ekart Logistics') {
      extracted = this._extractFlipkart(textItems, lines, fullText, lowerFull);
    } else if (platform === 'Amazon' || courier === 'Amazon Shipping (ATS)') {
      extracted = this._extractAmazon(textItems, lines, fullText, lowerFull);
    } else if (courier === 'Delhivery') {
      extracted = this._extractDelhivery(textItems, lines, fullText, lowerFull);
    } else if (courier === 'DTDC') {
      extracted = this._extractDTDC(textItems, lines, fullText, lowerFull);
    } else if (courier === 'Shadowfax') {
      extracted = this._extractShadowfax(textItems, lines, fullText, lowerFull);
    } else if (courier === 'XpressBees') {
      extracted = this._extractXpressBees(textItems, lines, fullText, lowerFull);
    }

    // 5. Universal Fallback if needed or if key fields (orderId / sku / productName) are missing
    if (!extracted || !extracted.orderId || (!extracted.sku && !extracted.productName)) {
      const fallback = this._extractUniversal(textItems, lines, fullText, lowerFull);
      
      // Also try tabular parser if fallback still missed sku/productName
      let fallbackSku = fallback.sku || '';
      let fallbackProd = fallback.productName || '';
      let fallbackQty = fallback.quantity || 1;
      let fallbackItems = fallback.items || [];
      if (!fallbackSku && !fallbackProd) {
        const tableFallback = this._extractTableItems(lines, textItems);
        if (tableFallback && tableFallback.length > 0) {
          fallbackItems = tableFallback;
          fallbackSku = tableFallback.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
          fallbackProd = tableFallback.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
          fallbackQty = tableFallback.reduce((s, it) => s + it.qty, 0);
        }
      }

      extracted = {
        orderId: extracted?.orderId || fallback.orderId || '',
        productName: extracted?.productName || fallbackProd || '',
        sku: extracted?.sku || fallbackSku || '',
        quantity: extracted?.quantity || fallbackQty || 1,
        items: (extracted?.items && extracted.items.length > 0) ? extracted.items : fallbackItems,
        awb: extracted?.awb || fallback.awb || '',
        city: extracted?.city || fallback.city || '',
        cropY: extracted?.cropY || fallback.cropY || null
      };
    }

    let finalProductName = (extracted.productName || '').trim();
    let finalSKU = (extracted.sku || '').trim();

    // Clean SKU and product name
    finalSKU = this._cleanSKU(finalSKU);
    finalProductName = this._cleanProductName(finalProductName);

    // Anti-pollution: Never use Order ID or AWB as SKU or Product Name
    if (this._isAwbOrOrderId(finalSKU, extracted.orderId, extracted.awb)) {
      finalSKU = '';
    }
    if (this._isAwbOrOrderId(finalProductName, extracted.orderId, extracted.awb)) {
      finalProductName = '';
    }

    // Cross-fill if only one genuine item was detected so SKU / Product is never arbitrarily hidden
    if (!finalSKU && finalProductName) {
      finalSKU = finalProductName;
    } else if (finalSKU && !finalProductName) {
      finalProductName = finalSKU;
    }

    const qty = Math.max(1, parseInt(extracted.quantity, 10) || 1);

    return {
      id: `${fileName}_p${pageNumber}_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      fileName,
      pageNumber,
      courier: courier || '',
      orderId: (extracted.orderId || '').trim(),
      productName: finalProductName,
      sku: finalSKU,
      quantity: qty,
      items: extracted.items || [],
      platform: platform || '',
      awb: (extracted.awb || '').trim(),
      city: extracted.city || '',
      invoiceNo: (extracted.invoiceNo || '').trim(),
      isPureInvoicePage: Boolean(extracted.isPureInvoicePage),
      timestamp: Date.now(),
      cropY: extracted.cropY || null
    };
  }

  /* ==========================================================================
     ANTI-POLLUTION GUARD: NEVER USE ORDER ID OR AWB AS SKU / PRODUCT NAME
     ========================================================================== */
  static _isAwbOrOrderId(val, orderId, awb) {
    if (!val || typeof val !== 'string') return true;
    const clean = val.trim();
    if (clean.length < 2) return true;

    const lower = clean.toLowerCase();

    // Direct match with detected Order ID or AWB
    if (orderId && lower === orderId.toLowerCase().trim()) return true;
    if (orderId && clean.replace(/^#/, '').toLowerCase() === orderId.replace(/^#/, '').toLowerCase().trim()) return true;
    if (awb && lower === awb.toLowerCase().trim()) return true;

    // Pure 10-18 digit numbers (AWBs / Tracking codes)
    if (/^\d{10,18}$/.test(clean)) return true;

    // DTDC AWB: 7D\d{8,14} or [A-Z]\d{9,12}
    if (/^7D\d{8,14}$/i.test(clean) || /^[A-Z]\d{9,12}$/i.test(clean)) return true;

    // Shadowfax AWB: SF\d{10,}
    if (/^SF[A-Z0-9]{9,16}$/i.test(clean)) return true;

    // Ekart AWB: FMPP..., FMPC..., FKG..., FMPL...
    if (/^FM[A-Z0-9]{8,16}$/i.test(clean) || /^FKG[A-Z0-9]{8,16}$/i.test(clean)) return true;

    // Amazon TBA
    if (/^TBA\d{10,15}$/i.test(clean)) return true;

    // Valmo
    if (/^VAL[0-9A-Z]{8,16}$/i.test(clean)) return true;

    // Known Order ID patterns
    if (/^OD\d{14,22}$/i.test(clean)) return true;
    if (/^\d{3}-\d{7}-\d{7}$/.test(clean)) return true;
    if (/^#?29817[A-Za-z0-9_-]{4,25}$/i.test(clean)) return true;

    // Common shipping metadata terms that are not products
    const noiseWords = [
      'delhivery', 'dtdc', 'shadowfax', 'ekart', 'xpressbees', 'valmo', 'blue dart', 'amazon', 'flipkart', 'meesho',
      'tax invoice', 'retail invoice', 'invoice', 'surface', 'air', 'prepaid', 'cod', 'cash on delivery',
      'authorized signatory', 'declaration', 'customer copy', 'original for recipient', 'standard',
      'sku', 'item code', 'product code', 'item description', 'description', 'qty', 'quantity', 'amount', 'total',
      'subtotal', 'grand total', 'hsn', 'gstin', 'order id', 'order no', 'awb', 'waybill'
    ];
    if (noiseWords.includes(lower)) return true;

    return false;
  }

  /* ==========================================================================
     COLUMNAR TABLE ITEM PARSER (UNIVERSAL ACROSS DELHIVERY, DTDC, XPRESSBEES, ETC.)
     ========================================================================== */
  static _extractTableItems(lines, textItems) {
    if (!lines || !Array.isArray(lines) || lines.length === 0 || !textItems || !Array.isArray(textItems)) {
      return null;
    }

    let headerIdx = -1;
    let headerY = null;
    let skuX = 12, descX = 67, qtyX = 233, amountX = 265;

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const txt = l.text.toLowerCase();
      // Match header containing (sku OR item code OR code) AND (desc OR item OR product) AND (qty OR quantity OR amount)
      if ((txt.includes('sku') || txt.includes('item code') || txt.includes('item no') || txt.includes('code')) &&
          (txt.includes('description') || txt.includes('desc') || txt.includes('item') || txt.includes('product') || txt.includes('particulars')) &&
          (txt.includes('qty') || txt.includes('quantity') || txt.includes('amount') || txt.includes('price'))) {
        headerIdx = i;
        headerY = l.y;
        l.items.forEach(it => {
          const s = it.str.toLowerCase().trim();
          if (s.includes('sku') || s.includes('item code') || s.includes('code')) skuX = it.x;
          if (s.includes('description') || s.includes('desc') || s.includes('item') || s.includes('product')) {
            if (it.x > skuX + 15) descX = it.x;
          }
          if (s.includes('qty') || s.includes('quantity') || s.includes('units')) {
            if (it.x > descX + 20) qtyX = it.x;
          }
          if (s.includes('amount') || s.includes('price') || s.includes('rate') || s.includes('total')) {
            if (it.x > qtyX + 15) amountX = it.x;
          }
        });
        break;
      }
    }

    if (headerIdx === -1 || headerY === null) return null;

    // Find table end boundary (e.g. Total:, Tax Invoice, Declaration, large Y jump)
    let endY = 0;
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const l = lines[i];
      const txt = l.text.toLowerCase();
      if (txt.includes('total:') || txt.includes('tax invoice') || txt.includes('retail invoice') ||
          txt.includes('grand total') || txt.includes('subtotal') || txt.includes('authorized signatory') ||
          txt.includes('declaration') || l.y < 30) {
        endY = l.y;
        break;
      }
    }

    // Filter items strictly inside the table boundaries
    const tableItems = textItems.filter(it => it.str && it.str.trim() && it.transform &&
      it.transform[5] < headerY - 2 && it.transform[5] > endY + 2);

    if (tableItems.length === 0) return null;

    // Detect quantity items
    const qtyItems = tableItems.filter(it => {
      const x = it.transform[4];
      const s = it.str.trim();
      return x >= qtyX - 12 && x < amountX - 5 && /^\d+$/.test(s);
    });

    // Single item order (most common)
    if (qtyItems.length <= 1) {
      const skuParts = [];
      const descParts = [];
      const qty = qtyItems.length === 1 ? (parseInt(qtyItems[0].str.trim(), 10) || 1) : 1;

      // Sort items by Y descending (top to bottom), then X ascending (left to right)
      const sorted = [...tableItems].sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
      
      sorted.forEach(it => {
        const x = it.transform[4];
        const s = it.str.trim();
        if (!s) return;
        if (x < descX - 5) {
          skuParts.push(s);
        } else if (x >= descX - 5 && x < qtyX - 5) {
          descParts.push(s);
        }
      });

      const sku = skuParts.join(' ').trim();
      const name = descParts.join(' ').trim();
      if (!sku && !name) return null;
      return [{ sku, name, qty }];
    }

    // Multiple rows / items
    qtyItems.sort((a, b) => b.transform[5] - a.transform[5]);
    const rows = qtyItems.map(q => ({
      y: q.transform[5],
      qty: parseInt(q.str.trim(), 10) || 1,
      skuParts: [],
      descParts: []
    }));

    tableItems.forEach(it => {
      const x = it.transform[4];
      const y = it.transform[5];
      const s = it.str.trim();
      if (!s || (x >= qtyX - 12 && x < amountX - 5)) return;

      // Assign to closest row by Y
      let closestRow = rows[0];
      let minDiff = Math.abs(rows[0].y - y);
      for (let i = 1; i < rows.length; i++) {
        const diff = Math.abs(rows[i].y - y);
        if (diff < minDiff) {
          minDiff = diff;
          closestRow = rows[i];
        }
      }

      if (x < descX - 5) {
        closestRow.skuParts.push({ s, x, y });
      } else if (x >= descX - 5 && x < qtyX - 5) {
        closestRow.descParts.push({ s, x, y });
      }
    });

    const parsedRows = rows.map(r => {
      r.skuParts.sort((a, b) => b.y - a.y || a.x - b.x);
      r.descParts.sort((a, b) => b.y - a.y || a.x - b.x);
      return {
        sku: r.skuParts.map(p => p.s).join(' ').trim(),
        name: r.descParts.map(p => p.s).join(' ').trim(),
        qty: r.qty
      };
    }).filter(r => r.sku || r.name);

    return parsedRows.length > 0 ? parsedRows : null;
  }

  /* ==========================================================================
     PLATFORM DETECTOR
     ========================================================================== */
  static _detectPlatform(lower, lines) {
    if (lower.includes('healthmug') || lower.includes('hm-') || lower.includes('health mug') || lower.includes('hmtsd')) {
      return 'Healthmug';
    }
    if (
      lower.includes('meesho') ||
      lower.includes('fashnear') ||
      lower.includes('destination code') ||
      (lower.includes('product details') && lower.includes('order no')) ||
      /\b\d{16,22}_\d+\b/.test(lower)
    ) {
      return 'Meesho';
    }
    if (
      lower.includes('flipkart') ||
      lower.includes('ekart') ||
      lower.includes('e-kart') ||
      lower.includes('instakart') ||
      lower.includes('fmpp') ||
      lower.includes('fmpc') ||
      lower.includes('fkg') ||
      /\bod[2-9]\d{14,20}\b/i.test(lower)
    ) {
      return 'Flipkart';
    }
    if (
      lower.includes('amazon') ||
      lower.includes('easy ship') ||
      lower.includes('atspl') ||
      lower.includes('sold on: www.amazon.in') ||
      lower.includes('ship.amazon.in') ||
      lower.includes('| qty:') ||
      /\b\d{3}-\d{7}-\d{7}\b/.test(lower) ||
      /\b(37\d{10}|TBA\d{10,14})\b/i.test(lower)
    ) {
      return 'Amazon';
    }
    if (lower.includes('shopify') || lower.includes('myshopify')) return 'Shopify';
    if (lower.includes('shiprocket')) return 'Shiprocket';
    if (lower.includes('glowroad')) return 'GlowRoad';
    if (lower.includes('snapdeal')) return 'Snapdeal';
    if (lower.includes('jiomart')) return 'JioMart';
    return '';
  }

  /* ==========================================================================
     COURIER DETECTOR (ROBUST & ACCURATE)
     ========================================================================== */
  static _detectCourier(lower, lines, textItems) {
    if (!lower) return '';
    const cleanLower = lower.replace(/[\s\-_]/g, '');

    // 1. Ekart Logistics (Flipkart / Ekart 3PL)
    if (
      lower.includes('ekart') ||
      lower.includes('e-kart') ||
      lower.includes('instakart') ||
      cleanLower.includes('ekartlogistics') ||
      lower.includes('fkg') ||
      lower.includes('fmpp') ||
      lower.includes('fmpc')
    ) {
      return 'Ekart Logistics';
    }

    // 2. Shadowfax
    if (
      lower.includes('shadowfax') ||
      lower.includes('shadow fax') ||
      lower.includes('sfx') ||
      cleanLower.includes('shadowfax') ||
      /\bsf[a-z0-9]{10,}/i.test(lower)
    ) {
      return 'Shadowfax';
    }

    // 3. Delhivery
    if (lower.includes('delhivery') || lower.includes('dlvry') || cleanLower.includes('delhivery')) {
      return 'Delhivery';
    }

    // 4. Xpressbees
    if (
      lower.includes('xpressbees') ||
      lower.includes('xpress bees') ||
      cleanLower.includes('xpressbees') ||
      cleanLower.includes('xpressbee') ||
      lower.includes('xb logistics') ||
      lower.includes('xb express')
    ) {
      return 'XpressBees';
    }

    // 5. Valmo
    if (lower.includes('valmo') || cleanLower.includes('valmo') || /\bval[0-9a-z]{8,16}\b/i.test(lower)) {
      return 'Valmo';
    }

    // 6. Ecom Express
    if (lower.includes('ecom express') || lower.includes('ecomexpress') || cleanLower.includes('ecomexpress')) {
      return 'Ecom Express';
    }

    // 7. DTDC / DotZot
    if (lower.includes('dtdc') || lower.includes('dotzot') || lower.includes('d.t.d.c') || /\b7d\d{8,}/i.test(lower)) {
      return 'DTDC';
    }

    // 8. Blue Dart
    if (lower.includes('blue dart') || lower.includes('bluedart') || cleanLower.includes('bluedart') || lower.includes('bda')) {
      return 'Blue Dart';
    }

    // 9. Amazon ATS / Easy Ship
    if (
      lower.includes('amazon shipping') ||
      lower.includes('ship.amazon.in') ||
      lower.includes('ats logistics') ||
      lower.includes('atspl') ||
      lower.includes('amazon transport') ||
      lower.includes('easy ship') ||
      lower.includes('sold on: www.amazon.in') ||
      lower.includes('amazon') ||
      lower.includes('| qty:') ||
      (lower.includes('sortzone') && lower.includes('delivery station')) ||
      /\b(37\d{10}|TBA\d{10,14})\b/i.test(lower) ||
      /\bblum\b|\bsbcz\b|\bmtvc\b|\bqlne\b/i.test(lower)
    ) {
      return 'Amazon Shipping (ATS)';
    }

    // 10. Other National / Regional Couriers
    if (lower.includes('smartr')) return 'Smartr Logistics';
    if (lower.includes('speed post') || lower.includes('india post') || lower.includes('department of posts')) return 'India Post';
    if (lower.includes('fedex') || lower.includes('federal express')) return 'FedEx';
    if (lower.includes('gati') || lower.includes('gati-kwe')) return 'Gati';
    if (lower.includes('dhl') || lower.includes('dhl express')) return 'DHL';

    return '';
  }

  static _isGstin(str) {
    if (!str) return false;
    return /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z0-9]{1}[Z]{1}[A-Z0-9]{1}$/i.test(str.trim());
  }

  /* ==========================================================================
     PLATFORM & COURIER PARSERS
     ========================================================================== */

  static _extractHealthmug(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';

    const mOrder = fullText.match(/\b(OD\d{10,22})\b/i) || fullText.match(/Order\s*ID\s*[:#]?\s*([A-Za-z0-9_-]{8,22})/i);
    if (mOrder) orderId = mOrder[1];

    const foundSkus = [];
    for (const line of lines) {
      const lText = line.text;
      const lLower = lText.toLowerCase();

      if (lLower.includes('healthmug') || lLower.includes('qty')) {
        const qMatch = lText.match(/Qty\s*[:=]?\s*(\d+)/i) || lText.match(/Quantity\s*[:=]?\s*(\d+)/i);
        if (qMatch) quantity = parseInt(qMatch[1], 10) || 1;

        const pMatch = lText.match(/Healthmug Products\s*\(([^,)]+)/i);
        if (pMatch && pMatch[1]) {
          productName = pMatch[1].trim();
        }
      }

      if (/\bsku\s*[:=]/i.test(lText)) {
        const skuMatch = lText.match(/SKU\s*[:=]\s*([^|]+)/i);
        if (skuMatch) {
          const rawSku = skuMatch[1].replace(/\s+HSN\s*:.*/i, '').trim();
          if (rawSku && !foundSkus.includes(rawSku)) {
            foundSkus.push(rawSku);
          }
        }
      }

      if (lLower.includes('description') && !productName) {
        const dMatch = lText.match(/Description\s+Qty.*?Total.*?\s+([A-Za-z0-9\s(),-]+?)\s+SKU/i);
        if (dMatch) productName = dMatch[1].trim();
      }
    }

    const mTotal = fullText.match(/Total\s*Qty\s*[:=]?\s*(\d+)/i);
    if (mTotal) {
      quantity = parseInt(mTotal[1], 10) || quantity;
    }

    if (foundSkus.length > 0) {
      sku = foundSkus.join(', ');
    }

    const mAwb = fullText.match(/\b(?:AWB|Waybill)\s*[:#]?\s*([A-Za-z0-9_-]{8,22})\b/i);
    if (mAwb && !this._isGstin(mAwb[1])) {
      awb = mAwb[1];
    }

    return { orderId, productName, sku, quantity, awb };
  }

  static _extractMeesho(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    let cropY = null;
    const items = [];

    // Detect bottom boundary of shipping label (start of invoice)
    for (const item of textItems) {
      const text = (item.str || '').toLowerCase().trim();
      if (text === 'tax invoice' || text === 'retail invoice') {
        const yCoord = item.transform[5];
        cropY = yCoord + 15;
        break;
      }
    }

    // 1. Structured line extraction for Product Details table
    let prodHeaderIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].text.toLowerCase();
      if (l.includes('product details') || (l.includes('sku') && l.includes('size') && (l.includes('qty') || l.includes('order')))) {
        prodHeaderIndex = i;
        break;
      }
    }

    if (prodHeaderIndex !== -1) {
      for (let i = prodHeaderIndex + 1; i < lines.length; i++) {
        const line = lines[i];
        const lText = line.text.trim();
        const lLower = lText.toLowerCase();

        // Stop if we reach invoice section
        if (lLower.includes('tax invoice') || lLower.includes('retail invoice') || 
            lLower.includes('bill to') || lLower.includes('original for') ||
            lLower.includes('purchase order') || (line.y && line.y < 300)) {
          break;
        }

        // Skip header repeated text
        if (lLower.includes('sku') && lLower.includes('size')) continue;

        // Parse row: <SKU> <Size> <Qty> <Color> <OrderNo>
        const mRow = lText.match(/^(.+?)\s+(Free\s*Size|[SMLX|0-9]+|NA|FS|[A-Za-z0-9]+)\s+(\d+)\s+([A-Za-z0-9\s/-]+?)\s+([A-Za-z0-9_-]{8,35})$/i);
        if (mRow) {
          const rowSku = mRow[1].trim();
          const rowQty = parseInt(mRow[3], 10) || 1;
          const rowOrder = mRow[5].trim();
          if (!orderId) orderId = rowOrder;
          if (!sku) sku = rowSku;
          items.push({ sku: rowSku, name: rowSku, qty: rowQty, orderNo: rowOrder });
        } else {
          // Fallback line parse: order number at end
          const mEnd = lText.match(/\s+([A-Za-z0-9_-]{8,35})$/);
          if (mEnd) {
            const rowOrder = mEnd[1];
            const rest = lText.slice(0, lText.length - mEnd[0].length).trim();
            const mQty = rest.match(/\s+(\d+)\s+(?:NA|[A-Za-z0-9\s/-]+)$/i);
            const rowQty = mQty ? (parseInt(mQty[1], 10) || 1) : 1;
            const rowSku = mQty ? rest.slice(0, rest.lastIndexOf(mQty[0])).replace(/\s+(?:Free\s*Size|[SMLX|0-9]+|NA|FS)$/i, '').trim() : rest;
            if (rowSku && !/^(?:size|qty|color|order)/i.test(rowSku)) {
              if (!orderId) orderId = rowOrder;
              if (!sku) sku = rowSku;
              items.push({ sku: rowSku, name: rowSku, qty: rowQty, orderNo: rowOrder });
            }
          }
        }
      }
    }

    // 2. FullText block extraction if line scan didn't capture SKU
    if (!sku) {
      const mProdBlock = fullText.match(/Product\s*Details\s*SKU\s*Size\s*Qty\s*Color\s*Order\s*No\.?\s*([\s\S]*?)(?:TAX\s*INVOICE|Original\s*For|BILL\s*TO|Description|HSN|Gross\s*Amount|$)/i);
      if (mProdBlock) {
        const row = mProdBlock[1].trim();
        const mRow = row.match(/^([\s\S]+?)\s+(Free\s*Size|[SMLX|0-9]+|NA|FS|[A-Za-z0-9]+)\s+(\d+)\s+([A-Za-z0-9\s/-]+?)\s+([A-Za-z0-9_-]{8,35})/i);
        if (mRow) {
          sku = mRow[1].trim();
          quantity = parseInt(mRow[3], 10) || 1;
          if (!orderId) orderId = mRow[5].trim();
          items.push({ sku, name: sku, qty: quantity });
        }
      }
    }

    // 3. Fallback Order ID detection
    if (!orderId) {
      const mOrder = fullText.match(/\b(\d{16,22}_\d+)\b/) ||
                     fullText.match(/Order\s*No\.?\s*[:#]?\s*([A-Za-z0-9_-]{8,25})/i) ||
                     fullText.match(/Purchase\s*Order\s*No\.?\s*[:#]?\s*([A-Za-z0-9_-]{8,25})/i) ||
                     fullText.match(/Sub\s*Order\s*(?:ID|No|#)?\s*[:#]?\s*([A-Za-z0-9_-]{8,25})/i);
      if (mOrder) orderId = mOrder[1].trim();
    }

    // 4. AWB: Shadowfax SF..., Delhivery 144... / 239..., DTDC 7D..., Valmo VAL..., Waybill
    const mSf = fullText.match(/\b(SF[A-Z0-9]{10,})\b/i);
    if (mSf) {
      awb = mSf[1];
    } else {
      const mAwb = fullText.match(/\b(7D\d{8,14})\b/i) ||
                   fullText.match(/\b(?:WAYBILL|AWB|Consignment\s*No|CN\s*No)\s*[:#]?\s*([A-Za-z0-9_-]{8,18})\b/i) ||
                   fullText.match(/\b(14\d{10,13}|23\d{10,13}|1[3-5]\d{11,14})\b/) ||
                   fullText.match(/\b(VAL[0-9A-Z]{8,16}|VM[0-9]{10,16})\b/);
      if (mAwb && !this._isGstin(mAwb[1])) awb = mAwb[1];
    }

    // 5. Product Description in Invoice section
    const mDesc = fullText.match(/Description\s+HSN\s+Qty.*?Total\s+(.*?)\s+\d{4,8}\s+\d+\s+Rs\./i);
    if (mDesc) {
      productName = mDesc[1].replace(/-\s*Free\s*Size/i, '').trim();
    }

    if (!productName && sku) {
      productName = sku;
    }
    if (!sku && productName) {
      sku = productName;
    }

    if (items.length > 0) {
      quantity = items.reduce((s, it) => s + it.qty, 0);
      if (!sku) sku = items.map(it => it.sku).filter(Boolean).join(', ');
      if (!productName) productName = sku;
    }

    return { orderId, productName, sku, quantity, awb, cropY, items };
  }

  static _extractDelhivery(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    const items = [];

    // 1. Order ID (e.g. #29817SM..., 29817XI..., Order No: ...)
    const mOrder = fullText.match(/\b(29817[A-Za-z0-9_-]{4,25})\b/i) ||
                   fullText.match(/Order\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/Ref\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/Invoice\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/Sub\s*Order\s*(?:ID|No|#)?\s*[:#]?\s*([A-Za-z0-9_-]{8,25})/i);
    if (mOrder) orderId = mOrder[1].trim();

    // 2. AWB (14-digit Delhivery numbers starting 144... or 239... or 12-14 digits)
    const mAwb = fullText.match(/\b(?:AWB|Waybill|Tracking)\s*(?:No|Number|#)?\s*[:#]?\s*(\d{10,16})\b/i) ||
                 fullText.match(/\b(14\d{10,13}|23\d{10,13}|\d{12,14})\b/);
    if (mAwb && !this._isGstin(mAwb[1])) awb = mAwb[1];

    // 3. Tabular extraction first (high accuracy columnar segmentation)
    const tableResult = this._extractTableItems(lines, textItems);
    if (tableResult && tableResult.length > 0) {
      items.push(...tableResult);
      sku = items.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      productName = items.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      quantity = items.reduce((s, it) => s + it.qty, 0);
    } else {
      // 4. Fallback line scan for Product Details, SKU, and Description
      for (const line of lines) {
        const txt = line.text.trim();
        const lLower = txt.toLowerCase();

        // SKU matches
        if (lLower.includes('sku') || lLower.includes('item code') || lLower.includes('product code')) {
          const sMatch = txt.match(/(?:SKU|Item\s*Code|Product\s*Code|Supplier\s*SKU|SKU\s*ID)\s*[:#=-]?\s*([A-Za-z0-9_.\-\/ ]+)/i);
          if (sMatch && !sku) {
            const raw = sMatch[1].replace(/^(?:id|code|number|no|details|description|qty|title)\b/i, '').trim();
            if (raw && !/^(?:details|size|color|qty)$/i.test(raw)) {
              sku = raw;
            }
          }
        }

        // Product / Item Description matches
        if (
          lLower.includes('item:') || lLower.includes('item description') || lLower.includes('item desc') ||
          lLower.includes('item name') || lLower.includes('product:') || lLower.includes('product name') ||
          lLower.includes('product description') || lLower.includes('product desc') ||
          lLower.includes('description:') || lLower.includes('desc:') ||
          lLower.includes('item(s):') || lLower.includes('items:') ||
          lLower.includes('contents:') || lLower.includes('commodity:')
        ) {
          const pMatch = txt.match(/(?:Item\s*Description|Item\s*Desc|Item\s*Name|Item\(s\)|Items|Item|Product\s*Description|Product\s*Desc|Product\s*Name|Product|Description|Desc|Contents|Commodity)\s*[:#=-]?\s*([^\n|;]+)/i);
          if (pMatch && !productName) {
            const raw = pMatch[1].replace(/\b(?:qty|quantity)\s*[:=]?\s*\d+\b/gi, '').trim();
            if (raw && !/^(?:details|sku|hsn|total)$/i.test(raw) && raw.length > 1) {
              productName = raw;
            }
          }
        }

        // Qty
        const qMatch = txt.match(/\b(?:Qty|Quantity|Units|Pcs)\s*[:#=-]?\s*(\d+)\b/i);
        if (qMatch) {
          quantity = parseInt(qMatch[1], 10) || quantity;
        }
      }
    }

    return { orderId, productName, sku, quantity, awb, items };
  }

  static _extractDTDC(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    const items = [];

    // Order ID
    const mOrder = fullText.match(/\b(29817[A-Za-z0-9_-]{4,25})\b/i) ||
                   fullText.match(/Order\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/Ref\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/Customer\s*Ref[\s:#]+([A-Za-z0-9_-]{5,30})/i);
    if (mOrder) orderId = mOrder[1].trim();

    // AWB (7D... or consignment number)
    const mAwb = fullText.match(/\b(7D\d{8,14})\b/i) ||
                 fullText.match(/\b(?:CN\s*No|Consignment\s*No|AWB)\s*[:#]?\s*([A-Za-z0-9_-]{8,18})\b/i) ||
                 fullText.match(/\b([A-Z]\d{8,12})\b/);
    if (mAwb) awb = mAwb[1];

    // Tabular extraction first
    const tableResult = this._extractTableItems(lines, textItems);
    if (tableResult && tableResult.length > 0) {
      items.push(...tableResult);
      sku = items.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      productName = items.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      quantity = items.reduce((s, it) => s + it.qty, 0);
    } else {
      // Scan lines for SKU / Product Name
      for (const line of lines) {
        const txt = line.text.trim();
        const lLower = txt.toLowerCase();

        if (lLower.includes('sku')) {
          const sMatch = txt.match(/SKU\s*[:#=-]?\s*([A-Za-z0-9_.\-\/ ]+)/i);
          if (sMatch && !sku) sku = sMatch[1].trim();
        }

        if (lLower.includes('product') || lLower.includes('item') || lLower.includes('description') || lLower.includes('contents') || lLower.includes('commodity')) {
          const pMatch = txt.match(/(?:Product\s*(?:Name|Desc|Description)?|Item\s*(?:Name|Desc|Description)?|Description|Contents|Commodity)\s*[:#=-]?\s*([^\n|;]+)/i);
          if (pMatch && !productName) {
            const raw = pMatch[1].replace(/\b(?:qty|quantity)\s*[:=]?\s*\d+\b/gi, '').trim();
            if (raw && raw.length > 1) productName = raw;
          }
        }

        const qMatch = txt.match(/\b(?:Qty|Quantity|Pcs)\s*[:#=-]?\s*(\d+)\b/i);
        if (qMatch) quantity = parseInt(qMatch[1], 10) || quantity;
      }
    }

    return { orderId, productName, sku, quantity, awb, items };
  }

  static _extractShadowfax(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    const items = [];

    // AWB: SF...
    const mSf = fullText.match(/\b(SF[A-Z0-9]{9,16})\b/i);
    if (mSf) awb = mSf[1];

    // Order ID
    const mOrder = fullText.match(/Order\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/Ref\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/\b(29817[A-Za-z0-9_-]{4,25})\b/i) ||
                   fullText.match(/\b(\d{16,22}_\d+)\b/);
    if (mOrder) orderId = mOrder[1].trim();

    // Tabular extraction first
    const tableResult = this._extractTableItems(lines, textItems);
    if (tableResult && tableResult.length > 0) {
      items.push(...tableResult);
      sku = items.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      productName = items.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      quantity = items.reduce((s, it) => s + it.qty, 0);
    } else {
      for (const line of lines) {
        const txt = line.text.trim();
        const lLower = txt.toLowerCase();

        if (lLower.includes('sku')) {
          const sMatch = txt.match(/SKU\s*[:#=-]?\s*([A-Za-z0-9_.\-\/ ]+)/i);
          if (sMatch && !sku) sku = sMatch[1].trim();
        }
        if (lLower.includes('item') || lLower.includes('product') || lLower.includes('description')) {
          const pMatch = txt.match(/(?:Item|Product|Description)\s*[:#=-]?\s*([^\n|;]+)/i);
          if (pMatch && !productName) {
            const raw = pMatch[1].replace(/\b(?:qty|quantity)\s*[:=]?\s*\d+\b/gi, '').trim();
            if (raw && raw.length > 1) productName = raw;
          }
        }
        const qMatch = txt.match(/\b(?:Qty|Quantity)\s*[:#=-]?\s*(\d+)\b/i);
        if (qMatch) quantity = parseInt(qMatch[1], 10) || quantity;
      }
    }

    return { orderId, productName, sku, quantity, awb, items };
  }

  static _extractXpressBees(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    const items = [];

    // AWB
    const mAwb = fullText.match(/\b(?:AWB|Tracking)\s*[:#]?\s*(\d{10,16}|XB[A-Za-z0-9]{8,14})\b/i) ||
                 fullText.match(/\b(14\d{10,13}|\d{12,14})\b/);
    if (mAwb && !this._isGstin(mAwb[1])) awb = mAwb[1];

    // Order ID
    const mOrder = fullText.match(/Order\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/Ref\s*(?:ID|No|Number|#)[\s:#]+([A-Za-z0-9_-]{5,30})/i) ||
                   fullText.match(/\b(OD\d{10,22})\b/i) ||
                   fullText.match(/\b(29817[A-Za-z0-9_-]{4,25})\b/i);
    if (mOrder) orderId = mOrder[1].trim();

    // Tabular extraction first
    const tableResult = this._extractTableItems(lines, textItems);
    if (tableResult && tableResult.length > 0) {
      items.push(...tableResult);
      sku = items.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      productName = items.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      quantity = items.reduce((s, it) => s + it.qty, 0);
    } else {
      for (const line of lines) {
        const txt = line.text.trim();
        const lLower = txt.toLowerCase();

        if (lLower.includes('sku')) {
          const sMatch = txt.match(/SKU\s*[:#=-]?\s*([A-Za-z0-9_.\-\/ ]+)/i);
          if (sMatch && !sku) sku = sMatch[1].trim();
        }
        if (lLower.includes('item') || lLower.includes('product') || lLower.includes('description')) {
          const pMatch = txt.match(/(?:Item|Product|Description)\s*[:#=-]?\s*([^\n|;]+)/i);
          if (pMatch && !productName) {
            const raw = pMatch[1].replace(/\b(?:qty|quantity)\s*[:=]?\s*\d+\b/gi, '').trim();
            if (raw && raw.length > 1) productName = raw;
          }
        }
        const qMatch = txt.match(/\b(?:Qty|Quantity)\s*[:#=-]?\s*(\d+)\b/i);
        if (qMatch) quantity = parseInt(qMatch[1], 10) || quantity;
      }
    }

    return { orderId, productName, sku, quantity, awb, items };
  }

  static _extractAmazon(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    let invoiceNo = '';
    const items = [];

    // Order ID (3-7-7 takes precedence, or "Order Id: 302")
    const mOrder377 = fullText.match(/\b(\d{3}-\d{7}-\d{7})\b/);
    if (mOrder377) {
      orderId = mOrder377[1];
    } else {
      const mOrder = fullText.match(/Order\s*(?:ID|Id|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_\-\/]+(?:\s+\d+\s*(?:pc|pcs|pieces?|pk|pack))?)/i) ||
                     fullText.match(/Order\s*(?:ID|Id|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_-]+)/i);
      if (mOrder) orderId = mOrder[1].trim();
    }

    // AWB (Amazon 37..., TBA..., 12 digits, or AWB line)
    const mAwb = fullText.match(/\bAWB\s*[:#]?\s*(\d{10,16}|TBA\d{10,14})\b/i) ||
                 fullText.match(/\b(37\d{10}|TBA\d{10,14})\b/i);
    if (mAwb) awb = mAwb[1];

    // Invoice Number (IN-XX)
    const mInv = fullText.match(/Invoice\s*(?:Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_-]+)/i) ||
                 fullText.match(/\b(IN[-–]\d+)\b/i);
    if (mInv) invoiceNo = mInv[1].trim();

    // 1. Check label text for "<SKU> | Qty: <N>"
    for (const l of lines) {
      const m = l.text.match(/^(.+?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
      if (m && !m[1].toLowerCase().includes('order id')) {
        const raw = m[1].trim();
        const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(raw);
        if (!isStatutory && raw.length >= 2) {
          const itemQty = parseInt(m[2], 10) || 1;
          items.push({ sku: raw, name: raw, qty: itemQty });
        }
      }
    }
    if (items.length === 0) {
      const mFull = fullText.match(/([A-Za-z0-9_\-.\s]{2,40}?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
      if (mFull && !mFull[1].toLowerCase().includes('order id')) {
        const raw = mFull[1].trim();
        const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(raw);
        if (!isStatutory && raw.length >= 2) {
          const itemQty = parseInt(mFull[2], 10) || 1;
          items.push({ sku: raw, name: raw, qty: itemQty });
        }
      }
    }

    // Check for SKU followed by separate "Qty: <N>" line on label
    if (items.length === 0) {
      let candidateSku = '';
      let candidateQty = 1;
      for (let i = 0; i < lines.length; i++) {
        const txt = lines[i].text.trim();
        const mSkuHyphen = txt.match(/^([A-Z0-9]{2,4}-[A-Z0-9]{4}-[A-Z0-9]{4})$/i);
        if (mSkuHyphen && !candidateSku) {
          candidateSku = mSkuHyphen[1].trim();
        }
        const mQtyLine = txt.match(/^(?:Total\s*)?Qty\s*[:=]?\s*(\d+)$/i) || txt.match(/^(\d+)\s+Units?$/i);
        if (mQtyLine) {
          candidateQty = parseInt(mQtyLine[1], 10) || 1;
        }
      }
      if (candidateSku) {
        items.push({ sku: candidateSku, name: candidateSku, qty: candidateQty });
      }
    }

    // 2. Multi-item table extraction from invoice lines using 2D coordinates
    if (items.length === 0 && textItems && Array.isArray(textItems) && textItems.length > 0) {
      const coordLines = [];
      for (const it of textItems) {
        if (!it.str || !it.str.trim()) continue;
        const str = it.str.trim();
        const x = it.transform ? Math.round(it.transform[4] * 10) / 10 : 0;
        const y = it.transform ? Math.round(it.transform[5] * 10) / 10 : 0;
        coordLines.push({ str, x, y });
      }

      const descHdr = coordLines.find(l => /^description$/i.test(l.str.trim()) || /^item\s+description$/i.test(l.str.trim()) || /^title$/i.test(l.str.trim()));
      const qtyHdr = coordLines.find(l => /\bqty\b/i.test(l.str.trim()) || /^(?:qty\.?|quantity|nos\.?)$/i.test(l.str.trim())) ||
                     coordLines.find(l => /^(?:units?)$/i.test(l.str.trim()) && !coordLines.some(p => Math.abs(p.y - l.y) <= 10 && /price/i.test(p.str)));

      if (descHdr) {
        const descX = descHdr.x;
        const qtyX = qtyHdr ? qtyHdr.x : (descX > 200 ? descX + 160 : 340.0);

        const hdrLines = coordLines.filter(l => Math.abs(l.y - descHdr.y) <= 15.0);
        const minHdrY = hdrLines.length > 0 ? Math.min(...hdrLines.map(l => l.y)) : descHdr.y;
        const stopMatches = coordLines.filter(l => l.y < minHdrY && /^(?:TOTAL\b|GRAND\s*TOTAL\b|AMOUNT\s*IN\s*WORDS\b|AUTHORIZED\s*SIGNATORY\b|WHETHER\s*TAX\b)/i.test(l.str.trim()));
        const tableBottomY = stopMatches.length > 0 ? Math.max(...stopMatches.map(l => l.y)) + 2.0 : 80;

        const tableLines = coordLines.filter(l => l.y < minHdrY - 2.0 && l.y >= tableBottomY);
        const rowMap = new Map();
        tableLines.forEach(l => {
          let foundBucketY = null;
          for (const bucketY of rowMap.keys()) {
            if (Math.abs(bucketY - l.y) <= 4.0) { foundBucketY = bucketY; break; }
          }
          if (foundBucketY === null) { foundBucketY = l.y; rowMap.set(foundBucketY, []); }
          rowMap.get(foundBucketY).push(l);
        });

        const sortedRowYs = Array.from(rowMap.keys()).sort((a, b) => b - a);
        let curProduct = null;

        for (const rY of sortedRowYs) {
          const rowItems = rowMap.get(rY).sort((a, b) => a.x - b.x);
          const rowText = rowItems.map(it => it.str).join(' ');

          if (/^HSN\s*:\s*\d+/i.test(rowText) || /^(?:IGST|CGST|SGST|Tax|Total|INR)/i.test(rowText)) continue;

          const mSkuExplicit = rowText.match(/SKU\s*[:#\-]?\s*([^,\n;()]+)/i);
          const mSkuCryptic = rowText.match(/\b([A-Z0-9]{2,4}-[A-Z0-9]{4}-[A-Z0-9]{4})\b/i);
          const slNoItem = rowItems.find(it => it.x < descX - 8 && /^\d+$/.test(it.str));
          const descItem = rowItems.find(it => Math.abs(it.x - descX) < 45 && !/^\d+$/.test(it.str) && !/^\d+\.\d+$/.test(it.str));

          let rowQty = null;
          // 1. Direct match near qtyX (handles both standalone "2" and combined "2 ₹1,428.56 2.5%")
          const qtyItem = rowItems.find(it => Math.abs(it.x - qtyX) < 35 && /^\d+(?:\s+.*)?$/.test(it.str.trim()));
          if (qtyItem) {
            const m = qtyItem.str.trim().match(/^(\d+)/);
            if (m) rowQty = parseInt(m[1], 10);
          }
          // 2. Pattern match in row text: e.g. "₹714.28 2 ₹1,428.56" or "2 ₹1,428.56"
          if (!rowQty) {
            const mPriceQty = rowText.match(/[₹\d,.]+\s+(\d+)\s+[₹\d,.]+/);
            if (mPriceQty) {
              rowQty = parseInt(mPriceQty[1], 10);
            } else {
              const mQtyStart = rowText.match(/\b(\d+)\s+₹[\d,.]+/);
              if (mQtyStart) rowQty = parseInt(mQtyStart[1], 10);
            }
          }
          // 3. Pure integer fallback
          if (!rowQty) {
            const pureInts = rowItems.filter(it => it.x > descX + 25 && /^\d+$/.test(it.str.trim()) && !it.str.includes('₹') && !it.str.includes('%'));
            if (pureInts.length === 1) rowQty = parseInt(pureInts[0].str.trim(), 10);
          }

          if (slNoItem || (descItem && !curProduct)) {
            if (curProduct) items.push(curProduct);
            let name = descItem ? descItem.str.trim() : '';
            const extraWords = rowItems.filter(it => it !== descItem && it !== slNoItem && it.x >= descX - 10 && it.x < qtyX - 10 && !/^\d+$/.test(it.str) && !it.str.includes('₹'));
            if (extraWords.length > 0) {
              name = [descItem, ...extraWords].filter(Boolean).sort((a,b) => a.x - b.x).map(w => w.str.trim()).join(' ');
            }
            curProduct = {
              name: name,
              sku: (mSkuExplicit ? mSkuExplicit[1].trim() : (mSkuCryptic ? mSkuCryptic[1].trim() : '')),
              qty: rowQty || 1
            };
          } else if (curProduct) {
            if (rowQty && (!curProduct.qty || curProduct.qty === 1)) curProduct.qty = rowQty;
            if (mSkuExplicit) curProduct.sku = mSkuExplicit[1].trim();
            else if (mSkuCryptic && !curProduct.sku) curProduct.sku = mSkuCryptic[1].trim();
            if (descItem) curProduct.name += ' ' + descItem.str.trim();
          }
        }
        if (curProduct) items.push(curProduct);

        items.forEach(it => {
          let clean = it.name;
          const mAsinSku = clean.match(/\|\s*B0[A-Z0-9]{8,10}\s*(?:\(\s*([^()]+?)\s*\))/i) ||
                           clean.match(/\(\s*([^()]{2,40})\s*\)\s*(?:HSN|\|\s*B0|$|\n)/i);
          if (mAsinSku && mAsinSku[1]) {
            it.sku = mAsinSku[1].trim();
            it.name = it.sku;
          }
        });
      }
    }

    // Piece count detection: e.g. "Order Id: 303/0 2pc" or "303/0 2pc" or "Pack of 2"
    const mPiece = fullText.match(/(?:Order\s*(?:Id|ID|No\.?)|SKU|MSKU)\s*[:#]?\s*.*?\b(\d+)\s*(?:pc|pcs|pieces?|pk|pack)\b/i) ||
                   fullText.match(/\b([A-Za-z0-9_\-./]+)\s+(\d+)\s*(?:pc|pcs|pieces?)\b/i) ||
                   fullText.match(/\b(?:pack|set|combo)\s*(?:of)?\s*(\d+)\b/i);
    const pieceCount = mPiece ? parseInt(mPiece[1] || mPiece[2], 10) : 0;
    if (pieceCount >= 2) {
      if (items.length > 0) {
        items.forEach(it => {
          if (!it.qty || it.qty < pieceCount) it.qty = pieceCount;
          if (it.sku) it.sku = it.sku.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
          if (it.name) it.name = it.name.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
        });
      } else {
        let fallbackSku = '';
        if (mPiece[1] && isNaN(Number(mPiece[1]))) fallbackSku = mPiece[1].trim();
        else if (orderId) fallbackSku = orderId.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
        if (fallbackSku) {
          items.push({
            sku: fallbackSku,
            name: fallbackSku,
            qty: pieceCount
          });
        }
      }
    }

    if (items.length > 0) {
      sku = items.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : (it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '')).filter(Boolean).join(', ');
      productName = items.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      quantity = Math.max(pieceCount, items.reduce((s, it) => s + it.qty, 0));
    } else {
      // 1. Direct label line pattern: <SKU> | Qty: <N>
      for (const line of lines) {
        const lText = line.text || '';
        const mSkuQty = lText.match(/([A-Za-z0-9_\-.\s]{2,40}?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
        if (mSkuQty && !mSkuQty[1].toLowerCase().includes('order id')) {
          const rawSku = mSkuQty[1].trim();
          const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(rawSku);
          if (!isStatutory && rawSku.length >= 2) {
            sku = rawSku;
            productName = rawSku;
            quantity = parseInt(mSkuQty[2], 10) || 1;
            items.push({ sku: rawSku, name: rawSku, qty: quantity });
            break;
          }
        }
      }

      // 2. Scan lines for SKU keywords, cryptic SKU, and quantity
      if (!sku) {
        let crypticSku = '';
        for (const line of lines) {
          const lText = line.text || '';
          const lLower = lText.toLowerCase();
          if (lLower.includes('sku') || lLower.includes('asin')) {
            const sMatch = lText.match(/SKU\s*[:#\-]?\s*([^\n,;|]+)/i) || lText.match(/MSKU\s*[:#\-]?\s*([^\n,;|]+)/i);
            if (sMatch && !sku) sku = sMatch[1].trim();
          }
          const mHyphen = lText.trim().match(/^([A-Z0-9]{2,4}-[A-Z0-9]{4}-[A-Z0-9]{4})$/i);
          if (mHyphen && !crypticSku) crypticSku = mHyphen[1].trim();

          const qMatch = lText.match(/\bTotal\s*Qty\s*[:#]?\s*(\d+)\b/i) || lText.match(/\bQty\s*[:#]?\s*(\d+)\b/i) || lText.match(/\bQuantity\s*[:#]?\s*(\d+)\b/i) || lText.match(/\b(\d+)\s+Units?\b/i);
          if (qMatch) quantity = parseInt(qMatch[1], 10) || 1;
        }
        if (!sku && crypticSku) {
          sku = crypticSku;
          productName = crypticSku;
          items.push({ sku: crypticSku, name: crypticSku, qty: quantity });
        }
      }

      // 3. Check for parenthetical short product name / SKU (e.g. "( Yc Men Green Fw L2 )")
      const mParen = fullText.match(/\|\s*B0[A-Z0-9]{8,10}\s*(?:\(\s*([^()]+?)\s*\))/i) ||
                     fullText.match(/\(\s*([^()]{2,40})\s*\)\s*(?:HSN|\|\s*B0|$|\n)/i);
      if (mParen && mParen[1]) {
        let shortName = mParen[1].trim();
        const words = shortName.split(/\s+/);
        shortName = words.map(w => {
          const re = new RegExp('\\b' + w + '\\b', 'i');
          const mRaw = fullText.match(re);
          if (mRaw && mRaw[0].toUpperCase() === w.toUpperCase() && mRaw[0] !== w) return mRaw[0];
          return w;
        }).join(' ');
        sku = shortName;
        productName = shortName;
        if (items.length === 0) items.push({ sku: shortName, name: shortName, qty: quantity });
      }
    }

    if (pieceCount >= 2) {
      quantity = Math.max(quantity, pieceCount);
      if (sku) sku = sku.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
      if (productName) productName = productName.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
    }

    // Pure Tax Invoice Detection
    const hasInvoiceHeader = (
      lower.includes('tax invoice') ||
      lower.includes('bill of supply') ||
      lower.includes('invoice/bill') ||
      lower.includes('triplicate for supplier')
    );
    const hasInvoiceTableSignals = (
      lower.includes('authorized signatory') ||
      lower.includes('amount in words') ||
      lower.includes('whether tax is payable') ||
      (lower.includes('hsn') && (lower.includes('rate') || lower.includes('cgst') || lower.includes('sgst') || lower.includes('igst'))) ||
      (lower.includes('description') && (lower.includes('unit price') || lower.includes('net amount')))
    );
    const hasShippingLabel = Boolean(
      /\b(37\d{10}|TBA\d{10,14})\b/i.test(fullText) ||
      lower.includes('delivery station') ||
      lower.includes('sortzone') ||
      lower.includes('ship to') ||
      (lower.includes('sold on: www.amazon.in') && lower.includes('shipping address'))
    );
    const isPureInvoicePage = Boolean(hasInvoiceHeader && hasInvoiceTableSignals && !hasShippingLabel);

    return { orderId, productName, sku, quantity, awb, items, invoiceNo, isPureInvoicePage };
  }

  static _extractFlipkart(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    const items = [];

    const mOrder = fullText.match(/\b(OD\d{16,22})\b/i) || fullText.match(/Order\s*ID\s*[:#]?\s*([A-Za-z0-9_-]+)/i);
    if (mOrder) orderId = mOrder[1];

    const mAwb = fullText.match(/\b(FMPP\d{9,16}|FMPC\d{9,16}|FKG\d{9,16}|FMPL\d{9,16})\b/i) ||
                 fullText.match(/AWB\s*No\.?\s*[:#]?\s*([A-Za-z0-9_-]{8,22})/i);
    if (mAwb) awb = mAwb[1];

    let headerIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].text.toLowerCase();
      if (l.includes('sku id') || (l.includes('sku') && (l.includes('description') || l.includes('qty')))) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex !== -1) {
      for (let i = headerIndex + 1; i < lines.length; i++) {
        const line = lines[i];
        const lText = line.text.trim();
        const lLower = lText.toLowerCase();

        if (lLower.includes('tax invoice') || lLower.includes('retail invoice') || 
            lLower.includes('not for resale') || lLower.includes('fmp') ||
            lLower.includes('ordered through') || lLower.includes('awb no') ||
            line.y < 450) {
          break;
        }

        let rowSku = '';
        let rowDesc = '';
        let rowQty = 1;

        if (lText.includes('|')) {
          const parts = lText.split('|').map(p => p.trim());
          let p0 = parts[0].replace(/^\d+\s+/, '').trim();
          if (p0) {
            rowSku = p0;
          } else if (parts.length > 1) {
            rowSku = parts[1].replace(/^\d+\s+/, '').trim();
          }

          if (parts.length > 1 && rowSku !== parts[1]) {
            rowDesc = parts[1].replace(/\s+\d+\s*$/, '').trim();
          }

          const endQtyMatch = lText.match(/\s+(\d+)\s*$/);
          if (endQtyMatch) {
            rowQty = parseInt(endQtyMatch[1], 10) || 1;
          }
        } else {
          const m = lText.match(/^\d+\s+(.*?)(?:\s+(\d+))?$/);
          if (m) {
            rowSku = m[1].trim();
            if (m[2]) rowQty = parseInt(m[2], 10) || 1;
          }
        }

        rowSku = rowSku.replace(/[|].*$/, '').trim();
        if (rowSku && !/^(?:free|pack|total|handling fee|taxable|gstin|std|cod|prepaid|ordered through|invoice)/i.test(rowSku)) {
          if (rowSku.length > 1 && rowSku.toLowerCase() !== 'id' && rowSku.toLowerCase() !== 'description') {
            items.push({ sku: rowSku, name: rowDesc, qty: rowQty });
          }
        }
      }
    }

    if (items.length > 0) {
      sku = items.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      productName = items.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : it.sku).filter(Boolean).join(', ');
      quantity = items.reduce((s, it) => s + it.qty, 0);
    }

    return { orderId, productName, sku, quantity, awb, items };
  }

  static _extractUniversal(textItems, lines, fullText, lower) {
    let orderId = '';
    let sku = '';
    let productName = '';
    let quantity = 1;
    let awb = '';
    const items = [];

    const orderPatterns = [
      /\b(29817[A-Za-z0-9_-]{4,25})\b/i,
      /\b(OD\d{10,22})\b/i,
      /\b(\d{3}-\d{7}-\d{7})\b/,
      /\b(?:Order\s*(?:ID|No|Number|#)[\s:#]+)([A-Za-z0-9_-]{4,25})\b/i,
      /\b(?:Invoice\s*(?:No|Number|#)[\s:#]+)([A-Za-z0-9_-]{4,25})\b/i,
      /\b(?:Ref\s*(?:ID|No|Number|#)[\s:#]+)([A-Za-z0-9_-]{4,25})\b/i,
      /#(\d{4,10})\b/
    ];

    for (const pattern of orderPatterns) {
      const match = fullText.match(pattern);
      if (match && match[1]) {
        orderId = match[1].trim();
        break;
      }
    }

    // Tabular extraction first
    const tableResult = this._extractTableItems(lines, textItems);
    if (tableResult && tableResult.length > 0) {
      items.push(...tableResult);
      sku = items.map(it => it.sku ? `${it.sku}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      productName = items.map(it => it.name ? `${it.name}${it.qty > 1 ? ` (${it.qty})` : ''}` : '').filter(Boolean).join(', ');
      quantity = items.reduce((s, it) => s + it.qty, 0);
    } else {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const lText = line.text;
        const lLower = lText.toLowerCase();

        // Check for Meesho-style Product Details row in universal fallback
        if (lLower.includes('sku') && lLower.includes('size') && (lLower.includes('qty') || lLower.includes('order'))) {
          if (i + 1 < lines.length) {
            const nextRow = lines[i + 1].text.trim();
            const mRow = nextRow.match(/^(.+?)\s+(Free\s*Size|[SMLX|0-9]+|NA|FS|[A-Za-z0-9]+)\s+(\d+)\s+([A-Za-z0-9\s/-]+?)\s+([A-Za-z0-9_-]{8,35})$/i);
            if (mRow) {
              if (!sku) sku = mRow[1].trim();
              if (!orderId) orderId = mRow[5].trim();
              quantity = parseInt(mRow[3], 10) || 1;
            }
          }
        }

        if (lLower.includes('sku') || lLower.includes('item code') || lLower.includes('product code')) {
          const sMatch = lText.match(/(?:SKU\s*(?:ID|Code|#)?|Item\s*Code|Product\s*Code|Supplier\s*SKU|MSKU)\s*[:#=-]?\s*([A-Za-z0-9_.\-\/ ]+)/i);
          if (sMatch && !sku) {
            let rawSku = sMatch[1].replace(/^(?:id|code|number|no|details|description|qty|title)\b/i, '').trim();
            const invalidWords = ['id', 'code', 'name', 'number', 'no', 'details', 'description', 'qty', 'title'];
            if (rawSku && !invalidWords.includes(rawSku.toLowerCase()) && !rawSku.toLowerCase().includes('description')) {
              sku = rawSku;
            }
          }
        }

        if (
          lLower.includes('product') || lLower.includes('item name') || lLower.includes('item desc') ||
          lLower.includes('item:') || lLower.includes('items:') || lLower.includes('item(s)') ||
          lLower.includes('description') || lLower.includes('contents') || lLower.includes('commodity')
        ) {
          const pMatch = lText.match(/(?:Product\s*(?:Name|Description|Desc)?|Item\s*(?:Name|Description|Desc)?|Item\(s\)|Items|Item|Description|Desc|Contents|Commodity)\s*[:#=-]?\s*([^\n|;]+)/i);
          if (pMatch && !productName) {
            let rawProd = pMatch[1].replace(/\b(?:qty|quantity)\s*[:=]?\s*\d+\b/gi, '').trim();
            if (!rawProd.toLowerCase().includes('amount') && !/^(?:sku|details|hsn|total)$/i.test(rawProd) && rawProd.length > 1) {
              productName = rawProd;
            }
          }
        }

        const qMatch = lText.match(/\b(?:Qty|Quantity|Units|Pcs)\s*[:#=-]?\s*(\d+)\b/i);
        if (qMatch) quantity = parseInt(qMatch[1], 10) || quantity;
      }
    }

    const awbMatch = fullText.match(/\b(?:AWB|Waybill|Tracking)\s*(?:No|Number|#)?\s*[:#]?\s*([A-Za-z0-9_-]{8,25})\b/i) ||
                     fullText.match(/\b(14\d{10,13}|23\d{10,13}|\d{12,14})\b/);
    if (awbMatch && !this._isGstin(awbMatch[1])) {
      awb = awbMatch[1];
    }

    return { orderId, productName, sku, quantity, awb, items };
  }

  /* ==========================================================================
     LINE FORMATTER & CLEANERS
     ========================================================================== */
  static _extractStructuredLines(textItems) {
    if (!textItems || textItems.length === 0) return [];

    const sorted = [...textItems]
      .filter(it => it.str && it.str.trim() && it.transform)
      .sort((a, b) => b.transform[5] - a.transform[5]);

    const lines = [];
    let currentLine = null;

    sorted.forEach(it => {
      const y = it.transform[5];
      const x = it.transform[4];

      if (!currentLine || Math.abs(currentLine.y - y) > 4) {
        if (currentLine) {
          currentLine.items.sort((a, b) => a.x - b.x);
          currentLine.text = currentLine.items.map(i => i.str).join(' ');
          lines.push(currentLine);
        }
        currentLine = { y, items: [{ str: it.str, x }] };
      } else {
        currentLine.items.push({ str: it.str, x });
      }
    });

    if (currentLine) {
      currentLine.items.sort((a, b) => a.x - b.x);
      currentLine.text = currentLine.items.map(i => i.str).join(' ');
      lines.push(currentLine);
    }

    return lines;
  }

  static _cleanSKU(sku) {
    if (!sku) return '';
    return sku
      .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\uFFFD]/g, '-')
      .replace(/([a-zA-Z0-9])\?([a-zA-Z0-9])/g, '$1-$2')
      .replace(/^(?:SKU|Item Code|Product Code|Supplier SKU|SKU ID)\s*[:#]?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  static _cleanProductName(name) {
    if (!name) return '';
    return name
      .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\uFFFD]/g, '-')
      .replace(/([a-zA-Z0-9])\?([a-zA-Z0-9])/g, '$1-$2')
      .replace(/^(?:Product|Item Name|Item Description|Description|Title)\s*[:#]?\s*/i, '')
      .replace(/Qty\s*[:=]?\s*\d+/gi, '')
      .replace(/[|].*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  static _createDefaultOrder(fileName, pageNumber) {
    return {
      id: `${fileName}_p${pageNumber}_${Date.now()}`,
      fileName,
      pageNumber,
      courier: '',
      orderId: '',
      productName: '',
      sku: '',
      quantity: 1,
      items: [],
      platform: '',
      awb: '',
      city: '',
      timestamp: Date.now()
    };
  }
}

// Global exposure
if (typeof window !== 'undefined') {
  window.OrderFlowExtractor = OrderFlowExtractor;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = OrderFlowExtractor;
}
