/**
 * ShipCrop – Multi-Platform Shipment Label Detection & Organizer
 * Phase 1 Supported Platforms: Meesho, Amazon, Flipkart, Healthmug
 * 
 * Complete Integration of Existing Platform Croppers:
 * 1. Strict Platform Detection (Layout, Text, Barcodes, AWBs, Shipping Routing)
 * 2. Non-Label & Invoice Exclusion (Tax Invoices, Order Summaries, Unrelated Docs)
 * 3. Cross-Page Indexing (Healthmug multi-SKUs, Amazon order details)
 * 4. Platform-Specific Cropping Rules:
 *    - Amazon: 100 × 150 mm label, Easy Ship / ATS rules, Tax invoice exclusion
 *    - Flipkart: 100 × 150 mm / 75 × 125 mm label, Tax invoice exclusion
 *    - Healthmug: 115 × 163 mm label, GST invoice cut, ATS safe blank-space checkbox + SKU/Qty auto-fill
 *    - Meesho: Auto-fit label, Customer Slip preserved, Tax invoice cut along dashed line
 * 5. Multi-PDF Batch Processing & Separation
 * 6. Separate Lossless Vector PDF Generation per Platform (Meesho_Shipment_Labels.pdf, etc.)
 * 7. Download Individual PDFs, Download All (ZIP), and Master PDF
 * 8. Processing Summary Dashboard (Counts, Metrics, Unidentified / Invoice Page Review)
 */

