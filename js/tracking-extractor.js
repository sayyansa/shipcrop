/**
 * ShipCrop Tracking Center - PDF Extraction Engine
 * Specialized in extracting AWB / Tracking ID and Order ID from Shiprocket and Shipmozo PDF labels.
 * Pure Client-Side JavaScript powered by PDF.js.
 */

(function (global) {
  'use strict';

  class TrackingExtractor {
    /**
     * Extract shipment data from a File or ArrayBuffer
     * @param {File|Blob|ArrayBuffer} file - Uploaded PDF file
     * @param {string} selectedCourier - 'Shiprocket' or 'Shipmozo' (manual user selection)
     * @param {Function} onProgress - Progress callback ({ currentPage, totalPages, percent })
     * @returns {Promise<Array>} List of extracted shipment objects for this file
     */
    static async processPDFFile(file, selectedCourier, onProgress) {
      if (!file) throw new Error('No PDF file provided');
      if (!selectedCourier) throw new Error('Courier must be selected before processing');

      const courierName = selectedCourier.toLowerCase().includes('mozo') ? 'Shipmozo' : 'Shiprocket';
      const arrayBuffer = await this._fileToArrayBuffer(file);
      const fileName = file.name || 'shipping_label.pdf';
      const fileSize = file.size || arrayBuffer.byteLength || 0;

      // Generate a unique blob ID and store original PDF
      const blobId = `pdf_blob_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
      const pdfBlob = file instanceof Blob ? file : new Blob([arrayBuffer], { type: 'application/pdf' });
      
      if (global.trackingService) {
        await global.trackingService.storePDFBlob(blobId, pdfBlob, fileName);
      }

      // Load PDF via PDF.js
      if (!global.pdfjsLib) {
        throw new Error('PDF.js library is not loaded');
      }

      const loadingTask = global.pdfjsLib.getDocument({
        data: new Uint8Array(arrayBuffer),
        cMapUrl: 'vendor/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: 'vendor/standard_fonts/'
      });

      const pdfDoc = await loadingTask.promise;
      const totalPages = pdfDoc.numPages;
      const extractedShipments = [];

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        if (typeof onProgress === 'function') {
          onProgress({
            currentPage: pageNum,
            totalPages,
            percent: Math.round((pageNum / totalPages) * 100)
          });
        }

        const page = await pdfDoc.getPage(pageNum);
        const textContent = await page.getTextContent();
        const textItems = textContent.items || [];
        const fullText = textItems.map(it => it.str || '').join(' ');

        const pageExtraction = this._extractLabelData(fullText, textItems, courierName);

        extractedShipments.push({
          awb: pageExtraction.awb,
          orderId: pageExtraction.orderId,
          courier: courierName,
          partnerCourier: pageExtraction.partnerCourier || '',
          status: pageExtraction.status || 'Tracking Not Available',
          statusNote: pageExtraction.statusNote || (pageExtraction.awb ? 'Extracted from PDF. Syncing live status...' : 'AWB extraction needs review'),
          pdfName: fileName,
          pdfSize: fileSize,
          pdfPage: pageNum,
          pdfBlobId: blobId,
          rawExtraction: {
            textLength: fullText.length,
            detectedFields: pageExtraction
          }
        });
      }

      return extractedShipments;
    }

    /**
     * Convert File/Blob to ArrayBuffer
     */
    static _fileToArrayBuffer(file) {
      if (file instanceof ArrayBuffer) return Promise.resolve(file);
      if (file && typeof file.arrayBuffer === 'function') {
        return file.arrayBuffer();
      }
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
      });
    }

    /**
     * Detect specific courier partner from label text and AWB patterns
     * Supports all fulfillment couriers used across Shiprocket and Shipmozo
     */
    static detectCourierPartner(text, awb) {
      const cleanAwb = (awb || '').trim().replace(/[^0-9A-Za-z]/g, '');
      const rawText = text || '';
      const lower = rawText.toLowerCase();
      // Remove all spaces, dashes, dots, underscores for kerning-proof matching
      const compressed = lower.replace(/[\s\._-]/g, '');

      // 1. High-Confidence Courier AWB Signatures first (when AWB is available)
      if (cleanAwb) {
        if (/^(?:SPOC|FMPP|FMPC|FKG|FMPL|KLMP|NPOS|FKST|FKOD)\w+$/i.test(cleanAwb)) {
          return 'Ekart Logistics';
        }
        if (/^(?:SF|SHFX)[A-Za-z0-9]{8,18}$/i.test(cleanAwb)) {
          return 'Shadowfax';
        }
        if (/^XB[A-Za-z0-9]{8,18}$/i.test(cleanAwb)) {
          return 'XpressBees';
        }
        if (/^(?:7D\d{8,12}|[DBVZKPME]\d{8,11})$/i.test(cleanAwb)) {
          return 'DTDC';
        }
        if (/^(?:144|145|239|31\d)\d{10,12}$/.test(cleanAwb)) {
          return 'Delhivery';
        }
        if (/^[A-Z]{2}\d{9}IN$/i.test(cleanAwb)) {
          return 'India Post';
        }
        if (/^TBA\d{10,14}$/i.test(cleanAwb)) {
          return 'Amazon Shipping';
        }
        if (/^\d{8,11}$/.test(cleanAwb)) {
          if (lower.includes('apex') || lower.includes('dart') || lower.includes('airway') || lower.includes('air way') || lower.includes('priority')) {
            return 'Blue Dart';
          }
        }
      }

      // 2. Direct Field Extraction: Courier:, Carrier:, Delivery Partner:, LSP:, 3PL:, etc.
      const mCourierField = rawText.match(/\b(?:Courier(?:\s+Partner|\s+Name)?|Carrier(?:\s+Partner)?|Delivery\s+Partner|Shipping\s+Partner|Logistics(?:\s+Partner)?|LSP|3PL|Transporter)\s*[:#-]?\s*([A-Za-z0-9\s._-]+?)(?:\s+(?:AWB|Routing|Invoice|Order|Ref|Shipped|COD|Prepaid|\n|\r)|$)/i);
      if (mCourierField && mCourierField[1]) {
        const rawField = mCourierField[1].trim();
        const c = rawField.toLowerCase().replace(/[\s\._-]/g, '');
        if (c.includes('delhivery')) {
          if (c.includes('air')) return 'Delhivery Air';
          if (c.includes('surface')) return 'Delhivery Surface';
          return 'Delhivery';
        }
        if (c.includes('shadowfax') || c.includes('shadow')) {
          if (c.includes('air')) return 'Shadowfax Air';
          if (c.includes('surface')) return 'Shadowfax Surface';
          return 'Shadowfax';
        }
        if (c.includes('bluedart') || (c.includes('blue') && c.includes('dart'))) {
          if (c.includes('air') || c.includes('apex')) return 'Blue Dart Air';
          if (c.includes('surface')) return 'Blue Dart Surface';
          return 'Blue Dart';
        }
        if (c.includes('ekart') || c.includes('flipkart') || c.includes('instakart')) return 'Ekart Logistics';
        if (c.includes('dtdc')) {
          if (c.includes('air') || c.includes('plus')) return 'DTDC Air';
          if (c.includes('surface') || c.includes('lite')) return 'DTDC Surface';
          return 'DTDC';
        }
        if (c.includes('xpress') || c.includes('bee') || c === 'xb' || c.includes('busybee')) {
          if (c.includes('air')) return 'Xpressbees Air';
          if (c.includes('surface')) return 'Xpressbees Surface';
          return 'XpressBees';
        }
        if (c.includes('smartr')) return 'Smartr Logistics';
        if (c.includes('amazon') || c.includes('ats')) return 'Amazon Shipping';
        if (c.includes('ecom')) return 'Ecom Express';
        if (c.includes('post')) return 'India Post';
      }

      // 3. Comprehensive Keyword Checks across Label Text (Space/Kerning-Proof)
      if (compressed.includes('delhiveryair') || (compressed.includes('delhivery') && compressed.includes('air') && !compressed.includes('surface'))) return 'Delhivery Air';
      if (compressed.includes('delhiverysurface') || (compressed.includes('delhivery') && compressed.includes('surface'))) return 'Delhivery Surface';
      if (compressed.includes('ekart') || compressed.includes('flipkart') || compressed.includes('instakart')) return 'Ekart Logistics';
      if (compressed.includes('shadowfax') || compressed.includes('shadow')) return 'Shadowfax';
      if (compressed.includes('xpress') || compressed.includes('busybee') || (lower.includes('xpress') && lower.includes('bee')) || lower.includes('xpressbees.com') || lower.includes('xbexpress')) {
        return 'XpressBees';
      }
      if (compressed.includes('bluedart') || (lower.includes('blue') && lower.includes('dart')) || compressed.includes('dartsurface') || compressed.includes('dartair') || compressed.includes('domesticpriority') || lower.includes('bluedart.com')) {
        return 'Blue Dart';
      }
      if (compressed.includes('dtdc') || lower.includes('d.t.d.c') || lower.includes('dtdc.in') || lower.includes('dtdc.com') || compressed.includes('dtdcexpress') || compressed.includes('dtdcsurface') || compressed.includes('dtdcair') || compressed.includes('dtdccourier') || compressed.includes('dtdcplus') || compressed.includes('dtdclite')) {
        return 'DTDC';
      }
      if (compressed.includes('delhivery')) return 'Delhivery';
      if (compressed.includes('smartr')) return 'Smartr Logistics';
      if (compressed.includes('amazonshipping') || compressed.includes('atslogistics')) return 'Amazon Shipping';
      if (compressed.includes('ecomexpress')) return 'Ecom Express';
      if (compressed.includes('indiapost') || compressed.includes('speedpost')) return 'India Post';

      return '';
    }

    /**
     * Core extraction logic for Shiprocket & Shipmozo
     */
    static _extractLabelData(fullText, textItems, courier) {
      const cleanText = fullText.replace(/\s+/g, ' ');
      
      // Pre-detect partner from text before AWB extraction
      const initialPartner = this.detectCourierPartner(cleanText, '');

      let awb = '';
      let orderId = '';
      let status = 'Tracking Not Available';
      let statusNote = '';

      if (courier === 'Shiprocket') {
        const res = this._extractShiprocket(cleanText, textItems, initialPartner);
        awb = res.awb;
        orderId = res.orderId;
        status = res.status;
        statusNote = res.statusNote;
      } else {
        const res = this._extractShipmozo(cleanText, textItems, initialPartner);
        awb = res.awb;
        orderId = res.orderId;
        status = res.status;
        statusNote = res.statusNote;
      }

      // Universal Fallback if either is missing
      if (!awb) {
        awb = this._universalFindAWB(cleanText, textItems, initialPartner);
      }
      if (!orderId) {
        orderId = this._universalFindOrderId(cleanText, awb);
      }

      // Clean extracted values
      awb = this._cleanAwb(awb);
      orderId = this._cleanOrderId(orderId, awb);

      // Final Courier Partner Detection (Refined with extracted AWB)
      const partnerCourier = this.detectCourierPartner(cleanText, awb) || initialPartner;

      return {
        awb,
        orderId,
        partnerCourier,
        status: awb ? status : 'Tracking Not Available',
        statusNote: awb ? (statusNote || 'Extracted from label') : 'Could not extract AWB automatically. Please enter manually.'
      };
    }

    /**
     * Comprehensive AWB Finder across textItems, labeled patterns, courier signatures, and numeric scans
     */
    static _findAwbCandidate(text, textItems, courierName, detectedPartner) {
      // 0. High priority for Ekart / Flipkart courier AWB (starts with FMPP, FMPC, FKG, FMPL)
      const mFmpp = text.match(/\b(FMPP\d{8,16}|FMPC\d{8,16}|FKG\d{8,16}|FMPL\d{8,16})\b/i);
      if (mFmpp && this._isValidAwb(mFmpp[1])) {
        return this._cleanAwb(mFmpp[1]);
      }

      // 1. SCAN textItems (Isolated text nodes from PDF.js, e.g. barcode values)
      if (Array.isArray(textItems) && textItems.length > 0) {
        for (const item of textItems) {
          if (!item || typeof item.str !== 'string') continue;
          let s = item.str.trim();
          // Strip barcode delimiters e.g. *FMPP1234567890* or [SF123456789012]
          s = s.replace(/^[*#:[\]()|\s]+|[*#:[\]()|\s]+$/g, '').trim();
          if (!s) continue;

          // Ekart formats (FMPP..., FMPC..., FKG..., FMPL..., SPOC..., KLMP..., NPOS..., FKST..., FKOD...)
          // NOTE: OD... is Flipkart marketplace Order ID, never an AWB
          if (/^(?:FMPP|FMPC|FKG|FMPL|SPOC|KLMP|NPOS|FKST|FKOD)[A-Za-z0-9]{6,20}$/i.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
          // Shadowfax formats (SF..., SHFX...)
          if (/^(?:SF|SHFX)[A-Za-z0-9]{8,18}$/i.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
          // Xpressbees formats (XB...)
          if (/^XB[A-Za-z0-9]{8,18}$/i.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
          // DTDC formats (7D..., [DBVZKPME]...)
          if (/^(?:7D\d{8,12}|[DBVZKPME]\d{8,11})$/i.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
          // Delhivery formats (144..., 145..., 239..., 31...)
          if (/^(?:144|145|239|31\d)\d{10,12}$/.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
          // Shipmozo native formats (SMZ...)
          if (/^SMZ[A-Za-z0-9]{8,18}$/i.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
          // India Post Speed Post ([A-Z]{2}\d{9}IN)
          if (/^[A-Z]{2}\d{9}IN$/i.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
          // Amazon ATS (TBA...)
          if (/^TBA\d{10,14}$/i.test(s)) {
            if (this._isValidAwb(s)) return s;
          }
        }
      }

      // 2. SCAN LABELED AWB HEADERS in full text
      const labelRegex = /\b(?:AWB\s*(?:NO\.?|NUMBER|#|CODE|ID)?|AIRWAY\s*BILL\s*(?:NO\.?|#)?|AIR\s*WAYBILL\s*(?:NO\.?|#)?|WAYBILL\s*(?:NO\.?|#)?|TRACKING\s*(?:ID|NO\.?|#|NUMBER)?|CONSIGNMENT\s*(?:NO\.?|#|NUMBER)?|C\.?N\.?(?:\s*(?:NO\.?|#|NUMBER))?|DOCKET\s*(?:NO\.?|#)?|BARCODE\s*(?:NO\.?|#)?)\s*[:#.-]?\s*([A-Za-z0-9_-]{7,26})\b/gi;
      let mLabel;
      while ((mLabel = labelRegex.exec(text)) !== null) {
        const candidate = this._cleanAwb(mLabel[1]);
        if (candidate && this._isValidAwb(candidate)) {
          return candidate;
        }
      }

      // 3. COURIER-SPECIFIC SIGNATURE MATCHES across full text
      // Ekart Logistics (FMPP, FMPC, FKG, FMPL, SPOC, KLMP, NPOS, FKST, FKOD)
      const mEkart = text.match(/\b((?:FMPP|FMPC|FKG|FMPL|SPOC|KLMP|NPOS|FKST|FKOD)[A-Za-z0-9]{6,20})\b/i);
      if (mEkart) {
        const candidate = this._cleanAwb(mEkart[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // Shadowfax (SF, SHFX)
      const mSf = text.match(/\b((?:SF|SHFX)[A-Za-z0-9]{8,18})\b/i);
      if (mSf) {
        const candidate = this._cleanAwb(mSf[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // DTDC Consignment
      const mDtdc = text.match(/\b(7D\d{8,12}|[DBVZKPME]\d{8,11})\b/i);
      if (mDtdc) {
        const candidate = this._cleanAwb(mDtdc[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // Xpressbees XB
      const mXb = text.match(/\b(XB[A-Za-z0-9]{8,18})\b/i);
      if (mXb) {
        const candidate = this._cleanAwb(mXb[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // Delhivery standard waybill (144..., 145..., 239..., 31...)
      const mDel = text.match(/\b((?:144|145|239|31\d)\d{10,12})\b/);
      if (mDel) {
        const candidate = this._cleanAwb(mDel[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // Shipmozo SMZ native
      const mSmz = text.match(/\b(SMZ[A-Za-z0-9]{8,18})\b/i);
      if (mSmz) {
        const candidate = this._cleanAwb(mSmz[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // India Post Speed Post
      const mIp = text.match(/\b([A-Z]{2}\d{9}IN)\b/i);
      if (mIp) {
        const candidate = this._cleanAwb(mIp[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // Amazon TBA
      const mAts = text.match(/\b(TBA\d{10,14})\b/i);
      if (mAts) {
        const candidate = this._cleanAwb(mAts[1]);
        if (candidate && this._isValidAwb(candidate)) return candidate;
      }

      // 4. SMART NUMERIC WAYBILL SCAN (Iterate over all numeric candidates)
      const numMatches = text.match(/\b(\d{8,16})\b/g) || [];
      for (const rawNum of numMatches) {
        if (this._isPhoneOrPincode(rawNum)) continue;
        if (this._isDate(rawNum)) continue;
        if (this._isBlacklisted(rawNum)) continue;

        // Partner-specific length priorities
        if (detectedPartner === 'Shadowfax' && rawNum.length >= 10 && rawNum.length <= 14) {
          return rawNum;
        }
        if (detectedPartner === 'Ekart Logistics' && rawNum.length >= 10 && rawNum.length <= 15) {
          return rawNum;
        }
        if (detectedPartner === 'Blue Dart' && (rawNum.length === 8 || rawNum.length === 9 || rawNum.length === 11)) {
          return rawNum;
        }
        if (detectedPartner === 'Delhivery' && rawNum.length >= 12 && rawNum.length <= 14) {
          return rawNum;
        }
        if (detectedPartner === 'DTDC' && rawNum.length >= 9 && rawNum.length <= 11) {
          return rawNum;
        }
        if (detectedPartner === 'Xpressbees' && rawNum.length >= 12 && rawNum.length <= 15) {
          return rawNum;
        }

        // Generic tracking digit sequence (10-16 digits)
        if (rawNum.length >= 10 && rawNum.length <= 16) {
          return rawNum;
        }
      }

      return '';
    }

    /**
     * Extraction rules for Shiprocket Labels
     */
     static _extractShiprocket(text, textItems, detectedPartner) {
      const awb = this._findAwbCandidate(text, textItems, 'Shiprocket', detectedPartner);

      // Order ID Extraction - prioritize marketplace Order IDs (e.g. Flipkart OD...)
      let orderId = '';
      const mOd = text.match(/\b(OD\d{14,24})\b/i);
      if (mOd) {
        orderId = mOd[1];
      } else {
        const mOrder = text.match(/\b(?:Channel\s*Order\s*ID|SR\s*Order\s*ID|Order\s*(?:ID|#|No\.?|Number)|Reference\s*No\.?|Ref\s*#|Invoice\s*No\.?)\s*[:#-]?\s*([A-Za-z0-9_#\/-]{4,30})\b/i);
        if (mOrder && !this._isBlacklisted(mOrder[1])) {
          orderId = mOrder[1];
        }
      }

      return {
        awb,
        orderId,
        status: 'Tracking Not Available',
        statusNote: awb ? 'Shiprocket label parsed' : ''
      };
    }

    /**
     * Extraction rules for Shipmozo Labels
     */
    static _extractShipmozo(text, textItems, detectedPartner) {
      const awb = this._findAwbCandidate(text, textItems, 'Shipmozo', detectedPartner);

      // Order ID Extraction - prioritize marketplace Order IDs (e.g. Flipkart OD...)
      let orderId = '';
      const mOd = text.match(/\b(OD\d{14,24})\b/i);
      if (mOd) {
        orderId = mOd[1];
      } else {
        const mOrder = text.match(/\b(?:Order\s*(?:ID|#|No\.?|Number)|Reference\s*No\.?|Ref\s*#|Channel\s*Order\s*ID|Invoice\s*No\.?)\s*[:#-]?\s*([A-Za-z0-9_#\/-]{4,30})\b/i);
        if (mOrder && !this._isBlacklisted(mOrder[1])) {
          orderId = mOrder[1];
        }
      }

      return {
        awb,
        orderId,
        status: 'Tracking Not Available',
        statusNote: awb ? 'Shipmozo label parsed' : ''
      };
    }

    /**
     * Universal fallback for AWB
     */
    static _universalFindAWB(text, textItems, detectedPartner) {
      return this._findAwbCandidate(text, textItems || [], '', detectedPartner || '');
    }

    /**
     * Universal fallback for Order ID
     */
    static _universalFindOrderId(text, awb) {
      // Flipkart marketplace Order ID (OD followed by 14-24 digits)
      const mFlipkart = text.match(/\b(OD\d{14,24})\b/i);
      if (mFlipkart) {
        if (!awb || mFlipkart[1].toLowerCase() !== awb.toLowerCase()) {
          return mFlipkart[1];
        }
      }

      const mOrder = text.match(/\b(?:ORDER\s*ID|ORDER\s*NO|ORDER\s*#|INVOICE\s*NO|REF\s*NO)\s*[:#-]?\s*([A-Za-z0-9_#\/-]{4,30})\b/i);
      if (mOrder && !this._isBlacklisted(mOrder[1])) {
        if (!awb || mOrder[1].toLowerCase() !== awb.toLowerCase()) {
          return mOrder[1];
        }
      }
      return '';
    }

    static _isValidAwb(awb) {
      if (!awb || typeof awb !== 'string') return false;
      const clean = awb.trim().replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
      if (clean.length < 8 || clean.length > 26) return false;
      // Flipkart marketplace Order ID (OD...) must NEVER be accepted as an AWB
      if (/^OD\d{10,24}$/i.test(clean)) return false;
      // Must contain at least 4 numeric digits (Courier AWBs always contain numbers)
      const digitCount = (clean.match(/\d/g) || []).length;
      if (digitCount < 4) return false;
      if (this._isBlacklisted(clean)) return false;
      return true;
    }

    static _cleanAwb(awb) {
      if (!awb) return '';
      let clean = awb.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').trim();
      // Remove trailing words accidentally captured
      clean = clean.split(/[\s,]+/)[0];
      clean = clean.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').trim();
      if (!this._isValidAwb(clean)) return '';
      return clean;
    }

    static _cleanOrderId(orderId, awb) {
      if (!orderId) return '';
      let clean = orderId.replace(/^[:\s]+|[:\s]+$/g, '').trim();
      if (awb && clean.toLowerCase() === awb.toLowerCase()) return '';
      return clean;
    }

    static _isBlacklisted(str) {
      if (!str) return true;
      const lower = str.toLowerCase();
      // Blacklist common tax / label header keywords
      const bad = ['prepaid', 'cod', 'invoice', 'gstin', 'shipping', 'surface', 'express', 'air', 'weight', 'dimensions', 'declared', 'rupees', 'amount'];
      return bad.includes(lower) || this._isGstin(str);
    }

    static _isGstin(str) {
      return /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}[Z]{1}[A-Z\d]{1}$/i.test(str);
    }

    static _isDate(str) {
      // Matches YYYYMMDD e.g. 20240101 to 20291231
      if (/^202[3-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(str)) return true;
      // Matches DDMMYYYY e.g. 15112026
      if (/^(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])202[3-9]$/.test(str)) return true;
      return false;
    }

    static _isPhoneOrPincode(str) {
      // 6-digit Indian PIN codes
      if (/^[1-9]\d{5}$/.test(str)) return true;
      // 10-digit mobile numbers starting with 6-9
      if (/^[6-9]\d{9}$/.test(str)) return true;
      return false;
    }
  }

  // Expose to global and CommonJS
  global.ShipCropTrackingExtractor = TrackingExtractor;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = TrackingExtractor;
  }

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