(function (global) {
  'use strict';

  // Supported Phase 1 Platforms Registry
  const PLATFORMS_CONFIG = {
    meesho: {
      id: 'meesho',
      name: 'Meesho',
      outputFileName: 'ShipCrop_Meesho_Labels.pdf',
      badgeColor: '#EC4899',
      badgeBg: '#FDF2F8',
      iconText: 'M',
      description: 'Meesho Logistics / Fashnear Delivery Labels (Customer Slip Preserved)'
    },
    amazon: {
      id: 'amazon',
      name: 'Amazon',
      outputFileName: 'ShipCrop_Amazon_Labels.pdf',
      badgeColor: '#F59E0B',
      badgeBg: '#FFFBEB',
      iconText: 'A',
      description: 'Amazon Easy Ship, ATS & Self-Ship (100 × 150 mm, Invoice Cut)'
    },
    flipkart: {
      id: 'flipkart',
      name: 'Flipkart',
      outputFileName: 'ShipCrop_Flipkart_Labels.pdf',
      badgeColor: '#2563EB',
      badgeBg: '#EFF6FF',
      iconText: 'FK',
      description: 'Flipkart & Ekart Logistics Shipping Labels (Tax Invoice Excluded)'
    },
    healthmug: {
      id: 'healthmug',
      name: 'Healthmug',
      outputFileName: 'ShipCrop_Healthmug_Labels.pdf',
      badgeColor: '#059669',
      badgeBg: '#ECFDF5',
      iconText: 'HM',
      description: 'Healthmug Dispatch Slips (115 × 163 mm, SKU & Qty Auto-Fill)'
    }
  };

  class ShipCropPlatformOrganizer {
    constructor(options = {}) {
      this.options = options;
      this.platforms = { ...PLATFORMS_CONFIG };
      this.reset();
    }

    reset() {
      this.uploadedFiles = [];
      this.totalPdfsCount = 0;
      this.totalLabelsCount = 0;
      this.batches = {
        meesho: [],
        amazon: [],
        flipkart: [],
        healthmug: [],
        unidentified: []
      };
      this.generatedPdfs = {};
      this.invoicePages = [];
      this.invoicesPdfBytes = null;
      this.invoicesCount = 0;
      this.courierBatches = {};
      this.generatedCourierPdfs = {};
      this.isSortCourier = true;
      this.isSortProduct = false;
      this.masterPdfBytes = null;
      this.zipBytes = null;
      this.isProcessing = false;
    }

    /**
     * Future Extension Hook: Register new platforms easily in Phase 2+
     */
    registerPlatform(id, config) {
      if (!id || !config) return;
      this.platforms[id] = { id, ...config };
      if (!this.batches[id]) this.batches[id] = [];
    }

    /**
     * Inspect text and text items to determine if a page is a pure invoice or non-shipping document.
     */
    static isPureInvoiceOrNonLabel(fullText, textItems = []) {
      const lower = (fullText || '').toLowerCase().trim();
      const compressed = lower.replace(/[\s\-_]/g, '');

      if (!lower || lower.length < 15) {
        return { isNonLabel: true, docType: 'Blank / Empty Page', reason: 'Page has insufficient text or is empty' };
      }

      // Check for tax invoice headers
      const hasInvoiceHeader = (
        lower.includes('tax invoice') ||
        lower.includes('bill of supply') ||
        lower.includes('retail invoice') ||
        lower.includes('gst invoice') ||
        lower.includes('gst/ invoice/bill') ||
        lower.includes('cash memo') ||
        lower.includes('original for recipient') ||
        lower.includes('duplicate for transporter') ||
        lower.includes('triplicate for supplier')
      );

      // Financial and tabular invoice markers
      const hasInvoiceTableSignals = (
        lower.includes('authorized signatory') ||
        lower.includes('amount in words') ||
        lower.includes('signature') ||
        lower.includes('taxable value') ||
        (lower.includes('cgst') && lower.includes('sgst')) ||
        (lower.includes('hsn') && (lower.includes('total') || lower.includes('rate') || lower.includes('taxable'))) ||
        (lower.includes('description') && (lower.includes('unit price') || lower.includes('gross amount') || lower.includes('taxable value')))
      );

      // Dedicated courier routing and physical shipping label attributes:
      const hasShippingLabel = (
        lower.includes('delivery station') ||
        lower.includes('deliverystation') ||
        lower.includes('sortzone') ||
        lower.includes('sort zone') ||
        lower.includes('pdd') ||
        lower.includes('easy ship') ||
        lower.includes('easyship') ||
        lower.includes('atspl') ||
        lower.includes('ats logistics') ||
        lower.includes('amazon shipping') ||
        lower.includes('self-ship') ||
        lower.includes('self ship') ||
        /\b(37\d{10}|TBA\d{10,14})\b/i.test(fullText) ||
        lower.includes('delhivery') ||
        lower.includes('blue dart') ||
        lower.includes('dtdc') ||
        lower.includes('india post') ||
        lower.includes('speed post') ||
        lower.includes('xpressbees') ||
        lower.includes('ecom express') ||
        lower.includes('shadowfax') ||
        lower.includes('valmo') ||
        lower.includes('healthmug') ||
        lower.includes('health & beauty') ||
        lower.includes('health and beauty') ||
        /\bhmtsd\d+/i.test(lower) ||
        /\bod26\d{6,}\b/i.test(lower) ||
        lower.includes('ordered through healthmug') ||
        lower.includes('ordered from: healthmug') ||
        lower.includes('ordered from healthmug') ||
        lower.includes('ordered through flipkart') ||
        lower.includes('ekart logistics') ||
        lower.includes('instakart') ||
        lower.includes('ekart') ||
        lower.includes('fkg') ||
        lower.includes('fmpp') ||
        lower.includes('fmpc') ||
        (!/\bod26\d{10,18}\b/i.test(lower) && /\bod[1345]\d{15,20}\b/i.test(lower)) ||
        lower.includes('meesho') ||
        lower.includes('fashnear') ||
        lower.includes('supplier copy') ||
        lower.includes('customer slip') ||
        lower.includes('sub order') ||
        lower.includes('sub-order') ||
        lower.includes('suborder') ||
        lower.includes('destination code') ||
        lower.includes('dest code') ||
        lower.includes('dest:') ||
        lower.includes('return code') ||
        lower.includes('ret code') ||
        lower.includes('ret:') ||
        lower.includes('if undelivered, return to') ||
        lower.includes('if undelivered return to') ||
        lower.includes('check the payable amount') ||
        lower.includes('donotcollectcash') ||
        lower.includes('do not collect cash') ||
        /\b\d{18,20}(?:_\d+)?\b/.test(lower) ||
        (lower.includes('destination code') && lower.includes('return code')) ||
        (lower.includes('supplier copy') && lower.includes('customer address')) ||
        (lower.includes('customer address') && (lower.includes('product details') || lower.includes('destination') || lower.includes('return') || lower.includes('order'))) ||
        (lower.includes('product details') && (lower.includes('sku') || lower.includes('size') || lower.includes('qty'))) ||
        (lower.includes('customer self declaration') && lower.includes('end user consumption')) ||
        (/\b\d{3}-\d{7}-\d{7}\b/.test(lower) && (lower.includes('ship to:') || lower.includes('deliver to:')) && (lower.includes('awb') || lower.includes('courier') || lower.includes('package') || lower.includes('weight') || lower.includes('standard') || lower.includes('express')))
      );

      // A page is a pure invoice ONLY IF it has invoice headers AND invoice table signals AND NO shipping label!
      if (hasInvoiceHeader && hasInvoiceTableSignals && !hasShippingLabel) {
        let invType = 'Tax Invoice / Bill of Supply';
        if (lower.includes('amazon') || /\b\d{3}-\d{7}-\d{7}\b/.test(lower) || lower.includes('sold on: www.amazon.in')) {
          invType = 'Amazon Tax Invoice';
        } else if (lower.includes('healthmug') || lower.includes('hmtsd') || lower.includes('gst/ invoice/bill')) {
          invType = 'Healthmug GST Bill';
        } else if (lower.includes('flipkart') || lower.includes('ekart') || lower.includes('instakart')) {
          invType = 'Flipkart Retail Invoice';
        } else if (lower.includes('meesho') || lower.includes('fashnear')) {
          invType = 'Meesho Tax Bill';
        }

        return {
          isNonLabel: true,
          isInvoice: true,
          docType: invType,
          reason: `${invType} (excluded from shipping labels)`
        };
      }

      // Check for Order Summary / Pack Slip only without shipping label
      if ((lower.includes('order summary') || lower.includes('packing slip')) && !hasShippingLabel) {
        return {
          isNonLabel: true,
          isInvoice: true,
          docType: 'Order Summary / Packing Slip',
          reason: 'Order Summary / Packing Slip (not a courier shipping label)'
        };
      }

      return { isNonLabel: false };
    }

    /**
     * Strictly detect whether a page is one of the Phase 1 supported platforms:
     * Meesho, Amazon, Flipkart, Healthmug
     */
    static detectPagePlatform(fullText, textItems = [], fileName = '', pageNum = 1) {
      const lower = (fullText || '').toLowerCase();
      const compressed = lower.replace(/[\s\-_]/g, '');
      const fileLower = (fileName || '').toLowerCase();

      // Step 1: Pre-check for pure invoices / non-labels
      const invoiceCheck = this.isPureInvoiceOrNonLabel(fullText, textItems);
      if (invoiceCheck.isNonLabel) {
        return {
          platform: null,
          isLabel: false,
          isInvoice: Boolean(invoiceCheck.isInvoice),
          docType: invoiceCheck.docType,
          reason: invoiceCheck.reason
        };
      }

      // Step 2: Strict Brand & Routing checks

      // 1. Flipkart Brand & Logistics checks (OD... / FMP... / Ekart / Instakart)
      // 1. Healthmug Brand checks (HMTSD, Healthmug, OD26...)
      const hasHealthmugBrand = (
        compressed.includes('healthmug') ||
        compressed.includes('healthmugcom') ||
        compressed.includes('orderedthroughhealthmug') ||
        compressed.includes('orderedfromhealthmug') ||
        compressed.includes('healthmugproducts') ||
        compressed.includes('healthmugindia') ||
        compressed.includes('healthmugtechnologies') ||
        lower.includes('hmtsd') ||
        /\bhmtsd\d+/i.test(lower) ||
        /\bod26\d{10,18}\b/i.test(lower) ||
        (fileLower.includes('healthmug') && (lower.includes('ship') || lower.includes('awb') || lower.includes('order')))
      );

      // 2. Flipkart Brand & Logistics checks (OD... / FMP... / Ekart / Instakart) - Excludes Healthmug
      const hasFlipkartBrand = !hasHealthmugBrand && (
        compressed.includes('flipkart') ||
        compressed.includes('instakart') ||
        lower.includes('flipkart internet') ||
        lower.includes('flipkart logistics') ||
        lower.includes('ordered through flipkart') ||
        (!/\bod26\d{10,18}\b/i.test(lower) && /\bod[1345]\d{15,20}\b/i.test(lower))
      );
      const hasEkartTracking = !hasHealthmugBrand && (
        compressed.includes('ekart') ||
        compressed.includes('e-kart') ||
        /fmp[a-z0-9]{5,}/i.test(compressed) ||
        /fkg[a-z0-9]+/i.test(compressed) ||
        (lower.includes('ekart logistics') && (lower.includes('awb') || lower.includes('ship to')))
      );

      // 3. Amazon Brand & Order ID checks (Easy Ship, ATS, Self-Ship, ASSPL) - Excludes Healthmug
      const hasAmazonBrand = !hasHealthmugBrand && (
        compressed.includes('easyship') ||
        compressed.includes('amazonseller') ||
        compressed.includes('atspl') ||
        compressed.includes('atslogistics') ||
        compressed.includes('amazonshipping') ||
        lower.includes('sold on: www.amazon.in') ||
        lower.includes('sold on amazon') ||
        compressed.includes('amazon.in') ||
        compressed.includes('asspl') ||
        (compressed.includes('amazon') && !compressed.includes('healthmug')) ||
        /\b\d{3}-\d{7}-\d{7}\b/.test(lower) ||
        /\b(37\d{10}|TBA\d{10,14})\b/i.test(lower) ||
        (compressed.includes('sortzone') && (compressed.includes('deliverystation') || compressed.includes('sector'))) ||
        (lower.includes('pdd:') || (/\bsur\b/i.test(lower) && lower.includes('pdd'))) ||
        (lower.includes('customer self declaration') && lower.includes('end user consumption')) ||
        (fileLower.includes('amazon') && !fileLower.includes('healthmug') && (lower.includes('ship to') || lower.includes('awb') || lower.includes('order id') || lower.includes('order no')))
      );

      // 4. Meesho Brand & Specific Slip checks (Valmo, Supplier Copy, Customer Slip, Sub Order, Fashnear, Meesho)
      const hasMeeshoBrand = !hasHealthmugBrand && !hasFlipkartBrand && (
        compressed.includes('meesho') ||
        compressed.includes('fashnear') ||
        compressed.includes('valmo') ||
        compressed.includes('suppliercopy') ||
        compressed.includes('customerslip') ||
        compressed.includes('suborder') ||
        compressed.includes('suborderno') ||
        compressed.includes('suborderid') ||
        compressed.includes('checkthepayableamountontheapp') ||
        compressed.includes('donotcollectcash') ||
        compressed.includes('otherchargesarechargesthatareapplicabletoyourorder') ||
        compressed.includes('chargesforlogisticsfee') ||
        (/\b\d{18,20}(?:_\d+)?\b/.test(lower) && (compressed.includes('pickup') || compressed.includes('taxinvoice') || compressed.includes('customeraddress') || compressed.includes('suppliercopy')))
      );

      if (hasHealthmugBrand) {
        return {
          platform: 'healthmug',
          isLabel: true,
          confidence: 'high',
          reason: 'Matched Healthmug dispatch slip / HMTSD order markers'
        };
      }

      if (hasFlipkartBrand) {
        return {
          platform: 'flipkart',
          isLabel: true,
          confidence: 'high',
          reason: 'Matched Flipkart brand / OD order format'
        };
      }

      if (hasAmazonBrand) {
        return {
          platform: 'amazon',
          isLabel: true,
          confidence: 'high',
          reason: 'Matched Amazon shipment format (Easy Ship / ATS / Self-Ship)'
        };
      }

      if (hasMeeshoBrand) {
        return {
          platform: 'meesho',
          isLabel: true,
          confidence: 'high',
          reason: 'Matched Meesho shipping slip / Fashnear Delivery / Customer Copy'
        };
      }

      if (hasEkartTracking) {
        return {
          platform: 'flipkart',
          isLabel: true,
          confidence: 'high',
          reason: 'Matched Ekart logistics tracking / FMP barcode'
        };
      }

      // Generic layout fallback for Meesho (Dest + Return codes + Customer Address ONLY if no other platform matched)
      if (
        !hasFlipkartBrand && !hasHealthmugBrand && !hasAmazonBrand && !hasEkartTracking &&
        ((lower.includes('destination code') || lower.includes('dest code') || lower.includes('dest:')) &&
         (lower.includes('return code') || lower.includes('ret code') || lower.includes('ret:')) &&
         lower.includes('customer address'))
      ) {
        return {
          platform: 'meesho',
          isLabel: true,
          confidence: 'medium',
          reason: 'Matched Meesho customer slip layout (Dest + Return codes)'
        };
      }

      // Step 3: Filename fallbacks
      if (fileLower.includes('meesho') || fileLower.includes('sub_order') || fileLower.includes('suborder') || fileLower.includes('valmo')) {
        return { platform: 'meesho', isLabel: true, confidence: 'medium', reason: 'Matched Meesho filename keywords' };
      }
      if (fileLower.includes('healthmug')) {
        return { platform: 'healthmug', isLabel: true, confidence: 'medium', reason: 'Matched Healthmug filename keywords' };
      }
      if (fileLower.includes('flipkart') || fileLower.includes('ekart') || fileLower.includes('instakart')) {
        return { platform: 'flipkart', isLabel: true, confidence: 'medium', reason: 'Matched Flipkart filename keywords' };
      }
      if (fileLower.includes('amazon') || fileLower.includes('easyship')) {
        return { platform: 'amazon', isLabel: true, confidence: 'medium', reason: 'Matched Amazon filename keywords' };
      }

      // Step 4: Unidentified or unsupported
      return {
        platform: null,
        isLabel: false,
        isUnsupported: true,
        reason: 'Unidentified format or unsupported platform (Phase 1 supports Meesho, Amazon, Flipkart, Healthmug)'
      };
    }

    /**
     * Compute fallback crop box for the detected platform when standalone.
     */
    static getPlatformCropBox(platformId, textItems, originalWidth, originalHeight) {
      const W = originalWidth || 595.28;
      const H = originalHeight || 841.89;
      const isPreCroppedThermal = (W <= 450 && H <= 650);

      switch (platformId) {
        case 'amazon': {
          if (isPreCroppedThermal) {
            return { x: 0, y: 0, width: 1.0, height: 1.0, pageWidth: W, pageHeight: H, targetSize: '100 × 150 mm', courier: 'Amazon Shipping' };
          }
          const hasTaxInvoice = (textItems && textItems.length > 0) && textItems.some(it => {
            const s = (it.str || '').toLowerCase();
            return (it.transform && it.transform[5] < H * 0.52) && (
              s.includes('tax invoice') || s.includes('retail invoice') || s.includes('bill of supply')
            );
          });
          if (!hasTaxInvoice) {
            return { x: 0, y: 0, width: 1.0, height: 1.0, pageWidth: W, pageHeight: H, targetSize: '100 × 150 mm', courier: 'Amazon Shipping' };
          }
          // Amazon Easy Ship standard top half boundary: minX ~15, maxX ~W-15, labelBottomY ~380, labelTopY ~828
          const minX = 15.0;
          const maxX = W - 15.0;
          const labelBottomY = 380.0;
          const labelTopY = 828.0;
          return {
            x: minX / W,
            y: (H - labelTopY) / H,
            width: (maxX - minX) / W,
            height: (labelTopY - labelBottomY) / H,
            pageWidth: W,
            pageHeight: H,
            targetSize: '100 × 150 mm',
            courier: 'Amazon Shipping'
          };
        }

        case 'flipkart': {
          if (isPreCroppedThermal) {
            return { x: 0, y: 0, width: 1.0, height: 1.0, pageWidth: W, pageHeight: H, targetSize: '75 × 125 mm', courier: 'Ekart' };
          }
          // Flipkart top label crop: top 28.89 pt, bottom 461 pt, left 191 pt, right 191.28 pt
          return {
            x: 191.0 / W,
            y: 28.89 / H,
            width: (W - 191.0 - 191.28) / W,
            height: (H - 28.89 - 461.0) / H,
            pageWidth: W,
            pageHeight: H,
            targetSize: '75 × 125 mm',
            courier: 'Ekart'
          };
        }

        case 'meesho': {
          if (isPreCroppedThermal) {
            return { x: 0, y: 0, width: 1.0, height: 1.0, pageWidth: W, pageHeight: H, targetSize: 'Auto-Fit (Complete Label)', courier: 'Meesho' };
          }
          // Meesho cuts tax invoice below at 504.46 pt from bottom
          return {
            x: 0,
            y: 0,
            width: 1.0,
            height: (H - 504.46) / H,
            pageWidth: W,
            pageHeight: H,
            targetSize: 'Auto-Fit (Complete Label)',
            courier: 'Meesho'
          };
        }

        case 'healthmug': {
          if (isPreCroppedThermal) {
            return { x: 0, y: 0, width: 1.0, height: 1.0, pageWidth: W, pageHeight: H, targetSize: '115 × 163 mm', courier: 'ATS' };
          }
          return {
            x: 136.82 / W,
            y: 24.29 / H,
            width: (W - 136.82 - 137.10) / W,
            height: (H - 24.29 - 369.98) / H,
            pageWidth: W,
            pageHeight: H,
            targetSize: '115 × 163 mm',
            courier: 'ATS'
          };
        }

        default:
          return { x: 0, y: 0, width: 1.0, height: 1.0, pageWidth: W, pageHeight: H };
      }
    }

    /**
     * Batch process multiple PDF files in one session.
     * Integrates the complete existing functionality of Meesho, Amazon, Flipkart & Healthmug croppers.
     */
    async processMultiplePdfs(pdfFileList, onProgress = () => {}, deps = {}) {
      this.reset();
      this.isProcessing = true;

      const pdfjs = deps.pdfjsLib || (typeof window !== 'undefined' ? window.pdfjsLib : null);
      const PDFLib = deps.PDFLib || (typeof window !== 'undefined' ? window.PDFLib : null);
      const JSZip = deps.JSZip || (typeof window !== 'undefined' ? window.JSZip : null);
      const LabelDetector = deps.LabelDetector || (typeof window !== 'undefined' ? window.LabelDetector : null);
      const pdfEngine = deps.pdfEngine || (typeof window !== 'undefined' ? window.pdfEngine : null);
      const pastedHealthmugSKUs = deps.pastedHealthmugSKUs || (typeof window !== 'undefined' && window.shipCropApp ? window.shipCropApp.pastedHealthmugSKUs : []);

      if (!pdfjs) throw new Error('PDF.js library is required for text and layout scanning');
      if (!PDFLib) throw new Error('pdf-lib is required for lossless PDF document assembly');

      this.uploadedFiles = pdfFileList || [];
      this.totalPdfsCount = this.uploadedFiles.length;

      if (this.totalPdfsCount === 0) {
        this.isProcessing = false;
        return this.getSummary();
      }

      onProgress(5, `Validating ${this.totalPdfsCount} PDF file(s)...`, 'Preparing batch scanner');

      // Step 1: Scan and load all documents
      let totalPagesAcrossAll = 0;
      const loadedDocuments = [];

      for (let fIdx = 0; fIdx < this.uploadedFiles.length; fIdx++) {
        const fileObj = this.uploadedFiles[fIdx];
        const fileName = fileObj.name || `Document_${fIdx + 1}.pdf`;
        const buffer = fileObj.buffer;

        try {
          let uint8Data;
          if (buffer instanceof Uint8Array && buffer.constructor.name === 'Uint8Array') {
            uint8Data = new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
          } else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer)) {
            uint8Data = new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
          } else if (buffer instanceof ArrayBuffer) {
            uint8Data = new Uint8Array(buffer.slice(0));
          } else if (buffer && buffer.buffer instanceof ArrayBuffer) {
            const b = buffer.buffer;
            const offset = buffer.byteOffset || 0;
            const len = buffer.byteLength || (b.byteLength - offset);
            uint8Data = new Uint8Array(b.slice(offset, offset + len));
          } else {
            uint8Data = new Uint8Array(buffer);
          }

          // Pristine master copy for PDF-Lib (immune to worker detachment)
          const pristineBytes = uint8Data.slice(0);
          // Worker copy for PDF.js
          const workerBytes = uint8Data.slice(0);

          const docConfig = {
            data: workerBytes,
            useSystemFonts: false
          };
          if (typeof window !== 'undefined' && window.location) {
            try {
              docConfig.standardFontDataUrl = new URL('vendor/standard_fonts/', window.location.href).href;
              docConfig.cMapUrl = new URL('vendor/cmaps/', window.location.href).href;
              docConfig.cMapPacked = true;
              docConfig.nativeImageDecoderSupport = 'none';
            } catch (e) {}
          }

          const loadingTask = pdfjs.getDocument(docConfig);
          const pdfDoc = await loadingTask.promise;
          totalPagesAcrossAll += pdfDoc.numPages;
          loadedDocuments.push({
            fIdx,
            fileName,
            buffer: pristineBytes,
            pdfDoc,
            numPages: pdfDoc.numPages
          });
        } catch (err) {
          console.warn(`[ShipCrop Organizer] Could not parse file: ${fileName}`, err);
          this.batches.unidentified.push({
            fileName,
            pageNumber: 1,
            reason: `File corrupted or unreadable: ${err.message || 'Parse error'}`,
            isNonLabel: true
          });
        }
      }

      onProgress(15, `Scanning ${totalPagesAcrossAll} total pages across ${loadedDocuments.length} files...`, 'Building cross-page order indices');

      // Step 2: Cross-Page Order Indexing (Healthmug SKUs & Amazon Order Details)
      const amazonOrderIndex = {
        byOrderId: new Map(),
        byAwb: new Map(),
        byInvoiceNo: new Map(),
        byFilePage: new Map()
      };
      const healthmugOrderIndex = {
        byOrderId: new Map(),
        byAwb: new Map(),
        byFilePage: new Map()
      };

      // In-memory cache of extracted page text and items
      const docPagesData = [];

      for (const docEntry of loadedDocuments) {
        const { fIdx, fileName, buffer, pdfDoc, numPages } = docEntry;
        const pageMetas = [];

        for (let p = 1; p <= numPages; p++) {
          try {
            const page = await pdfDoc.getPage(p);
            const textContent = await page.getTextContent();
            const items = textContent.items || [];
            const fullText = items.map(it => it.str || '').join(' ');
            const viewport = page.getViewport({ scale: 1.0 });

            // Amazon Order Details Indexing
            if (LabelDetector && typeof LabelDetector.extractAmazonOrderDetails === 'function') {
              const details = LabelDetector.extractAmazonOrderDetails(items, fullText);
              if (details && details.items && details.items.length > 0) {
                if (details.orderId) amazonOrderIndex.byOrderId.set(details.orderId, details.items);
                if (details.awb) amazonOrderIndex.byAwb.set(details.awb, details.items);
                if (details.invoiceNo) amazonOrderIndex.byInvoiceNo.set(details.invoiceNo.toUpperCase(), details.items);
                amazonOrderIndex.byFilePage.set(`${fIdx}_${p}`, details.items);
              }
              if (p > 1 && details && details.isPureInvoicePage && details.items && details.items.length > 0) {
                const prevKey = `${fIdx}_${p - 1}`;
                if (!amazonOrderIndex.byFilePage.has(prevKey)) {
                  amazonOrderIndex.byFilePage.set(prevKey, details.items);
                }
              }
            }

            // Healthmug SKUs Indexing
            if (LabelDetector && typeof LabelDetector.extractAllHealthmugSKUs === 'function') {
              const hmItems = LabelDetector.extractAllHealthmugSKUs(items, viewport.width, viewport.height);
              if (hmItems && hmItems.length > 0) {
                const firstHm = hmItems[0];
                if (firstHm.orderId) healthmugOrderIndex.byOrderId.set(firstHm.orderId, hmItems);
                healthmugOrderIndex.byFilePage.set(`${fIdx}_${p}`, hmItems);
              }

              const isPureHealthmugInvoice = (
                (fullText.toLowerCase().includes('invoice/bill') || fullText.toLowerCase().includes('tax invoice') || fullText.toLowerCase().includes('gst/')) &&
                !fullText.toLowerCase().includes('awb') &&
                !/\b(37\d{10}|TBA\d{10,14}|7D\d{9,13}|13\d{11,13})\b/.test(fullText) &&
                !fullText.toLowerCase().includes('ship to') &&
                !fullText.toLowerCase().includes('delivery station')
              );
              if (p > 1 && isPureHealthmugInvoice && hmItems && hmItems.length > 0) {
                const prevKey = `${fIdx}_${p - 1}`;
                if (!healthmugOrderIndex.byFilePage.has(prevKey)) {
                  healthmugOrderIndex.byFilePage.set(prevKey, hmItems);
                }
              }
            }

            pageMetas.push({
              pNum: p,
              items,
              fullText,
              viewport,
              width: viewport.width,
              height: viewport.height
            });
          } catch (pe) {
            console.warn(`[ShipCrop Organizer] Text read error in ${fileName} p.${p}`, pe);
            pageMetas.push(null);
          }
        }

        docPagesData.push({
          fIdx,
          fileName,
          buffer,
          numPages,
          pageMetas
        });
      }

      onProgress(35, `Analyzing and classifying ${totalPagesAcrossAll} pages...`, 'Applying platform cropping rules');

      // Step 3: Classify and Crop Each Page Individually
      let processedPagesCount = 0;

      for (const docEntry of docPagesData) {
        const { fIdx, fileName, buffer, numPages, pageMetas } = docEntry;
        const fnLower = fileName.toLowerCase();

        // Determine document-level platform hints
        const isDocMeesho = (
          fnLower.includes('meesho') ||
          fnLower.includes('sub_order') ||
          fnLower.includes('suborder') ||
          fnLower.includes('sub-order') ||
          fnLower.includes('combined_slip') ||
          fnLower.includes('combinedslip') ||
          fnLower.includes('combined-slip') ||
          fnLower.includes('valmo') ||
          fnLower.includes('fashnear') ||
          pageMetas.some(pm => {
            const txt = (pm.fullText || '').toLowerCase();
            const comp = txt.replace(/[\s\-_]/g, '');
            return (
              comp.includes('meesho') ||
              comp.includes('fashnear') ||
              comp.includes('valmo') ||
              comp.includes('suppliercopy') ||
              comp.includes('customerslip') ||
              comp.includes('suborder') ||
              comp.includes('suborderno') ||
              comp.includes('suborderid') ||
              comp.includes('destinationcode') ||
              comp.includes('destcode') ||
              comp.includes('returncode') ||
              comp.includes('retcode') ||
              ((txt.includes('destination code') || txt.includes('dest code') || txt.includes('dest:')) &&
               (txt.includes('return code') || txt.includes('ret code') || txt.includes('ret:'))) ||
              (comp.includes('customeraddress') && (comp.includes('destination') || comp.includes('dest') || comp.includes('return') || comp.includes('productdetails') || comp.includes('suppliercopy'))) ||
              (comp.includes('productdetails') && (comp.includes('sku') || comp.includes('orderno') || comp.includes('size') || comp.includes('qty'))) ||
              (/\b\d{18,20}(?:_\d+)?\b/.test(txt) && (comp.includes('pickup') || comp.includes('destination') || comp.includes('dest') || comp.includes('return') || comp.includes('ret') || comp.includes('taxinvoice') || comp.includes('customeraddress') || comp.includes('productdetails') || comp.includes('suppliercopy'))) ||
              comp.includes('checkthepayableamountontheapp') ||
              comp.includes('donotcollectcash') ||
              comp.includes('otherchargesarechargesthatareapplicabletoyourorder') ||
              comp.includes('chargesforlogisticsfee')
            );
          })
        );

        const isDocHealthmug = !isDocMeesho && (
          fnLower.includes('healthmug') ||
          fnLower.includes('health_mug') ||
          fnLower.includes('health-mug') ||
          pageMetas.some(pm => {
            const txt = (pm.fullText || '').toLowerCase();
            const comp = txt.replace(/[\s\-_]/g, '');
            return (
              comp.includes('healthmug') ||
              comp.includes('healthmugcom') ||
              comp.includes('orderedthroughhealthmug') ||
              comp.includes('orderedfromhealthmug') ||
              comp.includes('healthmugproducts') ||
              comp.includes('healthmugindia') ||
              comp.includes('healthmugtechnologies') ||
              txt.includes('ordered through healthmug') ||
              txt.includes('ordered from: healthmug') ||
              txt.includes('hmtsd') ||
              /\bhmtsd\d+/i.test(txt) ||
              /\bod26\d{10,18}\b/i.test(txt)
            );
          })
        );

        const isDocFlipkart = !isDocHealthmug && (
          fnLower.includes('flipkart') ||
          pageMetas.some(pm => {
            const txt = (pm.fullText || '').toLowerCase();
            const comp = txt.replace(/[\s\-_]/g, '');
            return comp.includes('flipkart') || comp.includes('ekart') || (!/\bod26\d{10,18}\b/i.test(txt) && /\bod[1345]\d{15,20}\b/i.test(txt)) || /fmp[a-z0-9]{5,}/i.test(comp);
          })
        );

        const isDocAmazon = !isDocHealthmug && !isDocMeesho && !isDocFlipkart && (
          fnLower.includes('amazon') ||
          pageMetas.some(pm => {
            const txt = (pm.fullText || '').toLowerCase();
            const comp = txt.replace(/[\s\-_]/g, '');
            return (
              /\b\d{3}-\d{7}-\d{7}\b/.test(txt) ||
              /\b(37\d{10}|TBA\d{10,14})\b/.test(txt) ||
              comp.includes('amazon') ||
              comp.includes('easyship') ||
              comp.includes('atspl') ||
              comp.includes('atslogistics') ||
              txt.includes('sold on: www.amazon.in') ||
              txt.includes('sold on amazon') ||
              (comp.includes('deliverystation') && (comp.includes('sortzone') || comp.includes('sector')))
            );
          })
        );

        for (let pIdx = 0; pIdx < numPages; pIdx++) {
          processedPagesCount++;
          const pNum = pIdx + 1;
          const pageData = pageMetas[pIdx];

          const pct = 35 + Math.round((processedPagesCount / Math.max(1, totalPagesAcrossAll)) * 40);
          onProgress(pct, `Processing page ${processedPagesCount} of ${totalPagesAcrossAll}...`, `${fileName} (Page ${pNum})`);

          if (!pageData) {
            this.batches.unidentified.push({
              fileIndex: fIdx,
              fileName,
              pageNumber: pNum,
              reason: 'Page read failure or unreadable text',
              buffer
            });
            continue;
          }

          const { items, fullText, viewport, width, height } = pageData;

          // Identify platform
          let platformId = null;
          let detectionReason = '';

          // Check if page is a pure invoice / order summary / non-shipping page
          const invoiceCheck = ShipCropPlatformOrganizer.isPureInvoiceOrNonLabel(fullText, items);
          if (invoiceCheck.isNonLabel) {
            // Exception: If page has low text but belongs to an Amazon document (e.g. image/vector label on Page 1 while Page 2 is Amazon invoice)
            if (invoiceCheck.docType === 'Blank / Empty Page' && isDocAmazon && pNum === 1) {
              platformId = 'amazon';
              detectionReason = 'Amazon shipping label (vector / image layout paired with Amazon invoice)';
            } else {
              // Pure Tax Invoices are cleanly excluded from shipping labels (no unnecessary warning needed)
              // Invoice ON/OFF feature (Ship, 2026-12-09): invoice page record kar lo —
              // Multi invoice ON ho to ye alag ShipCrop_Invoices.pdf mein jayega
              if (invoiceCheck.isInvoice) {
                this.invoicePages.push({
                  fileIndex: fIdx, fileName, pageNumber: pNum, buffer,
                  docPlatform: isDocAmazon ? 'amazon' : (isDocHealthmug ? 'healthmug' : (isDocFlipkart ? 'flipkart' : (isDocMeesho ? 'meesho' : null)))
                });
              }
              continue;
            }
          }

          if (LabelDetector && typeof LabelDetector.identifyPDFPlatform === 'function') {
            const detectedId = LabelDetector.identifyPDFPlatform(fullText, fileName);
            if (detectedId && ['meesho', 'amazon', 'flipkart', 'healthmug'].includes(detectedId)) {
              platformId = detectedId;
            }
          }

          if (!platformId) {
            const staticDet = ShipCropPlatformOrganizer.detectPagePlatform(fullText, items, fileName, pNum);
            if (staticDet.isLabel && staticDet.platform && ['meesho', 'amazon', 'flipkart', 'healthmug'].includes(staticDet.platform)) {
              platformId = staticDet.platform;
              detectionReason = staticDet.reason;
            } else if (staticDet.isInvoice) {
              // Pure Tax Invoices are cleanly excluded from shipping labels
              // Invoice ON/OFF feature (Ship, 2026-12-09): record for optional inclusion
              this.invoicePages.push({
                fileIndex: fIdx, fileName, pageNumber: pNum, buffer,
                docPlatform: isDocAmazon ? 'amazon' : (isDocHealthmug ? 'healthmug' : (isDocFlipkart ? 'flipkart' : (isDocMeesho ? 'meesho' : null)))
              });
              continue;
            }
          }

          // Fallback to document-level detection if individual page didn't match specific strings
          if (!platformId) {
            if (isDocHealthmug) {
              platformId = 'healthmug';
              detectionReason = 'Document matched Healthmug shipment format';
            } else if (isDocMeesho) {
              platformId = 'meesho';
              detectionReason = 'Document matched Meesho shipment format';
            } else if (isDocFlipkart) {
              platformId = 'flipkart';
              detectionReason = 'Document matched Flipkart shipment format';
            } else if (isDocAmazon) {
              platformId = 'amazon';
              detectionReason = 'Document matched Amazon shipment format';
            }
          }

          // If unsupported platform or unidentified format:
          if (!platformId) {
            this.batches.unidentified.push({
              fileIndex: fIdx,
              fileName,
              pageNumber: pNum,
              docType: 'Unsupported Courier / Non-Label',
              reason: 'Unidentified format or unsupported platform (Phase 1 supports Meesho, Amazon, Flipkart, Healthmug)',
              isUnsupported: true,
              originalWidth: width,
              originalHeight: height,
              buffer,
              previewText: fullText.substring(0, 160)
            });
            continue;
          }

          // Matched supported platform: Apply exact cropping rules!
          let cropBoxResult = null;
          let matchedHealthmugItems = [];
          let matchedAmazonItems = [];

          // Retrieve matched Healthmug items
          if (platformId === 'healthmug') {
            if (pastedHealthmugSKUs && pastedHealthmugSKUs.length > 0) {
              matchedHealthmugItems = pastedHealthmugSKUs;
            } else {
              const mOrder = fullText.match(/\b(HMTSD\d+|HM-[A-Z0-9]+|OD26\d+)\b/i);
              const ordId = mOrder ? mOrder[1].toUpperCase() : null;
              if (ordId && healthmugOrderIndex.byOrderId.has(ordId)) {
                matchedHealthmugItems = healthmugOrderIndex.byOrderId.get(ordId);
              } else if (healthmugOrderIndex.byFilePage.has(`${fIdx}_${pNum}`)) {
                matchedHealthmugItems = healthmugOrderIndex.byFilePage.get(`${fIdx}_${pNum}`);
              } else if (healthmugOrderIndex.byFilePage.has(`${fIdx}_${pNum + 1}`)) {
                matchedHealthmugItems = healthmugOrderIndex.byFilePage.get(`${fIdx}_${pNum + 1}`);
              } else if (healthmugOrderIndex.byOrderId.size === 1) {
                matchedHealthmugItems = Array.from(healthmugOrderIndex.byOrderId.values())[0];
              }
            }
          }

          // Retrieve matched Amazon items
          if (platformId === 'amazon') {
            const mOrder = fullText.match(/\b\d{3}-\d{7}-\d{7}\b/);
            const ordId = mOrder ? mOrder[0] : null;
            if (ordId && amazonOrderIndex.byOrderId.has(ordId)) {
              matchedAmazonItems = amazonOrderIndex.byOrderId.get(ordId);
            } else if (amazonOrderIndex.byFilePage.has(`${fIdx}_${pNum}`)) {
              matchedAmazonItems = amazonOrderIndex.byFilePage.get(`${fIdx}_${pNum}`);
            }
          }

          // Execute platform-specific cropper
          if (LabelDetector) {
            try {
              if (platformId === 'healthmug' && typeof LabelDetector.cropHealthmug === 'function') {
                cropBoxResult = LabelDetector.cropHealthmug(items, width, height, [0, 0, width, height], matchedHealthmugItems);
              } else if (platformId === 'amazon' && typeof LabelDetector.cropAmazon === 'function') {
                cropBoxResult = LabelDetector.cropAmazon(items, width, height, matchedAmazonItems);
              } else if (platformId === 'flipkart' && typeof LabelDetector.cropFlipkart === 'function') {
                cropBoxResult = LabelDetector.cropFlipkart(items, width, height);
              } else if (platformId === 'meesho' && typeof LabelDetector.cropMeesho === 'function') {
                cropBoxResult = LabelDetector.cropMeesho(items, width, height);
              }
            } catch (cropErr) {
              console.warn(`[ShipCrop Organizer] Cropper error on ${fileName} p.${pNum}`, cropErr);
            }
          }

          // Fallback crop box if LabelDetector was not available or threw
          if (!cropBoxResult) {
            cropBoxResult = ShipCropPlatformOrganizer.getPlatformCropBox(platformId, items, width, height);
          }

          const platManager = (typeof platformManager !== 'undefined' && platformManager?.get) ? platformManager : null;
          const platObj = platManager?.get(platformId) || {
            id: platformId,
            name: this.platforms[platformId]?.name || platformId,
            customWidth: platformId === 'meesho' ? null : (platformId === 'flipkart' ? 75 : (platformId === 'healthmug' ? 115 : 100)),
            customHeight: platformId === 'meesho' ? null : (platformId === 'flipkart' ? 125 : (platformId === 'healthmug' ? 163 : 150)),
            outputSize: platformId === 'meesho' ? 'auto' : (platformId === 'flipkart' ? '75x125' : (platformId === 'healthmug' ? '115x163' : '100x150')),
            unit: 'mm',
            targetSize: this.platforms[platformId]?.targetSize || (platformId === 'meesho' ? 'Auto-Fit (Complete Label)' : (platformId === 'flipkart' ? '75 × 125 mm' : (platformId === 'healthmug' ? '115 × 163 mm' : '100 × 150 mm')))
          };

          let meta = null;
          if (LabelDetector && typeof LabelDetector.extractPageMetadata === 'function') {
            meta = LabelDetector.extractPageMetadata(items, fullText, platformId, fileName, pNum);
          }
          let courierName = meta?.courier || cropBoxResult?.courier;
          if (!courierName || courierName === 'Standard Courier') {
            if (LabelDetector && typeof LabelDetector.detectCourier === 'function') {
              courierName = LabelDetector.detectCourier(fullText);
            }
          }
          if ((platformId === 'amazon' || (fullText && fullText.toLowerCase().includes('| qty:'))) && (!courierName || courierName === 'Standard Courier')) {
            courierName = 'Amazon Shipping';
          }
          if (platformId === 'flipkart' && (!courierName || courierName === 'Standard Courier')) {
            courierName = 'Ekart Logistics';
          }
          if (platformId === 'healthmug' && (!courierName || courierName === 'Standard Courier')) {
            courierName = 'ATS';
          }
          if (!courierName || courierName === 'Standard Courier') {
            courierName = (platformId === 'meesho' ? 'Delhivery' : 'Standard Courier');
          }
          const skuVal = cropBoxResult?.sku || (meta?.sku && meta.sku !== '-' ? meta.sku : '');

          const pageEntry = {
            fileIndex: fIdx,
            fileName,
            sourceFileName: fileName,
            pageNumber: pNum,
            filePageNum: pNum,
            pageNum: pNum,
            platform: platObj,
            platformId: platformId,
            platformName: this.platforms[platformId]?.name || platformId,
            buffer,
            rawBuffer: buffer,
            textItems: items,
            box: cropBoxResult.box || cropBoxResult,
            mask: cropBoxResult.mask || cropBoxResult.box?.mask,
            overlayText: cropBoxResult.overlayText || cropBoxResult.box?.overlayText,
            courier: courierName,
            sku: skuVal,
            orderId: meta?.orderId || '-',
            awb: meta?.awb || '-',
            originalWidth: width,
            originalHeight: height,
            previewText: fullText.substring(0, 160)
          };

          this.batches[platformId].push(pageEntry);
          this.totalLabelsCount++;
        }
      }

      onProgress(75, 'Generating platform-wise & courier-wise organized PDF files...', 'Assembling separate PDFs');

      // Sort each platform's pages by Courier and/or Product if enabled
      const isSortCourier = deps.isSortCourier !== undefined
        ? deps.isSortCourier
        : (typeof localStorage !== 'undefined' ? (localStorage.getItem("shipcrop_opt_sort_courier") !== 'false') : true);
      const isSortProduct = deps.isSortProduct !== undefined
        ? deps.isSortProduct
        : (typeof localStorage !== 'undefined' ? (localStorage.getItem("shipcrop_opt_sort_product") === 'true') : false);

      this.isSortCourier = isSortCourier;
      this.isSortProduct = isSortProduct;

      const sortPagesList = (pages) => {
        if (!pages || pages.length <= 1) return pages;
        if (!isSortCourier && !isSortProduct) return pages;
        return pages.slice().sort((a, b) => {
          if (isSortCourier) {
            const cA = (a.courier && a.courier !== '-' ? a.courier : 'ZZZ').toUpperCase();
            const cB = (b.courier && b.courier !== '-' ? b.courier : 'ZZZ').toUpperCase();
            if (cA !== cB) return cA.localeCompare(cB);
          }
          if (isSortProduct) {
            const sA = (a.sku && a.sku !== '-' ? a.sku : 'ZZZ').toUpperCase();
            const sB = (b.sku && b.sku !== '-' ? b.sku : 'ZZZ').toUpperCase();
            if (sA !== sB) return sA.localeCompare(sB);
          }
          return (a.pageNumber || 0) - (b.pageNumber || 0);
        });
      };

      for (const platId of ['meesho', 'amazon', 'flipkart', 'healthmug']) {
        if (this.batches[platId] && this.batches[platId].length > 1) {
          this.batches[platId] = sortPagesList(this.batches[platId]);
        }
      }

      // Step 4: Generate separate platform PDFs for detected platforms
      const detectedPlatformIds = ['meesho', 'amazon', 'flipkart', 'healthmug'].filter(
        id => this.batches[id] && this.batches[id].length > 0
      );

      // Invoice ON/OFF — Multi-Platform (Ship, 2026-12-09, revised design):
      // invoice label/master PDF mein NAHI judta. shipcrop_invoice_multi ON
      // ho to invoices ki ALAG PDF (ShipCrop_Invoices.pdf) banti hai —
      // neeche Step 5b mein. Entries yahan ikattha kar lo.
      const multiInvoiceOn = (typeof localStorage !== 'undefined' && localStorage.getItem('shipcrop_invoice_multi') === 'true');
      const collectOrganizerInvoiceEntries = () => {
        const entries = [];
        const seenByBuf = new Map();
        const already = (buf, idx, kind) => {
          if (!buf) return true;
          if (!seenByBuf.has(buf)) seenByBuf.set(buf, new Set());
          const s = seenByBuf.get(buf);
          const k = idx + '|' + kind;
          if (s.has(k)) return true;
          s.add(k);
          return false;
        };
        // (a) Record hue pure invoice pages → poora original page
        (this.invoicePages || []).forEach(inv => {
          const buf = inv.buffer || inv.rawBuffer;
          const idx = (inv.pageNumber || 1) - 1;
          if (already(buf, idx, 'full')) return;
          entries.push({ rawBuffer: buf, pageIndex: idx, regionTopFromBottom: null });
        });
        // (b) Healthmug same-page invoice → dotted line ke neeche wala hissa
        const allPages = [
          ...(this.batches.meesho || []), ...(this.batches.amazon || []),
          ...(this.batches.flipkart || []), ...(this.batches.healthmug || [])
        ];
        allPages.forEach(p => {
          const buf = p.rawBuffer || p.buffer;
          if (!buf) return;
          const bx = p.box || {};
          const overlay = bx.overlayText || p.overlayText || null;
          if (!overlay || !overlay.type || !String(overlay.type).startsWith('healthmug')) return;
          if (overlay.isPreCropped) return;
          const mask = bx.mask || p.mask || null;
          let topFromBottom = (typeof overlay.maskTopY === 'number' && overlay.maskTopY > 0) ? overlay.maskTopY : null;
          if (topFromBottom === null && mask && typeof mask.y === 'number' && typeof mask.height === 'number') {
            topFromBottom = mask.y + mask.height;
          }
          if (topFromBottom === null && overlay.type === 'healthmug_ats') {
            // ATS: invoice label image ke neeche — box bottom edge = boundary
            const pH = bx.pageHeight || 0;
            if (pH > 0 && typeof bx.y === 'number' && typeof bx.height === 'number') {
              topFromBottom = pH - (bx.y + bx.height) * pH;
            }
          }
          if (!topFromBottom || topFromBottom <= 0) return;
          const idx = ((p.filePageNum || p.pageNumber || p.pageNum) || 1) - 1;
          if (already(buf, idx, 'full')) return;
          if (already(buf, idx, 'region')) return;
          entries.push({ rawBuffer: buf, pageIndex: idx, regionTopFromBottom: topFromBottom });
        });
        // (c) Baaki platforms (Meesho / Flipkart / Amazon): 'Tax Invoice'
        // header se page ke bottom tak ka region (app.js wala hi helper)
        allPages.forEach(p => {
          const platId = p.platformId || (p.platform && p.platform.id) || '';
          if (!platId || platId === 'healthmug') return;
          const buf = p.rawBuffer || p.buffer;
          if (!buf) return;
          const items = p.textItems || [];
          if (!items.length) return;
          let topY = null;
          try {
            if (typeof LabelDetector !== 'undefined' && typeof LabelDetector.findInvoiceRegionTopY === 'function') {
              topY = LabelDetector.findInvoiceRegionTopY(items, p.originalHeight || 0);
            }
          } catch (e) {}
          if (!topY || topY <= 0) return;
          const idx = ((p.filePageNum || p.pageNumber || p.pageNum) || 1) - 1;
          if (already(buf, idx, 'full')) return;
          if (already(buf, idx, 'region')) return;
          entries.push({ rawBuffer: buf, pageIndex: idx, regionTopFromBottom: topY });
        });
        return entries;
      };

      for (const platId of detectedPlatformIds) {
        const pages = this.batches[platId];
        onProgress(80, `Generating ${this.platforms[platId].name} labels PDF (${pages.length} labels)...`);
        
        let pdfBytes = null;
        if (pdfEngine && typeof pdfEngine.cropAndMergeLossless === 'function') {
          pdfBytes = await pdfEngine.cropAndMergeLossless(pages);
        } else {
          pdfBytes = await this._buildPlatformPdf(pages, PDFLib);
        }

        this.generatedPdfs[platId] = {
          platformId: platId,
          platformName: this.platforms[platId].name,
          fileName: this.platforms[platId].outputFileName,
          count: pages.length,
          bytes: pdfBytes
        };
      }

      // Step 4b: Generate separate Courier-Wise PDFs (Ekart, Delhivery, Shadowfax, Xpressbees, Amazon Shipping, etc.)
      this.courierBatches = {};
      const allOrganizedPages = sortPagesList([
        ...this.batches.meesho,
        ...this.batches.amazon,
        ...this.batches.flipkart,
        ...this.batches.healthmug
      ]);

      allOrganizedPages.forEach(p => {
        const cName = p.courier || 'Standard Courier';
        if (!this.courierBatches[cName]) {
          this.courierBatches[cName] = [];
        }
        this.courierBatches[cName].push(p);
      });

      this.generatedCourierPdfs = {};
      for (const [cName, cPages] of Object.entries(this.courierBatches)) {
        if (!cPages || cPages.length === 0) continue;
        const tagMap = { 'xpressbees':'ExpressBees','expressbees':'ExpressBees','blue dart':'Blue_Dart','bluedart':'Blue_Dart','amazon shipping (ats)':'Amazon_Courier','amazon shipping':'Amazon_Courier','ekart logistics':'Ekart' };
        const safeName = tagMap[cName.trim().toLowerCase()] || cName.trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        const cFileName = `ShipCrop_${safeName}_Labels.pdf`;
        let cBytes = null;
        if (pdfEngine && typeof pdfEngine.cropAndMergeLossless === 'function') {
          cBytes = await pdfEngine.cropAndMergeLossless(cPages);
        } else {
          cBytes = await this._buildPlatformPdf(cPages, PDFLib);
        }
        this.generatedCourierPdfs[cName] = {
          courierName: cName,
          fileName: cFileName,
          count: cPages.length,
          bytes: cBytes
        };
      }

      // Step 5: Generate Master PDF combining all organized labels
      if (this.totalLabelsCount > 0) {
        onProgress(90, 'Generating combined Master PDF...', 'Merging all platform labels');

        if (pdfEngine && typeof pdfEngine.cropAndMergeLossless === 'function') {
          this.masterPdfBytes = await pdfEngine.cropAndMergeLossless(allOrganizedPages);
        } else {
          this.masterPdfBytes = await this._buildPlatformPdf(allOrganizedPages, PDFLib);
        }
      }

      // Step 5b: Alag Invoices PDF (sirf Multi invoice toggle ON ho to)
      this.invoicesPdfBytes = null;
      this.invoicesCount = 0;
      if (multiInvoiceOn && pdfEngine && typeof pdfEngine.buildInvoicePdfBytes === 'function') {
        try {
          const invEntries = collectOrganizerInvoiceEntries();
          if (invEntries.length > 0) {
            onProgress(93, 'Generating separate Invoices PDF...', 'Invoices');
            this.invoicesPdfBytes = await pdfEngine.buildInvoicePdfBytes(invEntries);
            if (this.invoicesPdfBytes) this.invoicesCount = invEntries.length;
          }
        } catch (invErr) {
          console.warn('Organizer invoices PDF failed:', invErr);
          this.invoicesPdfBytes = null;
          this.invoicesCount = 0;
        }
      }

      // Step 6: Build ZIP Bundle if JSZip is available
      if (JSZip && Object.keys(this.generatedPdfs).length > 0) {
        onProgress(95, 'Compressing organized files into ZIP archive...', 'Finalizing ZIP bundle');
        const zip = new JSZip();
        for (const [pId, genObj] of Object.entries(this.generatedPdfs)) {
          zip.file(genObj.fileName, genObj.bytes);
        }
        // Include separate Courier-Wise PDFs inside ZIP archive
        if (this.generatedCourierPdfs && Object.keys(this.generatedCourierPdfs).length > 0) {
          const courierFolder = zip.folder('Courier-Wise-Labels');
          for (const [cName, genCourier] of Object.entries(this.generatedCourierPdfs)) {
            courierFolder.file(genCourier.fileName, genCourier.bytes);
          }
        }
        // Alag Invoices PDF bhi ZIP mein (Multi invoice ON par bani ho to)
        if (this.invoicesPdfBytes) {
          zip.file('ShipCrop_Invoices.pdf', this.invoicesPdfBytes);
        }
        // Include summary manifest text file in ZIP
        const manifestText = this._generateManifestText();
        zip.file('ShipCrop_Summary.txt', manifestText);

        const zipData = await zip.generateAsync({
          type: (typeof Buffer !== 'undefined' && !deps.forceBlob) ? 'nodebuffer' : 'uint8array',
          compression: 'DEFLATE',
          compressionOptions: { level: 6 }
        });
        this.zipBytes = zipData;
      }

      onProgress(100, 'All shipment labels organized successfully!', 'Ready for download');
      this.isProcessing = false;
      return this.getSummary();
    }

    /**
     * Assemble an organized PDF using PDF-Lib with lossless vector cropping,
     * white masks, and Healthmug ATS checkboxes / SKU / Qty overlays.
     */
    async _buildPlatformPdf(pagesList, PDFLib) {
      if (!pagesList || pagesList.length === 0) return null;
      const PDFDocument = PDFLib.PDFDocument;
      const rgb = PDFLib.rgb || ((r, g, b) => ({ type: 'RGB', red: r, green: g, blue: b }));
      const degrees = PDFLib.degrees || ((deg) => deg);
      const targetDoc = await PDFDocument.create();

      let cachedFont = null;
      const getCachedFont = async () => {
        if (!cachedFont) {
          cachedFont = await targetDoc.embedFont(PDFLib.StandardFonts.HelveticaBold);
        }
        return cachedFont;
      };

      // Cache parsed source PDF documents to avoid duplicate loads
      const srcDocsMap = new Map();

      for (const item of pagesList) {
        let srcDoc = srcDocsMap.get(item.buffer);
        if (!srcDoc) {
          const freshBytes = (item.buffer instanceof Uint8Array)
            ? item.buffer.slice(0)
            : new Uint8Array(item.buffer.slice(0));
          srcDoc = await PDFDocument.load(freshBytes, { ignoreEncryption: true });
          srcDocsMap.set(item.buffer, srcDoc);
        }

        const pageIndex = (item.pageNumber || item.filePageNum || 1) - 1;
        const [copiedPage] = await targetDoc.copyPages(srcDoc, [pageIndex]);

        const box = item.box || item.cropBox;
        const mediaBox = copiedPage.getMediaBox();
        const origWidth = mediaBox.width || copiedPage.getWidth();
        const origHeight = mediaBox.height || copiedPage.getHeight();

        let safeX = 0;
        let safeY = 0;
        let safeW = origWidth;
        let safeH = origHeight;

        if (box) {
          const isNormalized = (
            box.x >= 0 && box.x <= 1 &&
            box.y >= 0 && box.y <= 1 &&
            box.width <= 1 && box.height <= 1 &&
            box.unit !== 'pt'
          );

          let cropX, cropY, cropW, cropH;
          if (isNormalized) {
            cropX = (box.x || 0) * origWidth;
            cropW = (box.width || 1) * origWidth;
            cropH = (box.height || 1) * origHeight;
            cropY = origHeight - (((box.y || 0) + (box.height || 1)) * origHeight);
          } else {
            cropX = box.x || 0;
            cropY = box.y || 0;
            cropW = box.width || origWidth;
            cropH = box.height || origHeight;
          }

          safeX = Math.max(0, Math.min(origWidth - 10, cropX));
          safeY = Math.max(0, Math.min(origHeight - 10, cropY));
          safeW = Math.max(10, Math.min(origWidth - safeX, cropW));
          safeH = Math.max(10, Math.min(origHeight - safeY, cropH));

          copiedPage.setCropBox(safeX, safeY, safeW, safeH);
          copiedPage.setMediaBox(safeX, safeY, safeW, safeH);
        }

        // Draw white mask if present
        const mask = (box && box.mask) || item.mask;
        if (mask && mask.height > 0) {
          copiedPage.drawRectangle({
            x: mask.x,
            y: mask.y,
            width: mask.width,
            height: mask.height,
            color: rgb(1, 1, 1)
          });
        }

        // Healthmug SKU + Qty auto-fill overlay
        const overlay = (box && box.overlayText) || item.overlayText;
        if (overlay) {
          try {
            const fontBold = await getCachedFont();

            if (overlay.type === 'healthmug_ats') {
              const entries = overlay.entries && overlay.entries.length > 0
                ? overlay.entries
                : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }];
              const N = entries.length;

              const tableBottomY = overlay.tableBottomY || 476.0;
              const carrierTopY = Math.max(442.0, overlay.carrierTopY || 442.0);
              // Safe vertical bounds: stay strictly within blank space directly below product table
              const safeTopY = Math.min(tableBottomY, overlay.safeTopY || tableBottomY);
              const safeBottomY = Math.max(carrierTopY + 3.0, overlay.safeBottomY || (carrierTopY + 3.0));
              const leftX = overlay.x || 152.0;
              const rightX = leftX + (overlay.boxW || 292.0);
              const availH = safeTopY - safeBottomY;

              // If insufficient blank space is available directly below product table, do not add anything
              if (availH < 9.0) {
                return;
              }

              // 1. Safe white backing: strictly behind active text rows (leaving remaining lower blank space untouched)
              // Move SKU + QTY text upward into the blank white space directly below product table
              let rowH, fontSize, startY;
              if (N === 1) {
                fontSize = 5.8;
                rowH = 8.5;
                // Snug upward placement directly below product table line in blank space
                startY = safeTopY - 4.6;
              } else {
                rowH = Math.min(9.0, Math.max(5.0, (availH - 2.0) / N));
                fontSize = Math.min(5.8, Math.max(4.2, rowH * 0.7));
                startY = safeTopY - 4.6;
              }

              if (availH > 0) {
                const bgPadY = 0.5;
                const bgTop = Math.min(safeTopY, startY + 4.3);
                const bgBottom = Math.max(safeBottomY, (N === 1) ? (startY - 1.5 - bgPadY) : (startY - ((N - 1) * rowH) - 1.5 - bgPadY));
                const bgH = Math.max(0, bgTop - bgBottom);
                copiedPage.drawRectangle({
                  x: leftX - 1.0,
                  y: bgBottom,
                  width: (rightX - leftX) + 2.0,
                  height: bgH,
                  color: rgb(1, 1, 1)
                });
              }

              const cbSize = (N === 1) ? 4.8 : Math.min(4.8, Math.max(3.8, ((availH - 2.0) / N) * 0.65));
              const cbX = leftX;
              const textX = cbX + cbSize + 4.0;
              const maxAllowedW = rightX - textX;

              const items = entries.map(ent => {
                let skuVal = (ent.shortSku || ent.sku || '').replace(/\s+/g, ' ').trim();
                skuVal = skuVal.replace(/^\d+[\s.)-]+/, '').trim();
                const mSku = skuVal.match(/\(SKU:\s*([^)]+)\)/i) || skuVal.match(/SKU\s*[:=-]\s*([^,\n)]+)/i);
                if (mSku) skuVal = mSku[1].trim();
                skuVal = skuVal.replace(/^SKU\s*[:=-]\s*/i, '').trim() || 'NA';
                const qVal = (ent.qty || '1').toString().trim();
                return { skuVal, qtyVal: qVal, fullLineText: `SKU: ${skuVal} | QTY: ${qVal}` };
              });

              for (let i = 0; i < N; i++) {
                const it = items[i];
                const rowTextY = (N === 1) ? startY : startY - (i * rowH);
                const rowCbY = rowTextY - 0.5;

                let lineText = it.fullLineText;
                if (fontBold.widthOfTextAtSize(lineText, fontSize) > maxAllowedW) {
                  let low = 1, high = it.skuVal.length, best = it.skuVal;
                  while (low <= high) {
                    const mid = Math.floor((low + high) / 2);
                    const cand = `SKU: ${it.skuVal.slice(0, mid)}... | QTY: ${it.qtyVal}`;
                    if (fontBold.widthOfTextAtSize(cand, fontSize) <= maxAllowedW) {
                      best = cand;
                      low = mid + 1;
                    } else {
                      high = mid - 1;
                    }
                  }
                  lineText = best;
                }

                // Checkbox Square
                copiedPage.drawRectangle({
                  x: cbX,
                  y: rowCbY,
                  width: cbSize,
                  height: cbSize,
                  borderColor: rgb(0.2, 0.2, 0.2),
                  borderWidth: 1.0,
                  color: rgb(1, 1, 1)
                });

                // Line Text
                copiedPage.drawText(lineText, {
                  x: textX,
                  y: rowTextY,
                  size: fontSize,
                  font: fontBold,
                  color: rgb(0, 0, 0)
                });
              }
            } else if (overlay.type === 'healthmug_3pl' || overlay.type === 'healthmug_dtdc') {
              const maskTopPt = overlay.maskTopY || 562.0;
              copiedPage.drawRectangle({
                x: 135.0,
                y: 368.0,
                width: 325.0,
                height: maskTopPt - 368.0,
                color: rgb(1, 1, 1)
              });
            }
          } catch (overlayErr) {
            console.warn('[ShipCrop Organizer] Overlay render error:', overlayErr);
          }
        }

        const plat = item.platform || {};
        const isMeesho = plat.id === 'meesho' || (item.courier && (item.courier.toLowerCase().includes('shadowfax') || item.courier.toLowerCase().includes('delhivery')) && item.box?.targetSize === '210 × 120 mm');
        const isAutoFit = isMeesho || !plat || plat.outputSize === 'auto' || (!plat.customWidth && !plat.customHeight);

        if (isAutoFit) {
          if (item.rotation) {
            copiedPage.setRotation(degrees(item.rotation % 360));
          }
          targetDoc.addPage(copiedPage);
        } else {
          let multiplier = 72 / 25.4;
          if (plat.unit === 'inch' || plat.unit === 'in') multiplier = 72;
          if (plat.unit === 'pt' || plat.unit === 'px') multiplier = 1;

          const targetWidth = (plat.customWidth || 100) * multiplier;
          const targetHeight = (plat.customHeight || 150) * multiplier;

          const embedded = await targetDoc.embedPage(copiedPage, {
            left: safeX,
            bottom: safeY,
            right: safeX + safeW,
            top: safeY + safeH
          });

          const newPage = targetDoc.addPage([targetWidth, targetHeight]);
          const targetRatio = targetWidth / targetHeight;
          const srcRatio = safeW / safeH;

          if (plat.id === 'flipkart') {
            const margin = 1.2 * multiplier;
            const drawW = targetWidth - (2 * margin);
            const drawH = targetHeight - (2 * margin);
            newPage.drawPage(embedded, {
              x: margin,
              y: margin,
              width: drawW,
              height: drawH
            });
          } else if (Math.abs(targetRatio - srcRatio) <= 0.12) {
            newPage.drawPage(embedded, {
              x: 0,
              y: 0,
              width: targetWidth,
              height: targetHeight
            });
          } else {
            const scale = Math.min(targetWidth / safeW, targetHeight / safeH);
            const drawW = safeW * scale;
            const drawH = safeH * scale;
            const drawX = (targetWidth - drawW) / 2;
            const drawY = (targetHeight - drawH) / 2;
            newPage.drawPage(embedded, {
              x: drawX,
              y: drawY,
              width: drawW,
              height: drawH
            });
          }

          if (item.rotation) {
            newPage.setRotation(degrees(item.rotation % 360));
          }
        }
      }

      const pdfBytes = await targetDoc.save({ useObjectStreams: true });
      return pdfBytes;
    }

    _generateManifestText() {
      const summary = this.getSummary();
      const courierLines = Object.entries(summary.courierCounts || {})
        .map(([c, n]) => `- ${c}: ${n} label(s)`)
        .join('\n');

      return `=====================================================
ShipCrop – Multi-Platform Shipment Label Organizer Summary
Date: ${new Date().toISOString()}
Sorting Applied: Courier-wise (${summary.isSortCourier ? 'ON' : 'OFF'}), Product SKU-wise (${summary.isSortProduct ? 'ON' : 'OFF'})
=====================================================

Total Uploaded PDFs:             ${summary.totalUploadedPdfs}
Total Shipment Labels Detected:  ${summary.totalLabelsDetected}

Platform Breakdown:
- Meesho Labels:                 ${summary.counts.meesho}
- Amazon Labels:                 ${summary.counts.amazon}
- Flipkart Labels:               ${summary.counts.flipkart}
- Healthmug Labels:              ${summary.counts.healthmug}

Courier Breakdown:
${courierLines || '- Standard Courier: ' + summary.totalLabelsDetected}

Unidentified / Invoices / Other: ${summary.counts.unidentified}

=====================================================
Organized by ShipCrop (https://shipcrop.com)
Designed & Developed by SAYYAN (https://sayyan.in)
`;
    }

    /**
     * Return comprehensive summary data for the UI
     */
    getSummary() {
      const courierCounts = {};
      for (const [cName, list] of Object.entries(this.courierBatches || {})) {
        courierCounts[cName] = list.length;
      }

      return {
        totalUploadedPdfs: this.totalPdfsCount,
        totalLabelsDetected: this.totalLabelsCount,
        counts: {
          meesho: this.batches.meesho.length,
          amazon: this.batches.amazon.length,
          flipkart: this.batches.flipkart.length,
          healthmug: this.batches.healthmug.length,
          unidentified: this.batches.unidentified.length
        },
        courierCounts,
        detectedPlatforms: Object.keys(this.generatedPdfs),
        generatedPdfs: this.generatedPdfs,
        generatedCourierPdfs: this.generatedCourierPdfs || {},
        unidentifiedItems: this.batches.unidentified,
        isSortCourier: Boolean(this.isSortCourier),
        isSortProduct: Boolean(this.isSortProduct),
        hasMasterPdf: Boolean(this.masterPdfBytes),
        hasZip: Boolean(this.zipBytes),
        hasInvoices: Boolean(this.invoicesPdfBytes),
        invoicesCount: this.invoicesCount || 0
      };
    }

    /**
     * Helper to trigger download in browser
     */
    static downloadBytes(bytes, filename, mimeType = 'application/pdf') {
      if (typeof window === 'undefined' || !window.document) return;
      const blob = new Blob([bytes], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 300);
    }

    /**
     * Preview & Confirm Modal: allows reviewing, page flipping,
     * inspecting excluded invoice/unsupported documents, and confirming before downloading.
     */
    static async showPreviewModal(options = {}) {
      const {
        pdfBytes,
        buffer,
        pageNum = 1,
        title = 'PDF Preview',
        badge = 'Standard 4×6 Thermal',
        reason = '',
        filename = 'Shipment_Labels.pdf',
        isDownloadable = true
      } = options;

      if (typeof window === 'undefined' || !window.document) return;
      const pdfjs = (typeof window !== 'undefined' ? window.pdfjsLib : null);
      if (!pdfjs) {
        alert('PDF preview library is loading, please try again.');
        return;
      }

      let modal = document.getElementById('poPreviewModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'poPreviewModal';
        modal.className = 'po-modal-overlay';
        modal.innerHTML = `
          <div class="po-modal-container">
            <div class="po-modal-header">
              <div class="po-modal-title-wrap">
                <h3 id="poModalTitle" class="po-modal-title">PDF Preview</h3>
                <span id="poModalBadge" class="po-modal-badge">4×6 Thermal</span>
              </div>
              <div class="po-modal-header-actions">
                <div class="po-modal-page-nav" id="poModalPageNav">
                  <button type="button" class="po-btn-nav" id="poModalPrevPage" title="Previous Page">◀</button>
                  <span id="poModalPageIndicator" class="po-page-indicator">Page 1 of 1</span>
                  <button type="button" class="po-btn-nav" id="poModalNextPage" title="Next Page">▶</button>
                </div>
                <button type="button" class="po-btn-confirm-dl" id="poModalConfirmDownloadBtn">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                  <span>Confirm &amp; Download</span>
                </button>
                <button type="button" class="po-modal-close" id="poModalCloseBtn" aria-label="Close Preview">&times;</button>
              </div>
            </div>
            <div id="poModalAlert" class="po-modal-alert" style="display: none;"></div>
            <div class="po-modal-body">
              <div class="po-canvas-scroll">
                <canvas id="poModalCanvas"></canvas>
              </div>
            </div>
            <div class="po-modal-footer">
              <div class="po-modal-meta" id="poModalMetaText">High-Resolution Vector Output</div>
              <button type="button" class="po-modal-btn-close-bottom" id="poModalCloseBottomBtn">Close</button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);
      }

      const titleEl = modal.querySelector('#poModalTitle');
      const badgeEl = modal.querySelector('#poModalBadge');
      const alertEl = modal.querySelector('#poModalAlert');
      const confirmBtn = modal.querySelector('#poModalConfirmDownloadBtn');
      const pageNav = modal.querySelector('#poModalPageNav');
      const pageIndicator = modal.querySelector('#poModalPageIndicator');
      const prevBtn = modal.querySelector('#poModalPrevPage');
      const nextBtn = modal.querySelector('#poModalNextPage');
      const closeBtn = modal.querySelector('#poModalCloseBtn');
      const closeBottomBtn = modal.querySelector('#poModalCloseBottomBtn');
      const canvas = modal.querySelector('#poModalCanvas');
      const metaText = modal.querySelector('#poModalMetaText');

      titleEl.textContent = title;
      badgeEl.textContent = badge;
      badgeEl.className = `po-modal-badge ${isDownloadable ? '' : 'excluded'}`;

      if (!isDownloadable) {
        alertEl.style.display = 'flex';
        alertEl.innerHTML = `
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#b45309" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
          <div>
            <strong>Document Excluded from Shipping Labels:</strong> ${reason || 'Identified as tax invoice or non-shipping document.'}
          </div>
        `;
        confirmBtn.style.display = 'none';
        metaText.textContent = `Page ${pageNum} • Excluded so thermal printers do not print invoice sheets`;
      } else {
        alertEl.style.display = 'none';
        confirmBtn.style.display = 'inline-flex';
        metaText.textContent = 'Formatted for standard thermal printing • AWBs, barcodes & addresses verified';
      }

      // Load document bytes
      const rawBytes = pdfBytes || buffer;
      if (!rawBytes) return;

      const uint8 = (rawBytes instanceof Uint8Array) ? rawBytes.slice(0) : new Uint8Array(rawBytes.slice(0));
      const loadingTask = pdfjs.getDocument({
        data: uint8,
        useSystemFonts: false
      });

      try {
        const pdfDoc = await loadingTask.promise;
        const totalPages = pdfDoc.numPages;
        let currentPage = isDownloadable ? 1 : Math.min(totalPages, Math.max(1, pageNum));

        const renderPage = async (pNum) => {
          try {
            const page = await pdfDoc.getPage(pNum);
            const viewport = page.getViewport({ scale: 1.6 });
            const ctx = canvas.getContext('2d');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            canvas.style.maxWidth = '100%';
            canvas.style.height = 'auto';

            await page.render({
              canvasContext: ctx,
              viewport: viewport
            }).promise;

            pageIndicator.textContent = `Page ${pNum} of ${totalPages}`;
            prevBtn.disabled = (pNum <= 1);
            nextBtn.disabled = (pNum >= totalPages);
          } catch (rErr) {
            console.warn('[ShipCrop Modal] Render error:', rErr);
          }
        };

        await renderPage(currentPage);
        pageNav.style.display = totalPages > 1 ? 'inline-flex' : 'none';

        const closeModal = () => {
          modal.style.display = 'none';
          document.body.classList.remove('modal-open');
        };

        closeBtn.onclick = closeModal;
        closeBottomBtn.onclick = closeModal;
        modal.onclick = (e) => {
          if (e.target === modal) closeModal();
        };

        prevBtn.onclick = () => {
          if (currentPage > 1) {
            currentPage--;
            renderPage(currentPage);
          }
        };

        nextBtn.onclick = () => {
          if (currentPage < totalPages) {
            currentPage++;
            renderPage(currentPage);
          }
        };

        confirmBtn.onclick = () => {
          if (pdfBytes) {
            ShipCropPlatformOrganizer.downloadBytes(pdfBytes, filename, 'application/pdf');
          }
        };

        modal.style.display = 'flex';
        document.body.classList.add('modal-open');
      } catch (docErr) {
        console.error('[ShipCrop Modal] Could not open preview:', docErr);
        alert('Could not render PDF preview: ' + (docErr.message || docErr));
      }
    }
  }

  // Export for browser and node
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ShipCropPlatformOrganizer, PLATFORMS_CONFIG };
  } else {
    global.ShipCropPlatformOrganizer = ShipCropPlatformOrganizer;
    global.PLATFORMS_CONFIG = PLATFORMS_CONFIG;
  }
})(typeof window !== 'undefined' ? window : global);
