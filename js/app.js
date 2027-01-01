/* ==========================================================================
   IndexedDB Storage for Persisting Uploaded Files
   ========================================================================== */
window.ShipCropIDB = class ShipCropIDB {
  static get dbName() { return 'ShipCropAppDB'; }
  static get storeName() { return 'UploadedFiles'; }
  static get version() { return 1; }

  static async openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.version);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'id' });
        }
      };
    });
  }

  static async saveFiles(files) {
    try {
      const db = await this.openDB();
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      
      store.clear();
      
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const arrayBuffer = await file.arrayBuffer();
        store.put({
          id: 'file_' + i,
          name: file.name,
          type: file.type,
          size: file.size,
          lastModified: file.lastModified,
          buffer: arrayBuffer
        });
      }
      return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch(e) {
      console.error('ShipCropIDB save failed:', e);
    }
  }

  static async loadFiles() {
    try {
      const db = await this.openDB();
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const request = store.getAll();
      
      return new Promise((resolve, reject) => {
        request.onsuccess = () => {
          const records = request.result || [];
          const files = records.map(r => {
            return new File([r.buffer], r.name, {
              type: r.type,
              lastModified: r.lastModified
            });
          });
          resolve(files);
        };
        request.onerror = () => reject(request.error);
      });
    } catch(e) {
      console.error('ShipCropIDB load failed:', e);
      return [];
    }
  }

  static async clearFiles() {
    try {
      const db = await this.openDB();
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).clear();
    } catch(e) {
      console.error('ShipCropIDB clear failed:', e);
    }
  }
};

window.saveFilesToIDB = (files) => window.ShipCropIDB.saveFiles(files);
window.loadFilesFromIDB = () => window.ShipCropIDB.loadFiles();
window.clearFilesFromIDB = () => window.ShipCropIDB.clearFiles();

window.saveLayoutState = (pagesData) => {
  if (!pagesData || pagesData.length === 0) return;
  const state = pagesData.map(p => ({
     id: p.id || p.pageNum,
     box: p.box,
     rotation: p.rotation,
     platformId: p.platform?.id
  }));
  localStorage.setItem('shipcrop_layout_state', JSON.stringify(state));
};
/**
 * ShipCrop Interactive Cropper UI
 * Provides drag-to-resize, corner handles, drag-to-move, rotation,
 * and quick presets for manual adjustment of shipping labels.
 */

class CropperUI {
  constructor(containerElement, onBoxChange) {
    this.container = containerElement;
    this.onBoxChange = onBoxChange;

    this.canvas = null;
    this.box = { x: 0.02, y: 0.02, width: 0.96, height: 0.48 }; // normalized 0..1
    this.rotation = 0; // 0, 90, 180, 270

    this.isDragging = false;
    this.dragType = null; // 'move', 'nw', 'ne', 'se', 'sw', 'n', 's', 'e', 'w'
    this.dragStart = { x: 0, y: 0 };
    this.initialBox = { ...this.box };

    this.setupDOM();
    this.bindEvents();
  }

  setupDOM() {
    this.container.innerHTML = `
      <div class="crop-stage-wrapper">
        <div class="crop-viewport" id="cropViewport">
          <canvas id="cropCanvas" class="crop-canvas"></canvas>
          <div class="crop-overlay" id="cropOverlay">
            <div class="crop-mask-top" id="maskTop"></div>
            <div class="crop-mask-bottom" id="maskBottom"></div>
            <div class="crop-mask-left" id="maskLeft"></div>
            <div class="crop-mask-right" id="maskRight"></div>
            <div class="crop-selection-box" id="cropBoxEl">
              <div class="crop-grid-lines"></div>
              <div class="crop-info-tag" id="cropInfoTag">Shipping Label</div>
              <!-- 8 Resize handles -->
              <div class="crop-handle handle-nw" data-handle="nw"></div>
              <div class="crop-handle handle-n" data-handle="n"></div>
              <div class="crop-handle handle-ne" data-handle="ne"></div>
              <div class="crop-handle handle-e" data-handle="e"></div>
              <div class="crop-handle handle-se" data-handle="se"></div>
              <div class="crop-handle handle-s" data-handle="s"></div>
              <div class="crop-handle handle-sw" data-handle="sw"></div>
              <div class="crop-handle handle-w" data-handle="w"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.viewport = this.container.querySelector('#cropViewport');
    this.canvasEl = this.container.querySelector('#cropCanvas');
    this.overlayEl = this.container.querySelector('#cropOverlay');
    this.cropBoxEl = this.container.querySelector('#cropBoxEl');
    this.cropInfoTag = this.container.querySelector('#cropInfoTag');

    this.maskTop = this.container.querySelector('#maskTop');
    this.maskBottom = this.container.querySelector('#maskBottom');
    this.maskLeft = this.container.querySelector('#maskLeft');
    this.maskRight = this.container.querySelector('#maskRight');
  }

  bindEvents() {
    const onPointerDown = (e) => {
      const handle = e.target.closest('.crop-handle');
      const box = e.target.closest('#cropBoxEl');

      if (handle) {
        this.isDragging = true;
        this.dragType = handle.dataset.handle;
      } else if (box) {
        this.isDragging = true;
        this.dragType = 'move';
      } else {
        return;
      }

      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;

      this.dragStart = { x: clientX, y: clientY };
      this.initialBox = { ...this.box };

      e.preventDefault();
    };

    const onPointerMove = (e) => {
      if (!this.isDragging) return;

      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;

      const rect = this.canvasEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const dx = (clientX - this.dragStart.x) / rect.width;
      const dy = (clientY - this.dragStart.y) / rect.height;

      const minW = 0.15;
      const minH = 0.15;

      let { x, y, width, height } = this.initialBox;

      switch (this.dragType) {
        case 'move':
          x = Math.max(0, Math.min(1 - width, x + dx));
          y = Math.max(0, Math.min(1 - height, y + dy));
          break;
        case 'e':
          width = Math.max(minW, Math.min(1 - x, width + dx));
          break;
        case 'w': {
          const newW = Math.max(minW, width - dx);
          x = Math.max(0, x + (width - newW));
          width = newW;
          break;
        }
        case 's':
          height = Math.max(minH, Math.min(1 - y, height + dy));
          break;
        case 'n': {
          const newH = Math.max(minH, height - dy);
          y = Math.max(0, y + (height - newH));
          height = newH;
          break;
        }
        case 'se':
          width = Math.max(minW, Math.min(1 - x, width + dx));
          height = Math.max(minH, Math.min(1 - y, height + dy));
          break;
        case 'sw': {
          const newW = Math.max(minW, width - dx);
          x = Math.max(0, x + (width - newW));
          width = newW;
          height = Math.max(minH, Math.min(1 - y, height + dy));
          break;
        }
        case 'ne': {
          width = Math.max(minW, Math.min(1 - x, width + dx));
          const newH = Math.max(minH, height - dy);
          y = Math.max(0, y + (height - newH));
          height = newH;
          break;
        }
        case 'nw': {
          const newW = Math.max(minW, width - dx);
          x = Math.max(0, x + (width - newW));
          width = newW;
          const newH = Math.max(minH, height - dy);
          y = Math.max(0, y + (height - newH));
          height = newH;
          break;
        }
      }

      this.box = { x, y, width, height };
      this.renderOverlay();
      if (this.onBoxChange) this.onBoxChange(this.box, this.rotation);
      e.preventDefault();
    };

    const onPointerUp = () => {
      this.isDragging = false;
      this.dragType = null;
    };

    // Attach listeners
    this.cropBoxEl.addEventListener('mousedown', onPointerDown);
    this.cropBoxEl.addEventListener('touchstart', onPointerDown, { passive: false });

    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('touchmove', onPointerMove, { passive: false });

    window.addEventListener('mouseup', onPointerUp);
    window.addEventListener('touchend', onPointerUp);
  }

  loadPage(sourceCanvas, detectedBox, rotation = 0) {
    this.canvas = sourceCanvas;
    this.rotation = rotation;
    this.box = detectedBox ? { ...detectedBox } : { x: 0.02, y: 0.02, width: 0.96, height: 0.48 };

    // Copy to visible canvas
    this.canvasEl.width = sourceCanvas.width;
    this.canvasEl.height = sourceCanvas.height;
    const ctx = this.canvasEl.getContext('2d');
    ctx.drawImage(sourceCanvas, 0, 0);

    this.renderOverlay();
    if (this.onBoxChange) this.onBoxChange(this.box, this.rotation);
  }

  setBox(newBox) {
    this.box = { ...newBox };
    this.renderOverlay();
    if (this.onBoxChange) this.onBoxChange(this.box, this.rotation);
  }

  rotate() {
    this.rotation = (this.rotation + 90) % 360;
    if (this.box) {
      const oldBox = this.box;
      const newW = Math.max(0.01, Math.min(1.0, oldBox.height));
      const newH = Math.max(0.01, Math.min(1.0, oldBox.width));
      const newX = Math.max(0, Math.min(1.0 - newW, 1.0 - (oldBox.y + oldBox.height)));
      const newY = Math.max(0, Math.min(1.0 - newH, oldBox.x));
      this.box = {
        ...oldBox,
        x: parseFloat(newX.toFixed(4)),
        y: parseFloat(newY.toFixed(4)),
        width: parseFloat(newW.toFixed(4)),
        height: parseFloat(newH.toFixed(4))
      };
      this.renderOverlay();
    }
    if (this.onBoxChange) this.onBoxChange(this.box, this.rotation);
  }

  renderOverlay() {
    if (!this.box) return;

    const b = this.box;
    const topPct = (b.y * 100).toFixed(2);
    const leftPct = (b.x * 100).toFixed(2);
    const widthPct = (b.width * 100).toFixed(2);
    const heightPct = (b.height * 100).toFixed(2);

    const rightPct = ((1 - (b.x + b.width)) * 100).toFixed(2);
    const bottomPct = ((1 - (b.y + b.height)) * 100).toFixed(2);

    // Position the highlight box
    this.cropBoxEl.style.top = `${topPct}%`;
    this.cropBoxEl.style.left = `${leftPct}%`;
    this.cropBoxEl.style.width = `${widthPct}%`;
    this.cropBoxEl.style.height = `${heightPct}%`;

    // Position masks
    this.maskTop.style.height = `${topPct}%`;
    this.maskBottom.style.height = `${bottomPct}%`;

    this.maskLeft.style.top = `${topPct}%`;
    this.maskLeft.style.height = `${heightPct}%`;
    this.maskLeft.style.width = `${leftPct}%`;

    this.maskRight.style.top = `${topPct}%`;
    this.maskRight.style.height = `${heightPct}%`;
    this.maskRight.style.width = `${rightPct}%`;

    // Calculate actual mm dimensions based on PDF points (1 pt = 25.4/72 mm = 0.352777 mm)
    // If pageWidth/pageHeight are not set on the box, fallback to standard A4 (210x297)
    const ptToMm = 25.4 / 72;
    const baseW = b.pageWidth ? b.pageWidth * ptToMm : 210;
    const baseH = b.pageHeight ? b.pageHeight * ptToMm : 297;
    
    const mmW = Math.round(b.width * baseW);
    const mmH = Math.round(b.height * baseH);
    this.cropInfoTag.textContent = `${mmW} x ${mmH} mm | X: ${(b.x*100).toFixed(1)}% Y: ${(b.y*100).toFixed(1)}% W: ${(b.width*100).toFixed(1)}% H: ${(b.height*100).toFixed(1)}%`;
  }
}




/**
 * ShipCrop Platform Configuration & Cropping Heuristics
 * Central configurable rules for Flipkart, Amazon, Meesho, Healthmug, and custom platforms.
 * All dimensions and crop margins are editable and configurable.
 */

const platformConfig = {
  flipkart: {
    id: 'flipkart',
    name: 'Flipkart',
    enabled: true,
    description: 'Flipkart Seller shipping label (Ekart / 3PL, excludes Tax Invoice below)',
    pageWidth: 595.28,
    pageHeight: 841.89,
    crop: {
      top: 28.89,     // pt from top (841.89 - 813.0 = 28.89 pt)
      bottom: 461.0,  // pt from bottom (cleanly isolates label, cuts Tax Invoice at 443)
      left: 191.0,    // pt from left (clean left border of label box)
      right: 191.28   // pt from right (595.28 - 404.0 = 191.28 pt)
    },
    // Normalized ratios [0..1]
    cropRatio: {
      top: 0.03432,
      bottom: 0.54758,
      left: 0.32086,
      right: 0.32133
    },
    detectionKeywords: [
      'flipkart', 'e-kart logistics', 'ekart', 'fkg', 'mp_order', 'fk-order', 'flipkart internet',
      'fmpp', 'fmpc', 'instakart'
    ],
    dividerKeywords: [
      'tax invoice', 'retail invoice', 'customer copy', 'product details',
      'not for resale', 'invoice no'
    ],
    outputSize: '75x125',
    customWidth: 75,
    customHeight: 125,
    unit: 'mm',
    detectDashedLine: true,
    targetSize: '75 × 125 mm'
  },

  healthmug: {
    id: 'healthmug',
    name: 'Healthmug',
    enabled: true,
    description: 'Healthmug pharmacy & wellness shipping label (excludes GST/Invoice below)',
    pageWidth: 595.28,
    pageHeight: 841.89,
    crop: {
      top: 24.29,     // 841.89 - 817.60 = 24.29 pt
      bottom: 369.98, // stops right before Tax Invoice (height = 447.62 pt)
      left: 136.82,
      right: 137.10   // 595.28 - 458.18 = 137.10 pt (width = 321.36 pt)
    },
    cropRatio: {
      top: 0.02885,
      bottom: 0.43946,
      left: 0.22984,
      right: 0.23031
    },
    detectionKeywords: [
      'healthmug', 'health mug', 'hm-', 'hmtsd', 'hm', 'healthmug.com',
      'ordered from: healthmug', 'ordered through healthmug', 'od26',
      'health & beauty', 'health and beauty', 'healthmug india', 'healthmug technologies',
      'gst/ invoice/bill', 'intended for end user consumption'
    ],
    dividerKeywords: [
      'gst/', 'invoice/bill', 'sold by : sa deals', 'tax invoice', 'retail invoice'
    ],
    outputSize: '115x163',
    customWidth: 115,
    customHeight: 163,
    unit: 'mm',
    detectDashedLine: true,
    targetSize: '115 × 163 mm'
  },

  meesho: {
    id: 'meesho',
    name: 'Meesho',
    enabled: true,
    description: 'Meesho Supplier shipping slip (preserves Customer Slip + SKU Details, cuts Tax Invoice below)',
    pageWidth: 595.28,
    pageHeight: 841.89,
    crop: {
      top: 0,
      bottom: 504.46,   // Exact 119-120 mm height
      left: 0,
      right: 0
    },
    cropRatio: {
      top: 0.0,
      bottom: 0.5991,
      left: 0.0,
      right: 0.0
    },
    outputSize: 'auto',
    customWidth: null,
    customHeight: null,
    unit: 'mm',
    detectionKeywords: [
      'meesho', 'fashnear', 'destination code', 'dest code', 'dest:', 'return code', 'ret code', 'ret:',
      'supplier copy', 'customer slip', 'sub order', 'sub-order', 'suborder', 'valmo',
      'if undelivered, return to', 'if undelivered return to', 'product details',
      'check the payable amount on the app', 'donotcollectcash', 'do not collect cash'
    ],
    dividerKeywords: [
      'tax invoice', 'bill of supply'
    ],
    detectDashedLine: false,
    targetSize: 'Auto-Fit (Complete Label)'
  },

  amazon: {
    id: 'amazon',
    name: 'Amazon',
    enabled: true,
    description: 'Amazon Easy Ship, ATS & Self-Ship shipping labels (4 × 6 inch standard thermal)',
    pageWidth: 595.28,
    pageHeight: 841.89,
    crop: {
      top: 12,
      bottom: 415,
    },
    outputSize: '100x150',
    customWidth: 100,
    customHeight: 150,
    unit: 'mm',
    detectionKeywords: [
      'amazon', 'ats', 'atspl', 'fba', 'shipment', 'amazon.in', 'sold on: www.amazon.in', 'awb #', 'pkg id', 'easy ship',
      'amazon seller', 'amzn', 'ats logistics', 'delivery station', 'sortzone', 'pdd:'
    ],
    dividerKeywords: [
      'tax invoice', 'order summary', 'customer order', 'shipping details - seller copy',
      'order slip', 'item description'
    ],
    detectDashedLine: true,
    targetSize: '100 × 150 mm (4×6")'
  }
};

class PlatformManager {
    constructor() {
      this.configs = { ...platformConfig };
      this.loadLiveConfig();
    }

    loadLiveConfig(force = false) {
      if (!force && this._cachedConfig && (Date.now() - this._lastConfigLoad < 5000)) {
        return;
      }
      const PLATFORMS_STORAGE_KEY = 'shipcrop_platforms_v20261127';
      try {
        if (typeof localStorage !== 'undefined') {
          // Clear legacy unversioned platform cache to force fresh platform defaults
          if (localStorage.getItem('shipcrop_platforms')) {
            localStorage.removeItem('shipcrop_platforms');
          }
        }
        const live = typeof localStorage !== 'undefined' ? localStorage.getItem(PLATFORMS_STORAGE_KEY) : null;
        if (live !== null) {
          const parsed = JSON.parse(live);
          if (Array.isArray(parsed) && parsed.length > 0) {
            this.configs = {};
            parsed.forEach(p => {
              if (p.id) {
                const base = platformConfig[p.id] || {};
                const isEnabled = p.status ? (p.status === 'active') : (p.enabled !== false);
                this.configs[p.id] = {
                  ...base,
                  ...p,
                  enabled: isEnabled,
                  status: isEnabled ? 'active' : 'disabled',
                  cropRatio: (p.cropMode === 'manual-crop' && p.cropMargins) ? { 
                      top: (parseFloat(p.cropMargins.top) || 0) / 100, 
                      bottom: (parseFloat(p.cropMargins.bottom) || 50) / 100, 
                      left: (parseFloat(p.cropMargins.left) || 2) / 100, 
                      right: (parseFloat(p.cropMargins.right) || 2) / 100 
                    } : (p.cropRatio || base.cropRatio || { top: 0.02, bottom: 0.50, left: 0.02, right: 0.02 }),
                  detectionKeywords: (Array.isArray(p.keywords) && p.keywords.length > 0) ? p.keywords : (base.detectionKeywords || [p.id])
                };
              }
            });
          }
        }
        this._lastConfigLoad = Date.now();
        this._cachedConfig = true;
      } catch (e) {}

      // Asynchronously fetch from server REST API /api/platforms (with fallback to platforms.json)
      if (!this._fetching && typeof window !== 'undefined' && window.location && window.location.protocol !== 'file:') {
        this._fetching = true;
        fetch('/api/platforms', { cache: 'no-store' })
          .then(r => {
            if (r.ok) return r.json();
            return fetch('platforms.json', { cache: 'no-store' }).then(res => res.ok ? res.json() : null);
          })
          .catch(() => {
            return fetch('platforms.json', { cache: 'no-store' }).then(res => res.ok ? res.json() : null).catch(() => null);
          })
          .then(data => {
            this._fetching = false;
            const platforms = (data && Array.isArray(data.platforms)) ? data.platforms : (Array.isArray(data) ? data : null);
            if (Array.isArray(platforms) && platforms.length > 0) {
              const prevJson = localStorage.getItem(PLATFORMS_STORAGE_KEY);
              const newJson = JSON.stringify(platforms);
              const changed = (prevJson !== newJson);
              if (changed) {
                localStorage.setItem(PLATFORMS_STORAGE_KEY, newJson);
              }
              platforms.forEach(p => {
                if (p.id) {
                  const base = platformConfig[p.id] || {};
                  const isEnabled = p.status ? (p.status === 'active') : (p.enabled !== false);
                  this.configs[p.id] = {
                    ...base,
                    ...p,
                    enabled: isEnabled,
                    status: isEnabled ? 'active' : 'disabled',
                    cropRatio: (p.cropMode === 'manual-crop' && p.cropMargins) ? { 
                        top: (parseFloat(p.cropMargins.top) || 0) / 100, 
                        bottom: (parseFloat(p.cropMargins.bottom) || 50) / 100, 
                        left: (parseFloat(p.cropMargins.left) || 2) / 100, 
                        right: (parseFloat(p.cropMargins.right) || 2) / 100 
                      } : (p.cropRatio || base.cropRatio || { top: 0.02, bottom: 0.50, left: 0.02, right: 0.02 }),
                    detectionKeywords: (Array.isArray(p.keywords) && p.keywords.length > 0) ? p.keywords : (base.detectionKeywords || [p.id])
                  };
                }
              });
              if (changed) {
                const inst = window.appInstance || window.shipCropApp;
                if (inst && typeof inst.populatePlatforms === 'function') {
                  inst.populatePlatforms();
                }
              }
            }
          })
          .catch(() => {
            this._fetching = false;
          });
      }
    }

    getAll() {
    return Object.values(this.configs);
  }

  get(id) {
    return this.configs[id] || null;
  }

  /**
   * Attempts automatic detection of platform from extracted text.
   * Returns matching platform object or null if uncertain.
   */
  detectFromText(extractedText = '', forcedId = null) {
    if (!extractedText || typeof extractedText !== 'string') return null;
    const lower = extractedText.toLowerCase();
    const compressed = lower.replace(/[\s\-_]/g, '');

    const checkMatch = (platId) => {
      let matched = false;

      const isHealthmugDoc = (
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
        (compressed.includes('orderedthrough') && (lower.includes('healthmug') || lower.includes('hmtsd')))
      );

      const isFlipkartDoc = !isHealthmugDoc && (
        compressed.includes('flipkart') ||
        compressed.includes('instakart') ||
        (!/\bod26\d{10,18}\b/i.test(lower) && /\bod[1345]\d{15,20}\b/i.test(lower)) ||
        /fmp[a-z0-9]{5,}/i.test(compressed) ||
        /fkg[a-z0-9]+/i.test(compressed)
      );

      const isMeeshoDoc = !isFlipkartDoc && !isHealthmugDoc && (
        compressed.includes('meesho') ||
        compressed.includes('fashnear') ||
        compressed.includes('valmo') ||
        compressed.includes('destinationcode') ||
        compressed.includes('destcode') ||
        compressed.includes('suppliercopy') ||
        compressed.includes('customerslip') ||
        compressed.includes('suborder') ||
        compressed.includes('suborderno') ||
        compressed.includes('suborderid') ||
        compressed.includes('returncode') ||
        compressed.includes('retcode') ||
        compressed.includes('checkthepayableamountontheapp') ||
        compressed.includes('donotcollectcash') ||
        compressed.includes('otherchargesarechargesthatareapplicabletoyourorder') ||
        compressed.includes('chargesforlogisticsfee') ||
        ((compressed.includes('destinationcode') || compressed.includes('destcode')) && (compressed.includes('returncode') || compressed.includes('retcode'))) ||
        (compressed.includes('productdetails') && (compressed.includes('sku') || compressed.includes('orderno') || compressed.includes('size') || compressed.includes('qty')) && (compressed.includes('suppliercopy') || compressed.includes('customerslip') || compressed.includes('suborder') || compressed.includes('checkthepayableamountontheapp') || compressed.includes('donotcollectcash'))) ||
        (compressed.includes('customeraddress') && (compressed.includes('returncode') || compressed.includes('retcode') || compressed.includes('checkthepayable') || compressed.includes('suppliercopy') || compressed.includes('customerslip') || compressed.includes('suborder') || compressed.includes('ifundelivered'))) ||
        (/\b\d{18,20}(?:_\d+)?\b/.test(lower) && (compressed.includes('pickup') || compressed.includes('destination') || compressed.includes('dest') || compressed.includes('return') || compressed.includes('ret') || compressed.includes('productdetails') || compressed.includes('suppliercopy')))
      );

      if (platId === 'meesho') {
        const isOtherBrand = compressed.includes('flipkart') || /fmp[a-z0-9]{5,}/i.test(compressed) || compressed.includes('amazonin') || lower.includes('sold on: www.amazon.in') || isHealthmugDoc;
        matched = !isOtherBrand && isMeeshoDoc;
      } else if (platId === 'healthmug') {
        matched = !isMeeshoDoc && isHealthmugDoc;
      } else if (platId === 'amazon') {
        matched = !isHealthmugDoc && !isMeeshoDoc && (
          compressed.includes('easyship') ||
          compressed.includes('amazonseller') ||
          compressed.includes('amazonin') ||
          compressed.includes('atslogistics') ||
          compressed.includes('atspl') ||
          lower.includes('sold on: www.amazon.in') ||
          lower.includes('sold on amazon') ||
          /\b\d{3}-\d{7}-\d{7}\b/.test(lower) ||
          /\b(37\d{10}|TBA\d{10,14})\b/.test(lower) ||
          (compressed.includes('awb') && compressed.includes('pdd')) ||
          lower.includes('fba') ||
          lower.includes('amazon') ||
          lower.includes('| qty:') ||
          /\b[A-Z0-9]{2,4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/.test(lower) ||
          (compressed.includes('customer') && compressed.includes('selfdeclaration')) ||
          (compressed.includes('sortzone') && (compressed.includes('deliverystation') || compressed.includes('sector')))
        );
      } else if (platId === 'flipkart') {
        const hasExplicitFlipkartBrand = compressed.includes('flipkart') || compressed.includes('instakart') || lower.includes('flipkart internet') || lower.includes('flipkart logistics') || lower.includes('ordered through flipkart');
        matched = !isMeeshoDoc && !isHealthmugDoc && (
          hasExplicitFlipkartBrand ||
          lower.includes('fk-order') ||
          lower.includes('mp_order') ||
          compressed.includes('ekart') ||
          /\bfkg[a-z0-9]{4,}\b/i.test(lower) ||
          /\bfmpp[a-z0-9]{4,}\b/i.test(lower) ||
          /\bfmpc[a-z0-9]{4,}\b/i.test(lower) ||
          /fmp[a-z0-9]{5,}/i.test(compressed) ||
          /\bod[1345]\d{15,20}\b/i.test(lower)
        );
      } else if (platId === 'dtdc') {
        matched = !isMeeshoDoc && !isHealthmugDoc && (compressed.includes('dtdc') || lower.includes('dtdc courier') || lower.includes('dtdc express'));
      } else if (platId === 'xpressbees') {
        matched = !isMeeshoDoc && !isHealthmugDoc && (compressed.includes('xpressbees') || compressed.includes('xpressbee') || lower.includes('xb express') || lower.includes('xb logistics'));
      }

      if (matched) return true;

      // Check via config keywords only for custom platforms (not core built-in platforms)
      if (!['meesho', 'healthmug', 'flipkart', 'amazon', 'dtdc', 'xpressbees'].includes(platId)) {
        const plat = this.configs[platId];
        if (plat && plat.enabled !== false) {
          const keywords = plat.detectionKeywords || plat.keywords || [];
          for (const kw of keywords) {
            const kwC = kw.toLowerCase().replace(/[\s\-_]/g, '');
            if (kwC.length > 2 && compressed.includes(kwC)) return true;
          }
        }
      }
      return false;
    };

    // 1. Content-based detection across supported platforms (Meesho & Healthmug prioritized first)
    if (checkMatch('meesho') && this.configs['meesho']?.enabled !== false) return this.configs['meesho'];
    if (checkMatch('healthmug') && this.configs['healthmug']?.enabled !== false) return this.configs['healthmug'];
    if (checkMatch('amazon') && this.configs['amazon']?.enabled !== false) return this.configs['amazon'];
    if (checkMatch('flipkart') && this.configs['flipkart']?.enabled !== false) return this.configs['flipkart'];
    if (checkMatch('dtdc') && this.configs['dtdc']?.enabled !== false) return this.configs['dtdc'];
    if (checkMatch('xpressbees') && this.configs['xpressbees']?.enabled !== false) return this.configs['xpressbees'];

    // 2. Custom platforms keyword iteration
    for (const [id, plat] of Object.entries(this.configs)) {
      if (plat.enabled === false) continue;
      if (checkMatch(id)) return plat;
    }

    // 3. Fallback to forced/selected platform if content could not be matched
    if (forcedId && forcedId !== 'auto' && this.configs[forcedId]) {
      return this.configs[forcedId];
    }

    return null;
  }
}

const platformManager = new PlatformManager();
window.platformManager = platformManager;

// Cross-tab real-time sync with Admin Panel
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'shipcrop_platforms' || !e.key) {
      platformManager.loadLiveConfig();
      const inst = window.appInstance || window.shipCropApp;
      if (inst && typeof inst.populatePlatforms === 'function') {
        inst.populatePlatforms();
      }
    }
  });
}
try {
  const syncChannel = new BroadcastChannel('shipcrop_sync_channel');
  syncChannel.onmessage = () => {
    platformManager.loadLiveConfig();
    const inst = window.appInstance || window.shipCropApp;
    if (inst && typeof inst.populatePlatforms === 'function') {
      inst.populatePlatforms();
    }
  };
} catch (e) {}



/**
 * ShipCrop Intelligent Shipping Label Detector
 * Dedicated, modular detection and dynamic cropping rules for:
 * 1. Flipkart (Ekart / 3PL, isolates shipping label and cuts Tax Invoice below)
 * 2. Healthmug (Amazon Shipping, isolates shipping label and cuts GST/Invoice below)
 * 3. Meesho (Full shipping slip: Customer Address + Product Details + Invoice, cuts bottom blank space)
 * 4. Amazon (Top-Left quadrant thermal label)
 */



class LabelDetector {
  /**
   * Detects available blank space below the product table using original PDF coordinates.
   * Finds the exact bottom of the product table and the top of the carrier routing box
   * or lower shipping details so that SKU + Qty can be placed cleanly line by line
   * without ever overlapping or covering existing shipping information.
   */
  static detectBlankSpaceBelowTable(textItems, cropBounds, isATS = false, scaleX = 1.0, scaleY = 1.0) {
    const minX = cropBounds.minX || (135.0 * scaleX);
    const maxX = cropBounds.maxX || (460.0 * scaleX);
    const minY = cropBounds.minY || (368.0 * scaleY);
    const maxY = cropBounds.maxY || (818.0 * scaleY);

    if (isATS) {
      // 1. Locate product table (# Item description / Healthmug Products) in original PDF
      const tableItems = textItems.filter(it => {
        if (!it.str || !it.transform) return false;
        const s = it.str.toLowerCase().trim();
        const y = it.transform[5];
        const x = it.transform[4];
        if (x < (minX - 10) || x > (maxX + 10) || y < (410 * scaleY) || y > (530 * scaleY)) return false;
        return (
          s.includes('item description') || s === '#' ||
          s.includes('healthmug products') || s.includes('od26') ||
          s.includes('qty :') || s.includes('qty:') ||
          (/^\d+$/.test(s) && y >= (440 * scaleY) && y <= (505 * scaleY))
        );
      });

      // Table bottom border on Amazon Shipping (ATS) labels sits at ~491 pt (scaled by scaleY).
      // 2026-12-09: asli Healthmug file ko naap kar confirm kiya — purana 468 wala andaza
      // 23 pt zyada neeche tha, isiliye SKU line item box se door latakti dikhti thi.
      let tableBottomY = 491.0 * scaleY;
      if (tableItems.length > 0) {
        const minItemY = Math.min(...tableItems.map(it => it.transform[5]));
        tableBottomY = Math.min(495.0 * scaleY, Math.max(468.0 * scaleY, minItemY - (7.0 * scaleY)));
      }

      // 2. Locate carrier routing box / lower shipping details below product table
      const lowerItems = textItems.filter(it => {
        if (!it.str || !it.transform) return false;
        const y = it.transform[5];
        const x = it.transform[4];
        if (x < (minX - 10) || x > (maxX + 10)) return false;
        return y < (tableBottomY - (10.0 * scaleY)) && y >= (minY + (15.0 * scaleY));
      });

      // Carrier routing box top border ('DLVR | CDUL | TRUCK / AIR | HUB' / BLUM / SBCZ) starts at 442.0 pt
      let carrierTopY = 442.0 * scaleY;
      if (lowerItems.length > 0) {
        const maxLowerY = Math.max(...lowerItems.map(it => it.transform[5] + (it.height || 10.0)));
        carrierTopY = Math.max(carrierTopY, maxLowerY + (4.0 * scaleY));
        carrierTopY = Math.min(tableBottomY - (12.0 * scaleY), carrierTopY);
      }

      // Safe plain white bounds: safely below table outline and safely above carrier routing box
      const safeTopY = tableBottomY - (2.0 * scaleY);
      const safeBottomY = carrierTopY + (2.5 * scaleY);
      const safeLeftX = minX + (12.0 * scaleX);
      const safeRightX = maxX - (11.0 * scaleX);
      const safeHeight = Math.max(0, safeTopY - safeBottomY);
      const safeWidth = safeRightX - safeLeftX;

      return {
        isATS: true,
        tableBottomY,
        carrierTopY,
        safeTopY,
        safeBottomY,
        leftX: safeLeftX,
        rightX: safeRightX,
        width: safeWidth,
        height: safeHeight
      };
    } else {
      const labelMinY = 560.0 * scaleY;
      const safeTopY = labelMinY - (6.0 * scaleY);
      const safeBottomY = minY + (7.0 * scaleY);
      const safeLeftX = minX + (8.0 * scaleX);
      const safeRightX = maxX - (8.0 * scaleX);

      return {
        isATS: false,
        tableBottomY: labelMinY,
        carrierTopY: safeBottomY,
        safeTopY,
        safeBottomY,
        leftX: safeLeftX,
        rightX: safeRightX,
        width: safeRightX - safeLeftX,
        height: safeTopY - safeBottomY
      };
    }
  }

  /**
   * SAFE-SPACE FALLBACK ENGINE FOR SHIPPING LABELS
   * 1. Automatically detect available blank white space before placing SKU and Qty.
   * 2. Place SKU entries only when sufficient safe space is available.
   * 3. If space is limited, reduce font size slightly and adjust line spacing within readable limits.
   * 4. If all entries cannot fit safely, do not force placement.
   * 5. Never overlap existing text, product tables, barcode, QR code, AWB, address or shipping details.
   * 6. If no safe space is available, skip SKU placement and show warning: "SKU not added – No safe blank space available."
   * 7. Always preserve the original shipping label without damaging or covering any information.
   */
  static evaluateSafeSpace(textItems, candidateBox, entries, options = {}) {
    const N = entries ? entries.length : 0;
    if (N === 0) {
      return { isSafe: false, warning: 'No SKU entries found to place.' };
    }

    const {
      minReadableFontSize = 4.5,
      maxFontSize = 8.0,
      minRowHeight = 5.5,
      maxRowHeight = 15.0,
      allowableExistingText = null,
      labelType = 'generic'
    } = options;

    let candMinX = candidateBox.minX;
    let candMaxX = candidateBox.maxX;
    let candMinY = candidateBox.minY;
    let candMaxY = candidateBox.maxY;

    // Scan all existing text items on page for collisions with candidate box
    const collidingObstacles = [];

    for (const it of textItems) {
      if (!it.str || !it.transform) continue;
      const str = it.str.trim();
      if (!str) continue;

      if (allowableExistingText && allowableExistingText(str, it)) {
        continue;
      }

      const itX = it.transform[4];
      const itY = it.transform[5];
      const itW = it.width || (str.length * 5.0);
      const itH = it.height || 9.0;

      const bMinX = itX - 2.0;
      const bMaxX = itX + itW + 2.0;
      const bMinY = itY - 2.5;
      const bMaxY = itY + itH + 2.0;

      const overlapsX = (bMinX < candMaxX && bMaxX > candMinX);
      const overlapsY = (bMinY < candMaxY && bMaxY > candMinY);

      if (overlapsX && overlapsY) {
        collidingObstacles.push({ str, bMinX, bMaxX, bMinY, bMaxY });
      }
    }

    let effectiveMinY = candMinY;
    let effectiveMaxY = candMaxY;

    if (collidingObstacles.length > 0) {
      collidingObstacles.sort((a, b) => a.bMinY - b.bMinY);

      let bestGapH = 0;
      let bestGapMinY = candMinY;
      let bestGapMaxY = candMinY;

      // Gap below lowest obstacle
      const bottomGap = collidingObstacles[0].bMinY - candMinY;
      if (bottomGap > bestGapH) {
        bestGapH = bottomGap;
        bestGapMinY = candMinY;
        bestGapMaxY = collidingObstacles[0].bMinY;
      }

      // Gap above highest obstacle
      const topGap = candMaxY - collidingObstacles[collidingObstacles.length - 1].bMaxY;
      if (topGap > bestGapH) {
        bestGapH = topGap;
        bestGapMinY = collidingObstacles[collidingObstacles.length - 1].bMaxY;
        bestGapMaxY = candMaxY;
      }

      // Gaps between adjacent obstacles
      for (let i = 0; i < collidingObstacles.length - 1; i++) {
        const gap = collidingObstacles[i + 1].bMinY - collidingObstacles[i].bMaxY;
        if (gap > bestGapH) {
          bestGapH = gap;
          bestGapMinY = collidingObstacles[i].bMaxY;
          bestGapMaxY = collidingObstacles[i + 1].bMinY;
        }
      }

      effectiveMinY = bestGapMinY + 1.0;
      effectiveMaxY = bestGapMaxY - 1.0;
    }

    const availableWidth = candMaxX - candMinX;
    const availableHeight = effectiveMaxY - effectiveMinY;

    // Minimum readable font size = 4.5 pt, minimum row height = 5.5 pt.
    // Minimum required height for N items = N * minRowHeight + 3.0 pt padding.
    const minRequiredHeight = N === 1 ? 11.0 : (N * minRowHeight + 3.0);
    const minRequiredWidth = 90.0;

    if (availableWidth < minRequiredWidth || availableHeight < minRequiredHeight) {
      return {
        isSafe: false,
        warning: 'SKU not added – No safe blank space available.',
        reason: `Insufficient safe blank space (Available: ${availableHeight.toFixed(1)} pt, Required: ${minRequiredHeight.toFixed(1)} pt for ${N} SKU entries).`
      };
    }

    // Space is available, but if limited, adjust font size and line spacing within readable limits
    let rowH, fontSize;
    if (N === 1) {
      fontSize = Math.min(maxFontSize, Math.max(5.5, Math.min(7.8, availableHeight * 0.45)));
      rowH = Math.min(maxRowHeight, Math.max(minRowHeight, availableHeight * 0.7));
    } else {
      rowH = Math.min(maxRowHeight, Math.max(minRowHeight, (availableHeight - 4.0) / N));
      fontSize = Math.min(maxFontSize, Math.max(minReadableFontSize, rowH * 0.75));
    }

    return {
      isSafe: true,
      minX: candMinX,
      maxX: candMaxX,
      minY: effectiveMinY,
      maxY: effectiveMaxY,
      width: availableWidth,
      height: availableHeight,
      rowH,
      fontSize,
      warning: null
    };
  }


  /**
   * Main detection function for a single page
   * @param {Object} pageData - { canvas, textContent, viewport, pageNum, originalWidth, originalHeight }
   * @param {string} forcedPlatformId - 'auto' or specific platform id ('flipkart', 'healthmug', 'meesho', etc.)
   * @returns {Object} { box: {x, y, width, height}, platform, confidence: 'high'|'uncertain', reason }
   */
  static async detect(pageData, forcedPlatformId = 'auto', isExplicitForce = false, fileName = '', matchedItems = []) {
    platformManager.loadLiveConfig(); // Live Sync with Admin Panel
    const { canvas, textContent, viewport } = pageData;
    // Unscaled PDF points (e.g. 595.28 x 841.89 for A4)
    const pageWidth = pageData.originalWidth || (viewport.viewBox ? (viewport.viewBox[2] - viewport.viewBox[0]) : (viewport.width / (viewport.scale || 1.8)));
    const pageHeight = pageData.originalHeight || (viewport.viewBox ? (viewport.viewBox[3] - viewport.viewBox[1]) : (viewport.height / (viewport.scale || 1.8)));
    const aspectRatio = pageHeight / pageWidth;

    const textItems = textContent?.items || [];
    const fullText = textItems.map(item => item.str).join(' ');
    const courier = this.detectCourier(fullText);
    const pageView = pageData.view || (viewport?.viewBox) || [0, 0, pageWidth, pageHeight];

    // 1. Determine platform (Auto-detect from text & file name first, then fallback to forced tab)
    let platform = null;
    let isForced = false;

    const detectedId = this.identifyPDFPlatform(fullText, fileName || pageData.sourceFileName || pageData.fileName || '');
    if (detectedId) {
      platform = platformManager.get(detectedId);
    } else if (isExplicitForce && forcedPlatformId && forcedPlatformId !== 'auto') {
      platform = platformManager.get(forcedPlatformId);
      isForced = true;
    } else {
      const detectedPlatform = platformManager.detectFromText(fullText, null);
      if (detectedPlatform) {
        platform = detectedPlatform;
      } else if (forcedPlatformId && forcedPlatformId !== 'auto') {
        platform = platformManager.get(forcedPlatformId);
        isForced = true;
      }
    }

    // 2. Already native 4x6 / thermal format check (only bypass if NO separate invoice is present on page)
    const isA4Sheet = (pageHeight > 700 || pageWidth > 500);
    const hasInvoice = isA4Sheet && /gst\/|invoice\/bill|tax invoice|sold by\s*:/i.test(fullText);
    // Amazon thermal label par bhi SKU/product name attach hona chahiye
    // (hamesha ON, koi toggle nahi) — isliye Amazon ko yahan early-return
    // mat karo, neeche cropAmazon overlay lagayega. Invoice remove karke
    // upload kiye hue 4x6 labels par SKU gayab hone ki yahi wajah thi.
    const isAmazonPlatform = platform && platform.id === 'amazon';
    if (!hasInvoice && !isAmazonPlatform && !(matchedItems && matchedItems.length > 0) && pageWidth <= 450 && pageHeight <= 650 && aspectRatio >= 1.25 && aspectRatio <= 1.7) {
      return {
        box: { x: 0.01, y: 0.01, width: 0.98, height: 0.98 },
        platform: platform || { id: 'thermal_4x6', name: '4×6 Thermal Label' },
        courier,
        confidence: 'high',
        reason: 'Native 4×6 thermal label format detected.'
      };
    }

    // 3. Apply dedicated platform-specific crop rules based on platform.cropMode
    if (platform) {
      const mode = platform.cropMode;

      // Mode: Keep Full Page (No Crop)
      if (mode === 'keep-full') {
        const keepBox = { x: 0.01, y: 0.01, width: 0.98, height: 0.98, pageWidth, pageHeight };
        // Amazon par crop mode jo bhi ho, product name/SKU overlay
        // attach hona chahiye — warna editor band ho jaata tha.
        if (platform.id === 'amazon') {
          const amz = this.cropAmazon(textItems, pageWidth, pageHeight, matchedItems);
          if (amz && amz.overlayText) keepBox.overlayText = amz.overlayText;
          if (amz && amz.sku) keepBox.sku = amz.sku;
        }
        return {
          box: keepBox,
          platform,
          courier,
          sku: keepBox.sku || this.detectProduct(fullText),
          confidence: 'high',
          reason: `Full page preserved as configured in Admin (${platform.name}).`
        };
      }

      // Mode: Custom Manual Crop Margins
      if (mode === 'manual-crop') {
        const m = platform.cropMargins || {};
        const top = (parseFloat(m.top) || 0) / 100;
        const bottom = (parseFloat(m.bottom) || 50) / 100;
        const left = (parseFloat(m.left) || 2) / 100;
        const right = (parseFloat(m.right) || 2) / 100;
        const w = Math.max(0.05, Math.min(1, 1.0 - (left + right)));
        const h = Math.max(0.05, Math.min(1, 1.0 - (top + bottom)));
        const manualBox = { x: left, y: top, width: w, height: h, pageWidth, pageHeight };
        if (platform.id === 'amazon') {
          const amz = this.cropAmazon(textItems, pageWidth, pageHeight, matchedItems);
          if (amz && amz.overlayText) manualBox.overlayText = amz.overlayText;
          if (amz && amz.sku) manualBox.sku = amz.sku;
        }
        return {
          box: manualBox,
          platform,
          courier,
          sku: manualBox.sku || this.detectProduct(fullText),
          confidence: 'high',
          reason: `Applied custom manual crop margins (${platform.name}).`
        };
      }

      // Mode: Flipkart Style
      if (mode === 'flipkart-style' || (!mode && platform.id === 'flipkart')) {
        const box = this.cropFlipkart(textItems, pageWidth, pageHeight);
        return {
          box,
          platform,
          courier,
          sku: this.detectProduct(fullText),
          confidence: 'high',
          reason: isForced
            ? 'Applied Flipkart shipping label crop (Tax Invoice excluded).'
            : 'Detected Flipkart shipping label format (Tax Invoice excluded).'
        };
      }

      // Mode: Meesho Style
      if (mode === 'meesho-style' || (!mode && platform.id === 'meesho')) {
        const box = this.cropMeesho(textItems, pageWidth, pageHeight);
        return {
          box,
          platform,
          courier,
          sku: this.detectProduct(fullText),
          confidence: 'high',
          reason: isForced
            ? 'Applied Meesho shipping label crop (Customer slip + Product details; Tax Invoice excluded).'
            : 'Detected Meesho shipping label format (Customer slip + Product details; Tax Invoice excluded).'
        };
      }

      // Mode: Amazon Style
      if (mode === 'amazon-style' || (!mode && platform.id === 'amazon')) {
        const box = this.cropAmazon(textItems, pageWidth, pageHeight, matchedItems);
        const effectiveCourier = box.courier || (courier && courier !== 'Standard Courier' ? courier : 'Amazon Shipping');
        const detectedSku = (box.overlayText && (box.overlayText.entries ? box.overlayText.entries.map(e => `${e.productName || e.sku}${e.qty > 1 ? ` (${e.qty})` : ''}`).join(', ') : box.overlayText.sku)) || box.sku || this.detectProduct(fullText);
        return {
          box,
          platform,
          courier: effectiveCourier,
          sku: detectedSku,
          confidence: 'high',
          reason: isForced
            ? 'Applied Amazon Easy Ship crop rules.'
            : 'Detected Amazon shipping label format.'
        };
      }

      // Mode: Healthmug Style (Dedicated 115 × 163 mm + Multi-SKU Overlay)
      if (mode === 'healthmug-style' || (mode === 'auto-invoice' && platform.id === 'healthmug') || (!mode && platform.id === 'healthmug')) {
        const isPreCroppedThermal = (pageWidth <= 450 && pageHeight <= 650 && (pageHeight <= 550 || !fullText.toLowerCase().includes('tax invoice')));
        if (isPreCroppedThermal) {
          return {
            box: { x: 0.0, y: 0.0, width: 1.0, height: 1.0, pageWidth, pageHeight, targetSize: '115 × 163 mm' },
            platform,
            courier: (fullText.toUpperCase().includes('DTDC') ? 'DTDC' : 'Amazon Shipping'),
            confidence: 'high',
            reason: `Preserved full 115×163 mm thermal shipping label for ${platform.name}.`
          };
        }

        const box = this.cropHealthmug(textItems, pageWidth, pageHeight, pageView, matchedItems);
        const effectiveCourier = box.courier || (courier !== 'Standard Courier' ? courier : (fullText.toUpperCase().includes('DTDC') ? 'DTDC' : 'Amazon Shipping'));
        return {
          box,
          platform,
          courier: effectiveCourier,
          sku: (box.overlayText && (box.overlayText.entries ? box.overlayText.entries.map(e => e.shortSku || e.sku).join(', ') : box.overlayText.sku)) || this.detectProduct(fullText),
          confidence: 'high',
          reason: isForced
            ? 'Applied Healthmug shipping label crop (GST Invoice excluded).'
            : 'Detected Healthmug shipping label format (GST Invoice excluded).'
        };
      }

      // Mode: Auto-Cut Tax Invoice (DTDC / XpressBees / Generic 3PL GST Invoice Cut)
      if (mode === 'auto-invoice' || (!mode && (platform.id === 'dtdc' || platform.id === 'xpressbees'))) {
        const isPreCroppedThermal = (pageWidth <= 450 && pageHeight <= 650 && (pageHeight <= 550 || !fullText.toLowerCase().includes('tax invoice')));
        if (isPreCroppedThermal) {
          return {
            box: { x: 0.0, y: 0.0, width: 1.0, height: 1.0, pageWidth, pageHeight },
            platform,
            courier: platform.id === 'dtdc' ? 'DTDC' : (platform.id === 'xpressbees' ? 'Xpressbees' : courier),
            confidence: 'high',
            reason: `Preserved full 4×6 thermal shipping label for ${platform.name}.`
          };
        }

        const box = this.cropAmazon(textItems, pageWidth, pageHeight, matchedItems);
        return {
          box,
          platform,
          courier: platform.id === 'dtdc' ? 'DTDC' : (platform.id === 'xpressbees' ? 'Xpressbees' : courier),
          confidence: 'high',
          reason: `Applied ${platform.name} shipping label crop.`
        };
      }

      // Fallback for custom platforms with cropRatio
      const cr = platform.cropRatio || { top: 0, bottom: 0.5, left: 0, right: 0 };
      const ratioBox = {
        x: cr.left,
        y: cr.top,
        width: 1.0 - (cr.left + cr.right),
        height: 1.0 - (cr.top + cr.bottom),
        pageWidth,
        pageHeight
      };
      if (platform.id === 'amazon') {
        const amz = this.cropAmazon(textItems, pageWidth, pageHeight, matchedItems);
        if (amz && amz.overlayText) ratioBox.overlayText = amz.overlayText;
        if (amz && amz.sku) ratioBox.sku = amz.sku;
      }
      return {
        box: ratioBox,
        platform,
        courier,
        sku: ratioBox.sku || this.detectProduct(fullText),
        confidence: 'high',
        reason: `Applied ${platform.name || 'custom'} platform crop rules.`
      };
    }

    // 4. Fallback for A4 shipping documents if platform is still generic/auto:
    const lowerText = fullText.toLowerCase();
    const compressedFallback = lowerText.replace(/[\s\-_]/g, '');

    const hasFallbackHealthmugMarkers = (
      lowerText.includes('healthmug') ||
      lowerText.includes('hmtsd') ||
      /\bhmtsd\d+/i.test(lowerText) ||
      /\bod26\d{10,18}\b/i.test(lowerText) ||
      lowerText.includes('ordered through healthmug') ||
      lowerText.includes('ordered from: healthmug') ||
      compressedFallback.includes('healthmugtechnologies') ||
      compressedFallback.includes('healthmugindia') ||
      compressedFallback.includes('healthmugproducts')
    );

    const isFallbackMeesho = !hasFallbackHealthmugMarkers && (
      lowerText.includes('meesho') ||
      lowerText.includes('destination code') ||
      lowerText.includes('dest code') ||
      lowerText.includes('dest:') ||
      lowerText.includes('supplier copy') ||
      lowerText.includes('customer slip') ||
      lowerText.includes('sub order') ||
      lowerText.includes('sub-order') ||
      lowerText.includes('suborder') ||
      lowerText.includes('valmo') ||
      lowerText.includes('return code') ||
      lowerText.includes('ret code') ||
      lowerText.includes('ret:') ||
      lowerText.includes('fashnear') ||
      lowerText.includes('if undelivered, return to') ||
      lowerText.includes('if undelivered return to') ||
      (lowerText.includes('customer address') && (lowerText.includes('supplier copy') || lowerText.includes('customer slip') || lowerText.includes('sub order') || lowerText.includes('sub-order'))) ||
      compressedFallback.includes('checkthepayableamountontheapp') ||
      compressedFallback.includes('donotcollectcash') ||
      compressedFallback.includes('otherchargesarechargesthatareapplicabletoyourorder') ||
      compressedFallback.includes('chargesforlogisticsfee') ||
      (lowerText.includes('product details') && (lowerText.includes('sku') || lowerText.includes('order no') || lowerText.includes('size') || lowerText.includes('qty')) && (lowerText.includes('supplier copy') || lowerText.includes('customer slip') || lowerText.includes('sub order') || lowerText.includes('sub-order') || compressedFallback.includes('checkthepayableamountontheapp') || compressedFallback.includes('donotcollectcash'))) ||
      (/\b\d{18,20}(?:_\d+)?\b/.test(lowerText) && (compressedFallback.includes('pickup') || compressedFallback.includes('destination') || compressedFallback.includes('dest') || compressedFallback.includes('return') || compressedFallback.includes('ret') || compressedFallback.includes('productdetails') || compressedFallback.includes('suppliercopy')))
    );

    if (isFallbackMeesho) {
      const plat = platformManager.get('meesho') || { id: 'meesho', name: 'Meesho' };
      return {
        box: this.cropMeesho(textItems, pageWidth, pageHeight),
        platform: plat,
        courier,
        sku: this.detectProduct(fullText),
        confidence: 'high',
        reason: 'Auto-detected Meesho shipping document.'
      };
    }

    const isFallbackHealthmug = !isFallbackMeesho && hasFallbackHealthmugMarkers;

    if (isFallbackHealthmug) {
      const plat = platformManager.get('healthmug') || { id: 'healthmug', name: 'Healthmug' };
      const box = this.cropHealthmug(textItems, pageWidth, pageHeight, pageView, matchedItems);
      const effectiveCourier = box.courier || (courier !== 'Standard Courier' ? courier : (fullText.toUpperCase().includes('DTDC') ? 'DTDC' : 'Amazon Shipping'));
      return {
        box,
        platform: plat,
        courier: effectiveCourier,
        confidence: 'high',
        reason: 'Auto-detected Healthmug shipping label.'
      };
    }

    if (!isFallbackHealthmug && (lowerText.includes('flipkart') || lowerText.includes('fmpp') || (!isFallbackMeesho && (lowerText.includes('e-kart') || lowerText.includes('ekart'))))) {
      const plat = platformManager.get('flipkart') || { id: 'flipkart', name: 'Flipkart' };
      return {
        box: this.cropFlipkart(textItems, pageWidth, pageHeight),
        platform: plat,
        courier,
        confidence: 'high',
        reason: 'Auto-detected Flipkart shipping label.'
      };
    }

    if (
      lowerText.includes('amazon') ||
      lowerText.includes('atspl') ||
      lowerText.includes('sold on: www.amazon.in') ||
      lowerText.includes('sold on amazon') ||
      lowerText.includes('easy ship') ||
      lowerText.includes('| qty:') ||
      /\b\d{3}-\d{7}-\d{7}\b/.test(lowerText) ||
      /\b(37\d{10}|TBA\d{10,14})\b/.test(lowerText) ||
      /\b[A-Z0-9]{2,4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/.test(fullText) ||
      (lowerText.includes('pdd') && (lowerText.includes('sortzone') || lowerText.includes('deliverystation') || lowerText.includes('sur'))) ||
      (lowerText.includes('customer self declaration') && lowerText.includes('end user consumption'))
    ) {
      const plat = platformManager.get('amazon') || { id: 'amazon', name: 'Amazon', targetSize: '100 × 150 mm' };
      return {
        box: this.cropAmazon(textItems, pageWidth, pageHeight, matchedItems),
        platform: plat,
        courier: courier !== 'Standard Courier' ? courier : 'Amazon Shipping',
        sku: this.detectProduct(fullText),
        confidence: 'high',
        reason: 'Auto-detected Amazon shipping label.'
      };
    }

    // 5. Default safe top-half crop for standard A4
    if (aspectRatio > 1.25) {
      const plat = { id: 'generic_top', name: 'Shipping Label', targetSize: 'Top 50%' };
      return {
        box: { x: 0.02, y: 0.015, width: 0.96, height: 0.485 },
        platform: plat,
        courier,
        confidence: 'high',
        reason: 'Auto-cropped shipping label area (Top 50% of A4).'
      };
    }

    // Fallback
    return {
      box: { x: 0.02, y: 0.02, width: 0.96, height: 0.50 },
      platform: null,
      courier,
      confidence: 'uncertain',
      reason: 'Platform could not be detected automatically.'
    };
  }

  /**
   * FLIPKART DYNAMIC CROP
   * Isolates the central shipping label box (E-Kart Logistics, AWB, Barcode, Address, SKU)
   * Outer box in PDF: X=[191.25, 403.50], Y=[461.75, 812.75]
   * Crop coordinates give a clean 6 pt margin around all borders:
   * X=[184, 411], Y=[458, 820]. Excludes Tax Invoice below (starts at Y=443).
   */
  /**
   * FLIPKART DYNAMIC CROP - CLEAN FINISHING
   * Isolates the standard Flipkart Ekart seller shipping label with 100% crisp borders,
   * barcodes, QR code, and customer address, cleanly excluding the Tax Invoice below.
   */
  static cropFlipkart(textItems, pageWidth, pageHeight) {
    // 1. If page is already pre-cropped
    if ((pageWidth <= 450 && pageHeight <= 650) || (pageHeight <= 450 && pageHeight / pageWidth < 1.7)) {
      return { x: 0.0, y: 0.0, width: 1.0, height: 1.0, pageWidth, pageHeight, targetSize: '75 × 125 mm' };
    }

    // Exact outer boundary of Flipkart shipping label box (in standard PDF points)
    // Left border: 190.5, Right border: 404.5 (width: 214.0 pt)
    // Bottom border: 461.0 (cleanly cuts Tax Invoice at 443), Top border: 813.5 (height: 352.5 pt)
    let minX = 190.5;
    let maxX = 404.5;
    let minY = 461.0;
    let maxY = 813.5;

    // Verify against actual text items if present, but ignore whitespace-only strings
    if (textItems && textItems.length > 0) {
      const labelText = textItems.filter(it => {
        if (!it.transform || !it.str || !it.str.trim()) return false;
        const x = it.transform[4];
        const y = it.transform[5];
        return y >= 460 && y <= 820 && x >= 170 && x <= 420;
      });
      if (labelText.length > 0) {
        const textXs = labelText.map(it => it.transform[4]);
        const textMinX = Math.min(...textXs);
        if (textMinX < 191.0 && textMinX >= 180.0) {
          minX = Math.floor(textMinX);
        }
        const textMaxX = Math.max(...labelText.map(it => it.transform[4] + (it.width || 0)));
        if (textMaxX > 404.0 && textMaxX <= 415.0) {
          maxX = Math.ceil(textMaxX);
        }
      }
    }

    const box = this.clampBox({
      x: minX / pageWidth,
      y: (pageHeight - maxY) / pageHeight,
      width: (maxX - minX) / pageWidth,
      height: (maxY - minY) / pageHeight
    });
    box.pageWidth = pageWidth;
    box.pageHeight = pageHeight;
    box.targetSize = '75 × 125 mm';
    return box;
  }

  /**
   * Reads ALL SKU and Qty entries from original Healthmug PDF
   */
  static extractAllHealthmugSKUs(textItems, pageWidth, pageHeight, isATS = false) {
    if (!textItems || textItems.length === 0) return [];

    // 1. Group text items into lines with a tight vertical delta (±3.5 pt)
    const lineMap = new Map();
    for (const item of textItems) {
      if (!item.str || !item.transform) continue;
      const str = item.str.trim();
      if (!str) continue;
      const y = Math.round(item.transform[5]);
      const x = Math.round(item.transform[4]);
      let matchedY = null;
      for (const existingY of lineMap.keys()) {
        if (Math.abs(existingY - y) <= 3.5) {
          matchedY = existingY;
          break;
        }
      }
      const targetY = matchedY !== null ? matchedY : y;
      if (!lineMap.has(targetY)) lineMap.set(targetY, []);
      lineMap.get(targetY).push({ str: item.str, x, y });
    }

    const lines = [];
    for (const [y, items] of lineMap.entries()) {
      items.sort((a, b) => a.x - b.x);
      const text = items.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
      if (text) lines.push({ y, text, items });
    }
    lines.sort((a, b) => b.y - a.y);

    // 2. Extract Order ID from invoice header
    let orderId = null;
    for (const l of lines) {
      const m = l.text.match(/Order\s*ID\s*[:#]?\s*(OD\d{10,26})/i);
      if (m) { orderId = m[1]; break; }
    }

    const items = [];

    // Method 1: Find all explicit 'SKU : ...' lines in invoice table
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const mSku = l.text.match(/SKU\s*[:=]\s*([\s\S]+?)(?=\s+HSN\s*:|\s+Qty|\s+\d{3,}\s+\d{2,}|\bItem ID\b|$)/i);
      if (mSku) {
        // Find Qty for this specific item (Qty column at x: 280..385)
        let qty = '1';
        const qtyItem = l.items.find(it => it.x >= 280 && it.x <= 385 && /^\d+$/.test(it.str.trim()));
        if (qtyItem) {
          qty = qtyItem.str.trim();
        } else {
          const nearbyQty = textItems.find(it => it.transform && it.transform[4] >= 280 && it.transform[4] <= 385 && Math.abs(it.transform[5] - l.y) <= 15 && /^\d+$/.test(it.str.trim()));
          if (nearbyQty) qty = nearbyQty.str.trim();
        }

        let fullSku = mSku[1].replace(/\s+HSN\s*:.*/i, '').replace(/\s+/g, ' ').trim();
        fullSku = fullSku.replace(/[:;,.]+$/, '').trim();
        // If fullSku ends with the qty number, trim it off cleanly
        if (fullSku.endsWith(' ' + qty)) {
          fullSku = fullSku.slice(0, -qty.length).trim();
        } else if (/\s+\d+$/.test(fullSku)) {
          const mTrailing = fullSku.match(/\s+(\d+)$/);
          if (mTrailing && (mTrailing[1] === qty || qty === '1')) {
            if (qty === '1' && mTrailing[1] !== '1') qty = mTrailing[1];
            fullSku = fullSku.slice(0, -mTrailing[0].length).trim();
          }
        }

        // CRITICAL: Extract ONLY the actual SKU code (Product Name is completely removed)
        let actualSkuCode = fullSku.replace(/^SKU\s*[:=-]\s*/i, '').replace(/^\d+[\s.)-]+/, '').trim();
        const mTag = actualSkuCode.match(/\(SKU:\s*([^)]+)\)/i);
        if (mTag) {
          actualSkuCode = mTag[1].trim();
        }
        if (!actualSkuCode) actualSkuCode = 'NA';

        // Product name = SKU line ke upar wali description line
        // (sirf site par jaankari ke liye — label par kabhi nahi jata)
        let productName = '';
        for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
          const prev = lines[j].text;
          if (!prev || prev.length < 4) continue;
          if (/SKU\s*[:=]|HSN\s*:|Item\s*ID|Description|Order\s*ID|Total|Invoice/i.test(prev)) break;
          productName = productName ? (prev + ' ' + productName) : prev;
        }

        // Find Item ID downwards
        let itemId = null;
        for (let j = i + 1; j <= Math.min(lines.length - 1, i + 3); j++) {
          const nextL = lines[j];
          const mItem = nextL.text.match(/Item\s*ID\s*[:=]?\s*(OD\d{10,26})/i);
          if (mItem) { itemId = mItem[1]; break; }
        }

        const existing = items.find(x => x.sku.toLowerCase() === actualSkuCode.toLowerCase());
        if (existing) {
          const curQ = parseInt(existing.qty || '1', 10);
          const addQ = parseInt(qty || '1', 10);
          existing.qty = (curQ + addQ).toString();
        } else {
          items.push({
            sku: actualSkuCode,
            shortSku: actualSkuCode,
            qty: qty,
            productName: productName || '',
            itemId: itemId || (orderId ? orderId + '01' : null),
            orderId: orderId
          });
        }
      }
    }

    // Method 2: Explicit SKU only (Strict rule: NEVER use Product Name or slip words as SKU)
    if (items.length === 0) {
      for (const it of textItems) {
        if (!it.str) continue;
        const m = it.str.match(/\bSKU\s*[:=-]\s*([^,\r\n;]+)/i);
        if (m) {
          let codeOnly = m[1].replace(/^\d+[\s.)-]+/, '').trim();
          if (codeOnly && codeOnly.length > 1 && !/^(products?|details?|healthmug)/i.test(codeOnly)) {
            items.push({
              sku: codeOnly,
              shortSku: codeOnly,
              qty: '1',
              orderId
            });
            break;
          }
        }
      }
    }

    return items;
  }

  /**
   * Backwards-compatible single-SKU extractor (preserves actual full SKU and product name)
   */
  static extractHealthmugSKU(textItems, pageWidth, pageHeight, isATS = false) {
    const all = this.extractAllHealthmugSKUs(textItems, pageWidth, pageHeight, isATS);
    if (all && all.length > 0) {
      return { entries: all, sku: all[0].sku || all[0].shortSku, qty: all[0].qty || '1' };
    }
    return { entries: [], sku: '', qty: '1' };
  }

  /**
   * Collision checking against all existing text items inside cropped label
   */
  static checkCollision(candidateBox, textItems, margin = 2.0) {
    for (const it of textItems) {
      if (!it.transform || !it.str || !it.str.trim()) continue;
      const ix = it.transform[4];
      const iy = it.transform[5];
      const iw = it.width || 8;
      const ih = it.height || 8;

      const itemBox = {
        minX: ix - margin,
        maxX: ix + iw + margin,
        minY: iy - 2.5 - margin,
        maxY: iy + ih + margin
      };

      const noOverlap = (
        candidateBox.x + candidateBox.w <= itemBox.minX ||
        candidateBox.x >= itemBox.maxX ||
        candidateBox.y + candidateBox.h <= itemBox.minY ||
        candidateBox.y >= itemBox.maxY
      );

      if (!noOverlap) {
        return { collides: true, item: it.str.trim() };
      }
    }
    return { collides: false };
  }

  /**
   * Finds genuinely empty space inside cropped label without covering or overlapping:
   * AWB, Barcode, QR code, Customer address, Return address, Courier details,
   * Order ID, Ordered Through, existing product info, or any logo/text.
   * If not enough safe blank space exists, returns null rather than covering information.
   */
  static findBlankSpaceForOverlay(textItems, cropBounds, courierName, isATS = true, entries = [], overwriteNative = true) {
      const n = entries ? entries.length : 0;
      if (n === 0) return null;
  
      const boxW = Math.min(230, (cropBounds.maxX - cropBounds.minX) * 0.70);
      const boxX = cropBounds.minX + 8;
      const boxMaxX = boxX + boxW;

      let lowestCriticalY = cropBounds.maxY;
      const labelItems = textItems.filter(it => {
        if (!it.transform || !it.str || !it.str.trim()) return false;
        const x = it.transform[4];
        const y = it.transform[5];
        return (x >= cropBounds.minX && x <= cropBounds.maxX && y >= cropBounds.minY && y <= cropBounds.maxY);
      });
  
      labelItems.forEach(it => {
        const itemX = it.transform[4];
        const itemW = it.width || (it.str.length * 5);
        const itemMaxX = itemX + itemW;
        
        if (itemMaxX >= boxX - 5 && itemX <= boxMaxX + 5) {
          const s = it.str.toLowerCase();
          if (overwriteNative) {
            if (s.match(/od\d{10,}/) || s.includes('gst') || s.match(/^:\s*[0-9a-z]+$/) || s.includes('ordered through') || s.includes('item id') || s.includes('item description') || s.includes('healthmug products') || s.includes('sa deals') || s.includes('return to') || s.includes('declaration')) {
               const bottom = it.transform[5] - 4;
               if (bottom < lowestCriticalY) lowestCriticalY = bottom;
            }
          } else {
            const bottom = it.transform[5] - 4;
            if (bottom < lowestCriticalY) lowestCriticalY = bottom;
          }
        }
      });
  
      let maxAvailH = lowestCriticalY - cropBounds.minY;
      
      const rowH = n === 1 ? 14 : (n === 2 ? 11.5 : (n === 3 ? 10.5 : 9.5));
      const requiredH = Math.max(15, n * rowH + 3);
  
      if (maxAvailH < 10) return null;
  
      const boxY = cropBounds.minY + 2;
      const finalH = Math.min(requiredH + 10, maxAvailH - 2);

      return {
        type: 'compact_badge',
        x: boxX,
        y: boxY,
        boxW: boxW,
        boxH: finalH,
        entries: entries.map(e => ({ sku: e.shortSku || e.sku, qty: e.qty })),
        rowHeight: rowH
      };
    }

  /**
   * HEALTHMUG DYNAMIC CROP - EXACT 113.4 x 157.9 mm (115 x 163 mm) FINISHING CROP
   * Calibrated to reference ground truth CropBox:
   * X = [136.82, 458.18] (width = 321.36 pt = 113.4 mm)
   * Y = [369.98, 817.60] (height = 447.62 pt = 157.9 mm)
   * And automated SKU overlay (ATS routing box checkbox / DTDC below Order ID).
   */
  static cropHealthmug(textItems, pageWidth, pageHeight, pageView = [0, 0, pageWidth, pageHeight], matchedItems = []) {
    const originX = pageView ? (pageView[0] || 0) : 0;
    const originY = pageView ? (pageView[1] || 0) : 0;
    const pWidth = pageView ? ((pageView[2] - pageView[0]) || pageWidth) : pageWidth;
    const pHeight = pageView ? ((pageView[3] - pageView[1]) || pageHeight) : pageHeight;
    const pageTop = originY + pHeight;

    const fullStr = textItems.map(it => it.str || '').join(' ').toUpperCase();
    let courier = this.detectCourier(fullStr);

    const isDTDC = /\b(DTDC|7D\d{8,})\b/i.test(fullStr) || courier === 'DTDC';
    const isXpressbees = /\b(XPRESSBEES|XPRESS BEES)\b/i.test(fullStr) || courier === 'Xpressbees';
    const isDelhivery = /\bDELHIVERY\b/i.test(fullStr) || courier === 'Delhivery';
    const isEkart = /\b(EKART|E-KART|FMPP|FMPC)\b/i.test(fullStr) || courier === 'Ekart';
    const isShadowfax = /\b(SHADOWFAX)\b/i.test(fullStr) || courier === 'Shadowfax';

    if (isDTDC) {
      courier = 'DTDC';
    } else if (isXpressbees) {
      courier = 'XpressBees';
    } else if (isDelhivery) {
      courier = 'Delhivery';
    } else if (isEkart) {
      courier = 'Ekart';
    } else if (isShadowfax) {
      courier = 'Shadowfax';
    } else {
      courier = 'Amazon Shipping';
    }

    const isATS = (courier === 'Amazon Shipping');

    const gstInvoice = textItems.find(it => {
      if (!it.transform || !it.str) return false;
      const s = it.str.toLowerCase().trim();
      const y = it.transform[5];
      return (s.includes('invoice/bill') || s.includes('tax invoice') || s.includes('sold by :')) && y < 360;
    });

    // Check if the page is already pre-cropped (e.g. 113.4 x 157.9 mm thermal label with NO separate invoice below)
    const isPreCropped = (pWidth <= 450 && pHeight <= 650 && (pHeight <= 550 || !fullStr.toLowerCase().includes('tax invoice')));

    if (isPreCropped) {
      const cropWmm = Math.round((pWidth * 25.4) / 72);
      const cropHmm = Math.round((pHeight * 25.4) / 72);
      return {
        x: 0.0,
        y: 0.0,
        width: 1.0,
        height: 1.0,
        pageWidth: pWidth,
        pageHeight: pHeight,
        courier,
        targetSize: `${cropWmm} × ${cropHmm} mm`,
        targetWidth: cropWmm,
        targetHeight: cropHmm
      };
    }

    // Pure PDF geometry scaling (calibrated from standard A4 595.28 × 841.89 pt)
    const scaleX = pWidth / 595.28;
    const scaleY = pHeight / 841.89;

    // Detect highest shipping label text / content boundary
    const labelCandidates = textItems.filter(it => {
      if (!it.transform || !it.str || !it.str.trim()) return false;
      const x = it.transform[4];
      const y = it.transform[5];
      return x >= 115.0 * scaleX && x <= 485.0 * scaleX && y >= 320.0 * scaleY && y <= pageTop;
    });
    let highestLabelY = 818.0 * scaleY;
    if (labelCandidates.length > 0) {
      const maxY = Math.max(...labelCandidates.map(it => it.transform[5] + (it.height || 10.0)));
      highestLabelY = Math.min(pageTop - 2.0, Math.max(790.0 * scaleY, maxY + 12.0 * scaleY));
    }

    // Extract SKU & Qty from invoice part or matchedItems from index
    const allSKUs = (matchedItems && matchedItems.length > 0)
      ? matchedItems
      : this.extractAllHealthmugSKUs(textItems, pageWidth, pageHeight, isATS);

    // Check if label already has SKU or product name printed in the label area
    const labelMinY = isATS ? (440.0 * scaleY) : (565.0 * scaleY);
    const hasLabelSku = textItems.some(it => {
      if (!it.transform || !it.str) return false;
      const s = it.str.trim();
      const x = it.transform[4];
      const y = it.transform[5];
      if (x < 135.0 * scaleX || x > 460.0 * scaleX || y < labelMinY || y > 820.0 * scaleY) return false;
      if (/SKU\s*[:=]/i.test(s)) return true;
      if (allSKUs && allSKUs.some(k => {
        const needle = (k.shortSku || k.sku || '').toLowerCase().trim();
        return needle.length > 3 && s.toLowerCase().includes(needle);
      })) return true;
      return false;
    });

    // Check if label already has all SKUs printed
    const allSkusAlreadyPresent = allSKUs && allSKUs.length > 0 && allSKUs.every(k => {
      const needle = (k.shortSku || k.sku || '').toLowerCase().trim();
      return needle.length > 2 && textItems.some(it => {
        if (!it.transform || !it.str) return false;
        const x = it.transform[4];
        const y = it.transform[5];
        return x >= 135.0 * scaleX && x <= 460.0 * scaleX && y >= labelMinY && y <= 820.0 * scaleY && it.str.toLowerCase().includes(needle);
      });
    });

    const shouldAddOverlay = isATS 
      ? (allSKUs && allSKUs.length > 0 && (!hasLabelSku || (allSKUs.length > 1 && !allSkusAlreadyPresent)))
      : (allSKUs && allSKUs.length > 0);

    // Exact Ground Truth for uncropped A4 / Letter:
    // Calibrated to preserve full 4x6 / 115x163 mm label and guarantee complete GSTIN line is visible from beginning to end
    const safeMinX = 135.00 * scaleX;
    const safeMaxX = 460.00 * scaleX;
    const safeMaxY = Math.min(pageTop, 818.00 * scaleY);
    const safeMinY = 368.00 * scaleY;

    const box = this.clampBox({
      x: (safeMinX - originX) / pWidth,
      y: (pageTop - safeMaxY) / pHeight,
      width: (safeMaxX - safeMinX) / pWidth,
      height: (safeMaxY - safeMinY) / pHeight
    });

    box.pageWidth = pageWidth;
    box.pageHeight = pageHeight;
    box.courier = courier;
    box.targetSize = '115 × 163 mm';
    box.targetWidth = 115;
    box.targetHeight = 163;

    // TASK 2 (Ship, 2026-12-09): Healthmug "Small Cropped Label" format —
    // sirf 3PL (non-ATS) A4 pages par. Label ke asal dotted border tak
    // crop (neeche wala masked invoice hissa bilkul nahi), aur SKU ON ho
    // to SKU+Qty Order ID ke right side wali khali patti mein print hoga.
    // Setting Settings panel se aati hai (localStorage seedha padho).
    let hmFormatSetting = 'full';
    let hmSkuSetting = true;
    try {
      hmFormatSetting = localStorage.getItem('shipcrop_hm_format') === 'small' ? 'small' : 'full';
      hmSkuSetting = localStorage.getItem('shipcrop_hm_sku') !== 'false';
    } catch (e) {}
    if (hmFormatSetting === 'small' && !isATS) {
      // Border geometry page ke APNE text se nikalo — 3PL label ke do
      // variant mile: (A) GST line border ke bilkul paas khatam hoti hai,
      // (B) Order ID ke neeche GST ki ek extra row ke saath border aur
      // neeche tak jata hai. Fixed constants variant B ka neeche wala
      // hissa kaat dete the, isliye:
      //  - Order ID value ka baseline = SKU zone ka anchor
      //  - Label ka sabse neeche wala text (GST row) = border bottom
      let valueBaseline = 627.4 * scaleY; // variant A fallback
      for (const it of textItems) {
        if (!it.transform || !it.str) continue;
        if (/\bOD\d{10,}\b/.test(it.str) && it.transform[4] < 240 * scaleX) {
          valueBaseline = it.transform[5];
          break;
        }
      }
      let lowestBaseline = null;
      for (const it of textItems) {
        if (!it.transform || !it.str || !it.str.trim()) continue;
        const ix = it.transform[4];
        const iy = it.transform[5];
        if (ix >= 140 * scaleX && ix <= 460 * scaleX &&
            iy < valueBaseline + 2 * scaleY && iy > valueBaseline - 32 * scaleY) {
          if (lowestBaseline === null || iy < lowestBaseline) lowestBaseline = iy;
        }
      }
      let borderLineY = 615.4 * scaleY; // variant A fallback
      if (lowestBaseline !== null) {
        const cand = lowestBaseline - 1.6 * scaleY;
        if (cand > valueBaseline - 34 * scaleY && cand < valueBaseline - 4 * scaleY) {
          borderLineY = cand;
        }
      }
      // Asal dotted border: x 135.6–458.5 (dono variants mein same),
      // upar 812.9, neeche borderLineY — chaaron taraf ~3pt padding
      let bMinX = 132.5 * scaleX, bMaxX = 461.5 * scaleX;
      let bMinY = borderLineY - 3.0 * scaleY, bMaxY = 816.0 * scaleY;
      const smallEntries = (allSKUs || []).slice(0, 7);
      const extraCount = (hmSkuSetting && smallEntries.length > 4) ? (smallEntries.length - 4) : 0;
      // 4 se zyada SKU: zone mein 4 lines ke baad baaki lines ke liye
      // border ke neeche ek patli safed patti (data kabhi lose nahi hoga)
      const extH = extraCount > 0 ? (extraCount * 9.5 + 6.0) * scaleY : 0;
      const borderBottomY = bMinY;
      if (extH > 0) bMinY -= extH;

      const smallBox = this.clampBox({
        x: (bMinX - originX) / pWidth,
        y: (pageTop - bMaxY) / pHeight,
        width: (bMaxX - bMinX) / pWidth,
        height: (bMaxY - bMinY) / pHeight
      });
      smallBox.pageWidth = pageWidth;
      smallBox.pageHeight = pageHeight;
      smallBox.courier = courier;
      // Generator ko bolo: is page ko platform ke 115 × 163 size mein
      // force-fit mat karo — natural border size hi output rakho
      smallBox.forceAutoFit = true;
      const swMm = Math.round((bMaxX - bMinX) * 25.4 / 72);
      const shMm = Math.round((bMaxY - bMinY) * 25.4 / 72);
      smallBox.targetSize = `${swMm} × ${shMm} mm`;
      smallBox.targetWidth = swMm;
      smallBox.targetHeight = shMm;

      if (hmSkuSetting && smallEntries.length > 0) {
        // Safety: SKU zone mein pehle se koi text to nahi? (rects Order ID
        // value ke baseline ke hisaab se — upar ki lines: x 230–383,
        // neeche ki lines: x 230–350 taaki GST line aur 'Ordered Through'
        // se takrao na ho)
        const zoneRects = [
          { x0: 230 * scaleX, x1: 383 * scaleX, y0: valueBaseline - 3 * scaleY, y1: valueBaseline + 23 * scaleY },
          { x0: 230 * scaleX, x1: 350 * scaleX, y0: valueBaseline - 16 * scaleY, y1: valueBaseline - 3 * scaleY }
        ];
        const intruder = textItems.some(it => {
          if (!it.transform || !it.str || !it.str.trim()) return false;
          const ix = it.transform[4];
          const iy = it.transform[5];
          return zoneRects.some(r => ix >= r.x0 && ix <= r.x1 && iy >= r.y0 && iy <= r.y1);
        });
        if (intruder) {
          smallBox.skuPlacementWarning = 'The SKU area already has text on it, so the SKU was not printed on the small label.';
          smallBox.skuPlacementSkipped = true;
          smallBox.overlayText = null;
        } else {
          // Per-line baselines: Order ID value ke baseline se offsets —
          // 1 SKU = value row ke bilkul paas; zyada SKU = strip mein
          // upar-neeche phailti hain, border ke andar hi
          const offsets = smallEntries.length === 1 ? [5.6]
            : smallEntries.length === 2 ? [11.6, 0.6]
            : smallEntries.length === 3 ? [14.6, 4.8, -5.0]
            : [15.1, 6.9, -1.3, -9.5];
          const baseLines = offsets.map(o => valueBaseline + o * scaleY);
          smallBox.overlayText = {
            type: 'healthmug_small',
            courier,
            sku: smallEntries[0].shortSku || smallEntries[0].sku || '',
            qty: smallEntries[0].qty || '1',
            entries: smallEntries,
            // SKU zone (bottom-up points, page ke asal scale par)
            zoneX: 233.0 * scaleX,
            zoneBaselines: baseLines,
            zoneTopBaseline: baseLines[0],
            zoneRightTop: 376.0 * scaleX,
            zoneRightLow: 346.0 * scaleX,
            // Extension band (sirf extraCount > 0 par)
            extCount: extraCount,
            extBandTopY: borderBottomY,
            extBandBottomY: bMinY,
            boxMinX: bMinX,
            boxMaxX: bMaxX
          };
        }
      }
      return smallBox;
    }

    if (shouldAddOverlay) {
      const topSKU = allSKUs[0];
      const skuText = topSKU.shortSku || topSKU.sku;
      const qtyText = topSKU.qty || '1';

      if (isATS) {
        // Dynamic Blank Space Detection using original PDF coordinates
        const cropBounds = { minX: safeMinX, maxX: safeMaxX, minY: safeMinY, maxY: safeMaxY };
        const blankSpace = LabelDetector.detectBlankSpaceBelowTable(textItems, cropBounds, true, scaleX, scaleY);

        const candBox = {
          minX: blankSpace.leftX,
          maxX: blankSpace.rightX,
          minY: blankSpace.safeBottomY,
          maxY: blankSpace.safeTopY
        };

        const safeCheck = LabelDetector.evaluateSafeSpace(textItems, candBox, allSKUs, {
          minReadableFontSize: 4.5,
          maxFontSize: 7.8,
          minRowHeight: 5.5,
          labelType: 'healthmug_ats'
        });

        if (!safeCheck.isSafe) {
          box.skuPlacementWarning = safeCheck.warning;
          box.skuPlacementSkipped = true;
          box.overlayText = null;
        } else {
          box.overlayText = {
            type: 'healthmug_ats',
            x: blankSpace.leftX,
            y: blankSpace.safeBottomY,
            boxW: blankSpace.width,
            boxH: blankSpace.height,
            tableBottomY: blankSpace.tableBottomY,
            carrierTopY: blankSpace.carrierTopY,
            safeTopY: blankSpace.safeTopY,
            safeBottomY: blankSpace.safeBottomY,
            sku: skuText,
            qty: qtyText,
            text: `SKU: ${skuText} | QTY: ${qtyText}`,
            entries: allSKUs,
            safeSpace: safeCheck
          };
        }
      } else {
        const labelTextItems = textItems.filter(it => it.transform && it.transform[5] >= (565.0 * scaleY) && it.str && it.str.trim());
        let lowestLabelTextY = 575.0 * scaleY;
        if (labelTextItems.length > 0) {
          const minY = Math.min(...labelTextItems.map(it => it.transform[5] - (it.height || 9.0)));
          lowestLabelTextY = Math.min(lowestLabelTextY, minY);
        }
        const rawMaskTopY = Math.min(562.0 * scaleY, lowestLabelTextY - 6.0 * scaleY);
        // Leak guard: the white mask must fully cover the invoice's first row right
        // below the dotted line (it previously stopped ~26 pt short, leaving a thin
        // strip of invoice text visible). Raise the mask top, capped below the
        // label's own GST line (~592 pt on A4) so label content is never whited out.
        const maskTopY = Math.min(588.0 * scaleY, rawMaskTopY + 26.0 * scaleY);

        const candBox = isPreCropped
          ? { minX: 12.0, maxX: 314.0, minY: 10.0, maxY: 210.0 }
          : { minX: 148.0 * scaleX, maxX: 446.0 * scaleX, minY: 370.0 * scaleY, maxY: maskTopY - 4.0 };

        const safeCheck = LabelDetector.evaluateSafeSpace(textItems, candBox, allSKUs, {
          minReadableFontSize: 4.5,
          maxFontSize: 8.0,
          minRowHeight: 5.5,
          labelType: 'healthmug_3pl',
          allowableExistingText: (str, it) => {
            const y = it.transform ? it.transform[5] : 0;
            // Any text below the dotted line belongs to the old invoice to be whited out
            return y < (maskTopY + 1.5);
          }
        });

        if (!safeCheck.isSafe) {
          box.skuPlacementWarning = safeCheck.warning;
          box.skuPlacementSkipped = true;
          box.overlayText = null;
          box.mask = null;
        } else {
          if (isPreCropped) {
            box.mask = {
              x: 2.0,
              y: 2.0,
              width: pWidth - 4.0,
              height: 216.0
            };
            box.overlayText = {
              type: 'healthmug_3pl',
              courier: courier,
              maskTopY: 216.0,
              sku: skuText,
              qty: qtyText,
              text: `SKU: ${skuText} | QTY: ${qtyText}`,
              entries: allSKUs,
              isPreCropped: true,
              safeSpace: safeCheck,
              blankArea: {
                x: safeCheck.minX,
                topY: safeCheck.maxY,
                bottomY: safeCheck.minY,
                width: safeCheck.width,
                height: safeCheck.height
              }
            };
          } else {
            // Crisp white mask starting directly below the dotted line covering the slim SKU band
            box.mask = {
              x: safeMinX - 2.0,
              y: safeMinY - 2.0,
              width: (safeMaxX - safeMinX) + 4.0,
              height: maskTopY - (safeMinY - 2.0)
            };
            box.overlayText = {
              type: 'healthmug_3pl',
              courier: courier,
              maskTopY: maskTopY,
              safeBottomY: safeMinY,
              minX: safeMinX,
              maxX: safeMaxX,
              sku: skuText,
              qty: qtyText,
              text: `SKU: ${skuText} | QTY: ${qtyText}`,
              entries: allSKUs,
              isPreCropped: false,
              safeSpace: safeCheck,
              blankArea: {
                x: safeMinX,
                topY: maskTopY,
                bottomY: safeMinY,
                width: safeMaxX - safeMinX,
                height: maskTopY - safeMinY
              }
            };
          }
        }
      }
    }

    return box;
  }

  /**
   * MEESHO DYNAMIC CROP - CLEAN FINISHING
   * Keeps the full Meesho shipping label, customer address, return address, courier name,
   * barcode, QR code, and Product Details table with 100% crisp borders intact,
   * while cleanly and completely cutting off the Tax Invoice below.
   */
  static cropMeesho(textItems, pageWidth, pageHeight) {
    // 1. If page is already cropped (e.g. landscape banner or already slip height <= 450pt)
    if ((pageWidth <= 450 && pageHeight <= 650) || (pageHeight <= 450 && pageHeight / pageWidth < 0.75)) {
      return { x: 0.0, y: 0.0, width: 1.0, height: 1.0, pageWidth, pageHeight, targetSize: '210 × 120 mm' };
    }

    const realItems = textItems.filter(it => it.str && it.str.trim().length > 0 && it.transform);
    const prodHdr = realItems.find(it => {
      const s = (it.str || '').toLowerCase().trim();
      return s === 'product details' || s.includes('product details');
    });
    const orderNoHdr = realItems.find(it => (it.str || '').toLowerCase().includes('order no'));
    const taxInvoice = realItems.find(it => {
      const s = (it.str || '').toLowerCase().trim();
      return s === 'tax invoice' || s.includes('tax invoice') || s.includes('taxinvoice');
    });

    const taxY = taxInvoice && taxInvoice.transform ? taxInvoice.transform[5] : 490;
    const hdrY = (orderNoHdr && orderNoHdr.transform ? orderNoHdr.transform[5] : (prodHdr && prodHdr.transform ? prodHdr.transform[5] - 15 : 529.67));

    // Explicit keywords belonging to the Tax Invoice section below the shipping label:
    const invoiceKeywords = ['tax invoice', 'bill to', 'ship to', 'sold by', 'gstin', 'recipient', 'order date', 'invoice no', 'invoice date', 'original for'];

    // Find genuine product row items (strictly below the table headers, strictly above Tax Invoice)
    const prodRowItems = realItems.filter(it => {
      if (!it.transform) return false;
      const y = it.transform[5];
      if (y >= hdrY - 5) return false;
      if (y <= taxY + 5) return false;
      const s = (it.str || '').toLowerCase().trim();
      if (invoiceKeywords.some(k => s.includes(k))) return false;
      return true;
    });

    // Default target height: 120 mm (340.15 pt, approx 501.8 pt on A4)
    let cutoffY = Math.max(0, pageHeight - 340.15);

    if (prodRowItems.length > 0) {
      const lowest = prodRowItems.sort((a,b) => a.transform[5] - b.transform[5])[0];
      // Table bottom border is 5.8 pt below text; cutoff at 8.73 pt below text guarantees
      // 100% preservation of the bottom border while safely cutting off the tax invoice.
      cutoffY = lowest.transform[5] - 8.73;
    } else if (taxInvoice && taxInvoice.transform) {
      cutoffY = taxInvoice.transform[5] + 10.7;
    }

    // Always guarantee we stay strictly above the tax invoice
    if (taxInvoice && taxInvoice.transform) {
      cutoffY = Math.max(taxInvoice.transform[5] + 8.0, cutoffY);
    }

    // Perfect finishing: full width across page boundaries (0 to 1.0) so outer borders remain crisp and unbroken
    const box = {
      x: 0.0,
      y: 0.0,
      width: 1.0,
      height: Math.max(0.1, Math.min(1.0, (pageHeight - cutoffY) / pageHeight))
    };

    box.pageWidth = pageWidth;
    box.pageHeight = pageHeight;
    box.targetSize = '210 × 120 mm';

    return box;
  }

  /**
   * AMAZON DYNAMIC CROP
   * Standard 4x6 inch (100 × 150 mm) thermal shipping label
   * Fully preserves shipping label (Barcode, AWB, Addresses, QR codes, Declaration table, Carrier Routing box, Sold on, ATSPL)
   * cleanly and completely cutting off the Tax Invoice below.
   * Attaches clean plain-text SKU Name & Qty in blank gap above carrier routing box.
   */
  static extractAmazonOrderDetails(textItems, pageFullText = '') {
    const items = [];
    const lines = [];
    let orderId = '';
    let awb = '';
    let invoiceNo = '';

    const fullStr = pageFullText || textItems.map(it => it.str || '').join(' ');
    const lowerFull = fullStr.toLowerCase();

    const hasInvoiceHeader = (
      lowerFull.includes('tax invoice') || lowerFull.includes('retail invoice') || lowerFull.includes('bill of supply') ||
      lowerFull.includes('cash memo') || lowerFull.includes('triplicate for supplier') ||
      lowerFull.includes('duplicate for transporter') || lowerFull.includes('original for recipient') ||
      (lowerFull.includes('invoice number') && lowerFull.includes('invoice date') && lowerFull.includes('sold by'))
    );
    const hasMeeshoLabel = (
      lowerFull.includes('customer address') ||
      lowerFull.includes('destination code') ||
      lowerFull.includes('return code') ||
      lowerFull.includes('supplier copy') ||
      lowerFull.includes('check the payable amount on the app') ||
      lowerFull.includes('product details') ||
      lowerFull.includes('donotcollectcash') ||
      lowerFull.includes('do not collect cash') ||
      lowerFull.includes('fashnear') ||
      lowerFull.includes('meesho')
    );
    const hasFlipkartLabel = (
      lowerFull.includes('ordered through flipkart') ||
      lowerFull.includes('instakart') ||
      lowerFull.includes('flipkart')
    );
    const hasHealthmugLabel = (
      lowerFull.includes('ordered through healthmug') ||
      lowerFull.includes('healthmug') ||
      lowerFull.includes('hmtsd')
    );
    const hasShippingLabel = (
      hasMeeshoLabel ||
      hasFlipkartLabel ||
      hasHealthmugLabel ||
      lowerFull.includes('awb') ||
      lowerFull.includes('tracking') ||
      lowerFull.includes('waybill') ||
      lowerFull.includes('pdd') ||
      lowerFull.includes('sortzone') ||
      lowerFull.includes('delivery station') ||
      lowerFull.includes('deliverystation') ||
      lowerFull.includes('amazon easy ship') ||
      lowerFull.includes('atspl') ||
      lowerFull.includes('ats logistics') ||
      lowerFull.includes('amazon shipping') ||
      lowerFull.includes('| qty:') ||
      /\b(37\d{10}|TBA\d{10,14})\b/.test(lowerFull) ||
      lowerFull.includes('delhivery') ||
      lowerFull.includes('blue dart') ||
      lowerFull.includes('xpressbees') ||
      lowerFull.includes('ecom express')
    );
    const hasInvoiceTableSignals = (
      lowerFull.includes('authorized signatory') ||
      lowerFull.includes('amount in words') ||
      lowerFull.includes('signature') ||
      (lowerFull.includes('hsn') && (lowerFull.includes('total') || lowerFull.includes('rate') || lowerFull.includes('cgst') || lowerFull.includes('sgst'))) ||
      (lowerFull.includes('description') && (lowerFull.includes('unit price') || lowerFull.includes('gross amount') || lowerFull.includes('taxable value')))
    );
    // Pure invoice page: invoice header + table hai, lekin asli label wale
    // nishan (Ship To / Delivery Station / SortZone / ATSPL / Sold on) nahi.
    // Sirf "AWB / Tracking ID / courier naam" invoice page par bhi hota hai —
    // usse invoice ko label samajh lene se SKU pairing toot jaati thi
    // (ek label par SKU aata tha, ek par nahi). Combined label+invoice page
    // par Ship To / Sold on hota hai, woh pure invoice nahi banta.
    const hasStrongLabelSignals = (
      lowerFull.includes('ship to') ||
      lowerFull.includes('delivery station') ||
      lowerFull.includes('deliverystation') ||
      lowerFull.includes('sortzone') ||
      lowerFull.includes('atspl') ||
      lowerFull.includes('sold on') ||
      lowerFull.includes('carrier routing') ||
      hasMeeshoLabel || hasFlipkartLabel || hasHealthmugLabel
    );
    const isPureInvoicePage = Boolean(hasInvoiceHeader && hasInvoiceTableSignals && !hasStrongLabelSignals);

    for (const it of textItems) {
      if (!it.str || !it.str.trim()) continue;
      const str = it.str.trim();
      const x = it.transform ? Math.round(it.transform[4] * 10) / 10 : 0;
      const y = it.transform ? Math.round(it.transform[5] * 10) / 10 : 0;
      lines.push({ str, x, y, width: it.width || 0 });

      if (!orderId) {
        const mOrd = str.match(/\b(\d{3}-\d{7}-\d{7})\b/) || str.match(/Order\s*(?:ID|Id|Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_\-\/]+(?:\s+\d+\s*(?:pc|pcs|pieces?|pk|pack))?)/i) || str.match(/Order\s*(?:ID|Id|Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_\-]+)/i);
        if (mOrd) orderId = mOrd[1].trim();
      }
      if (!awb) {
        const mAwb = str.match(/\bAWB\s*[:#]?\s*(\d{10,16}|TBA\d{10,14})\b/i) || str.match(/\b(37\d{10}|TBA\d{10,14})\b/);
        if (mAwb) awb = mAwb[1].trim();
      }
      if (!invoiceNo) {
        const mInv = str.match(/Invoice\s*(?:Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_-]+)/i) || str.match(/\b(IN[-–]\d+)\b/i);
        if (mInv) invoiceNo = mInv[1].trim();
      }
    }

    if (!orderId) {
      const mOrdFull = fullStr.match(/\b(\d{3}-\d{7}-\d{7})\b/) || fullStr.match(/Order\s*(?:ID|Id|Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_\-\/]+(?:\s+\d+\s*(?:pc|pcs|pieces?|pk|pack))?)/i) || fullStr.match(/Order\s*(?:ID|Id|Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_\-]+)/i);
      if (mOrdFull) orderId = mOrdFull[1].trim();
    }
    if (!awb) {
      const mAwbFull = fullStr.match(/\bAWB\s*[:#]?\s*(\d{10,16}|TBA\d{10,14})\b/i) || fullStr.match(/\b(37\d{10}|TBA\d{10,14})\b/);
      if (mAwbFull) awb = mAwbFull[1].trim();
    }
    if (!invoiceNo) {
      const mInvFull = fullStr.match(/Invoice\s*(?:Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_-]+)/i) || fullStr.match(/\b(IN[-–]\d+)\b/i);
      if (mInvFull) invoiceNo = mInvFull[1].trim();
    }

    // Sort lines top to bottom (descending y), then left to right (ascending x)
    lines.sort((a, b) => (Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x));

    // Find Table Header (Description / Qty)
    const descHdr = lines.find(l => /^description$/i.test(l.str.trim()) || /^item\s+description$/i.test(l.str.trim()) || /^title$/i.test(l.str.trim()) || /\bdescription\b/i.test(l.str.trim()));
    const qtyHdr = lines.find(l => /\bqty\b/i.test(l.str.trim()) || /^(?:qty\.?|quantity|nos\.?)$/i.test(l.str.trim())) ||
                   lines.find(l => /^(?:units?)$/i.test(l.str.trim()) && !lines.some(p => Math.abs(p.y - l.y) <= 10 && /price/i.test(p.str)));

    if (descHdr) {
      const descX = descHdr.x;
      const qtyX = qtyHdr ? qtyHdr.x : (descX > 200 ? descX + 160 : 340.0);

      // Find all header lines near descHdr.y (within 15 pt)
      const hdrLines = lines.filter(l => Math.abs(l.y - descHdr.y) <= 15.0 && /^(?:sl\.?|no\.?|description|item|title|unit|price|qty|quantity|net|amount|tax|rate|type|total)$/i.test(l.str.trim()));
      const minHdrY = hdrLines.length > 0 ? Math.min(...hdrLines.map(l => l.y)) : descHdr.y;

      // Stop lines: TOTAL, Grand Total, Amount in Words, Tax, Signatory, etc.
      const stopMatches = lines.filter(l => l.y < minHdrY && /^(?:TOTAL\b|GRAND\s*TOTAL\b|AMOUNT\s*IN\s*WORDS\b|AUTHORIZED\s*SIGNATORY\b|WHETHER\s*TAX\b|PAYMENT\s*TRANSACTION\b)/i.test(l.str.trim()));
      const tableBottomY = stopMatches.length > 0 ? Math.max(...stopMatches.map(l => l.y)) + 2.0 : 80;

      // Filter lines strictly in the table body
      const tableLines = lines.filter(l => l.y < minHdrY - 2.0 && l.y >= tableBottomY);

      // Group into rows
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

        // Check if row is purely HSN or tax breakdown
        if (/^HSN\s*:\s*\d+/i.test(rowText) || /^(?:IGST|CGST|SGST|Tax|Total|INR)/i.test(rowText)) continue;

        const mSkuExplicit = rowText.match(/(?<![A-Za-z0-9-])SKU\s*[:#]\s*([^,\r\n;()]+)/i);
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
          const extraWords = rowItems.filter(it => it !== descItem && it !== slNoItem && it.x >= descX - 10 && it.x < qtyX - 10 && !/^\d+$/.test(it.str) && !/^\d+\.\d{2}$/.test(it.str) && !it.str.includes('₹'));
          if (extraWords.length > 0) {
            name = [descItem, ...extraWords].filter(Boolean).sort((a,b) => a.x - b.x).map(w => w.str.trim()).join(' ');
          }
          curProduct = {
            rawText: name,
            productName: name,
            sku: (mSkuExplicit ? mSkuExplicit[1].trim() : (mSkuCryptic ? mSkuCryptic[1].trim() : '')),
            qty: rowQty || 1
          };
        } else if (curProduct) {
          if (rowQty && (!curProduct.qty || curProduct.qty === 1)) curProduct.qty = rowQty;
          if (mSkuExplicit) curProduct.sku = mSkuExplicit[1].trim();
          else if (mSkuCryptic && !curProduct.sku) curProduct.sku = mSkuCryptic[1].trim();
          if (descItem) curProduct.rawText += ' ' + descItem.str.trim();
        }
      }
      if (curProduct) items.push(curProduct);

      items.forEach(it => {
        let clean = it.rawText || it.productName;
        // ASIN hamesha B0 se shuru nahi hota (asal invoice mein B ke baad
        // digit badal sakta hai) — sirf B0 wala pattern SKU khali chhod
        // deta tha. Description mein "| <10-char ASIN> (variant)" hota hai;
        // alag SKU code na ho to ASIN hi SKU field mein jayega taaki
        // editor/label par code dikhe, seller chahe to badal sakta hai.
        const mAsin = clean.match(/\|\s*([A-Z0-9]{10})\b/i);
        if (mAsin && !it.sku) it.sku = mAsin[1].toUpperCase();
        const mAsinSku = clean.match(/\|\s*[A-Z0-9]{10}\s*(?:\(\s*([^()]+?)\s*\))/i) ||
                         clean.match(/\(\s*([^()]{2,40})\s*\)\s*(?:HSN|\|\s*[A-Z0-9]{10}|$|\r\n)/i);
        if (mAsinSku && mAsinSku[1]) {
          let shortName = mAsinSku[1].trim();
          const words = shortName.split(/\s+/);
          shortName = words.map(w => {
            const re = new RegExp('\\b' + w + '\\b', 'i');
            const mRaw = (it.rawText || '').match(re);
            if (mRaw && mRaw[0].toUpperCase() === w.toUpperCase() && mRaw[0] !== w) {
              return mRaw[0];
            }
            return w;
          }).join(' ');
          // "Fake Product 1 (FAKE-SKU-1)" jaisa ho to bracket wala code SKU
          // hai aur naam bracket se pehle wala — dono label par aayenge:
          // "Fake Product 1 (FAKE-SKU-1) | QTY: 2". ASIN wala purana rule
          // (bracket = chhota naam) waisa hi rahega.
          const nameBeforeParen = clean.slice(0, clean.indexOf('(')).replace(/\|\s*[A-Z0-9]{10}\s*$/i, '').trim();
          const isCodeLike = !/\s/.test(shortName) && /[A-Za-z]/.test(shortName) && /[-_\d]/.test(shortName);
          if (isCodeLike && nameBeforeParen && !/\|\s*[A-Z0-9]{10}/i.test(clean)) {
            if (!it.sku) it.sku = shortName;
            it.shortSku = it.sku;
            it.productName = nameBeforeParen;
          } else {
            // Amazon rule: invoice ka POORA product name label par jayega.
            // Pehle sirf ASIN ke bracket wala chhota hissa (jaise variant)
            // naam ban jaata tha, isliye asal product name dikhta hi nahi
            // tha. Ab "| ASIN (bracket)" hata kar poori description naam
            // hai; bracket code jaisa ho to SKU, warna naam ke aakhir mein
            // bracket mein variant ke roop mein rehta hai.
            let fullName = clean
              .replace(/\|\s*[A-Z0-9]{10}\s*(?:\(\s*[^()]+?\s*\))?/i, ' ')
              .replace(/\s+/g, ' ')
              .replace(/[\s|]+$/, '')
              .trim();
            if (isCodeLike) {
              if (!it.sku) it.sku = shortName;
            } else if (shortName && !fullName.toLowerCase().includes(shortName.toLowerCase())) {
              fullName = fullName ? `${fullName} (${shortName})` : shortName;
            }
            it.shortSku = it.sku || '';
            it.productName = fullName || shortName;
          }
        } else {
          // "Product Name (SKU-CODE)" — bracket wala code hi SKU hai,
          // naam bracket se pehle wala. Pehle poora bracket naam ban jaata
          // tha aur sku galat ("1") aa jaata tha.
          const mParenCode = clean.match(/^(.*?)\s*\(\s*([A-Za-z0-9][A-Za-z0-9_\-\/.]{1,39})\s*\)\s*$/);
          if (mParenCode && /[A-Za-z]/.test(mParenCode[2]) && /[-_\d]/.test(mParenCode[2]) && !/\s/.test(mParenCode[2])) {
            if (!it.sku) it.sku = mParenCode[2].trim();
            clean = mParenCode[1].trim();
          }
          if (mAsinSku) clean = clean.replace(/\|\s*[A-Z0-9]{10}.*$/, '').trim();
          clean = clean.replace(/(?<![A-Za-z0-9-])SKU\s*[:#]\s*.*$/i, '').trim();
          clean = clean.replace(/[\s|]+$/, '').trim();
          if (clean.endsWith('(')) clean = clean.slice(0, -1).trim();
          clean = clean.replace(/^\d+\s*[\.\-]?\s*/, '').trim();
          it.productName = clean;
          it.shortSku = it.sku || '';
        }
      });
    }

    // Fallback: Check for legible product/SKU lines on label (e.g. "<SKU> | Qty: <N>")
    if (items.length === 0) {
      for (const l of lines) {
        const m = l.str.match(/^(.+?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
        if (m && !m[1].toLowerCase().includes('order id')) {
          const rawName = m[1].trim();
          const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(rawName);
          if (!isStatutory && rawName.length >= 2) {
            items.push({
              rawText: rawName,
              productName: rawName,
              sku: rawName,
              shortSku: rawName,
              qty: parseInt(m[2], 10) || 1
            });
          }
        }
      }
    }
    if (items.length === 0) {
      // "<SKU> | Qty: N" kabhi ek text item mein nahi, tukdo mein aata hai
      // ("SKU-1", "|", "Qty:", "2"). Ek hi line (same y) ke tukde jod kar dekho,
      // warna poori page text se galat lamba naam pakad leta tha.
      const byY = new Map();
      for (const l of lines) {
        const key = Math.round(l.y / 4);
        if (!byY.has(key)) byY.set(key, []);
        byY.get(key).push(l);
      }
      for (const group of byY.values()) {
        const joined = group.sort((a, b) => a.x - b.x).map(l => l.str).join(' ').replace(/\s+/g, ' ').trim();
        const m = joined.match(/^(.+?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
        if (m && !m[1].toLowerCase().includes('order id')) {
          const rawName = m[1].trim();
          const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(rawName);
          if (!isStatutory && rawName.length >= 2 && rawName.length <= 60) {
            items.push({ rawText: rawName, productName: rawName, sku: rawName, shortSku: rawName, qty: parseInt(m[2], 10) || 1 });
          }
        }
      }
    }
    if (items.length === 0) {
      const mFullSku = fullStr.match(/([A-Za-z0-9_\-.\s]{2,40}?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
      if (mFullSku && !mFullSku[1].toLowerCase().includes('order id')) {
        const rawName = mFullSku[1].trim();
        const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(rawName);
        if (!isStatutory && rawName.length >= 2) {
          items.push({
            rawText: rawName,
            productName: rawName,
            sku: rawName,
            shortSku: rawName,
            qty: parseInt(mFullSku[2], 10) || 1
          });
        }
      }
    }
    if (items.length === 0) {
      let candidateSku = '';
      let candidateQty = 1;
      for (let i = 0; i < lines.length; i++) {
        const txt = lines[i].str.trim();
        const mSkuHyphen = txt.match(/^([A-Z0-9]{2,4}-[A-Z0-9]{4}-[A-Z0-9]{4})$/i);
        if (mSkuHyphen && !candidateSku) candidateSku = mSkuHyphen[1].trim();
        const mQtyLine = txt.match(/^(?:Total\s*)?Qty\s*[:=]?\s*(\d+)$/i) || txt.match(/^(\d+)\s+Units?$/i);
        if (mQtyLine) candidateQty = parseInt(mQtyLine[1], 10) || 1;
      }
      if (candidateSku) {
        items.push({
          rawText: candidateSku,
          productName: candidateSku,
          sku: candidateSku,
          shortSku: candidateSku,
          qty: candidateQty
        });
      }
    }

    // Piece count detection: e.g. "Order Id: 303/0 2pc" or "303/0 2pc" or "Pack of 2"
    const mPiece = fullStr.match(/(?:Order\s*(?:Id|ID|No\.?)|SKU|MSKU)\s*[:#]?\s*.*?\b(\d+)\s*(?:pc|pcs|pieces?|pk|pack)\b/i) ||
                   fullStr.match(/\b([A-Za-z0-9_\-./]+)\s+(\d+)\s*(?:pc|pcs|pieces?)\b/i) ||
                   fullStr.match(/\b(?:pack|set|combo)\s*(?:of)?\s*(\d+)\b/i);
    const pieceCount = mPiece ? parseInt(mPiece[1] || mPiece[2], 10) : 0;
    if (pieceCount >= 2) {
      if (items.length > 0) {
        items.forEach(it => {
          if (!it.qty || it.qty < pieceCount) it.qty = pieceCount;
          if (it.sku) it.sku = it.sku.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
          if (it.shortSku) it.shortSku = it.shortSku.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
          if (it.productName) it.productName = it.productName.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
        });
      } else {
        let fallbackSku = '';
        if (mPiece[1] && isNaN(Number(mPiece[1]))) fallbackSku = mPiece[1].trim();
        else if (orderId) fallbackSku = orderId.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
        if (fallbackSku) {
          items.push({
            rawText: fallbackSku,
            productName: fallbackSku,
            sku: fallbackSku,
            shortSku: fallbackSku,
            qty: pieceCount
          });
        }
      }
    }

    return { orderId, awb, invoiceNo, items, hasInvoiceHeader, hasShippingLabel, isPureInvoicePage };
  }

  /**
   * Amazon order index: har label page ko uske invoice ke items se jodo.
   * pageDetails = har page ka extractAmazonOrderDetails() result (order mein).
   * Rules:
   *  - Invoice page ke items hi asal hain; label page ka weak fallback
   *    (jaise "| Qty:" line) unhe overwrite nahi karega.
   *  - Pure invoice page apne pehle wale label se judta hai; agar pehle
   *    wala page bhi invoice hai ya invoice pehle aaya hai, to agle label se.
   *  - byFilePage key: `${fIdx}_${pageNumber}` (1-based), purana format.
   */
  static buildAmazonOrderIndex(pageDetails, fIdx = 0) {
    const index = { byOrderId: new Map(), byAwb: new Map(), byInvoiceNo: new Map(), byFilePage: new Map() };
    const invoicePages = new Set();
    pageDetails.forEach((d, i) => { if (d && d.isPureInvoicePage && d.items && d.items.length > 0) invoicePages.add(i); });

    const setStrong = (map, key, items, strong) => {
      if (!key) return;
      if (strong || !map.has(key)) map.set(key, items);
    };

    pageDetails.forEach((details, i) => {
      if (!details || !details.items || details.items.length === 0) return;
      const strong = invoicePages.has(i);
      setStrong(index.byOrderId, details.orderId, details.items, strong);
      setStrong(index.byAwb, details.awb, details.items, strong);
      setStrong(index.byInvoiceNo, details.invoiceNo ? details.invoiceNo.toUpperCase() : '', details.items, strong);
      setStrong(index.byFilePage, `${fIdx}_${i + 1}`, details.items, strong);
    });

    // Invoice -> label pairing (orderId match na ho tab bhi SKU mile)
    for (const i of invoicePages) {
      const items = pageDetails[i].items;
      let target = -1;
      if (i > 0 && !invoicePages.has(i - 1)) target = i - 1;
      else if (i + 1 < pageDetails.length && !invoicePages.has(i + 1)) target = i + 1;
      if (target >= 0) index.byFilePage.set(`${fIdx}_${target + 1}`, items);
    }
    return index;
  }

  static matchAmazonItems(index, details, pageIndex0, fIdx = 0) {
    if (!index || !details) return (details && details.items) || [];
    if (details.orderId && index.byOrderId.has(details.orderId)) return index.byOrderId.get(details.orderId);
    if (details.awb && index.byAwb.has(details.awb)) return index.byAwb.get(details.awb);
    if (details.invoiceNo && index.byInvoiceNo.has(details.invoiceNo.toUpperCase())) return index.byInvoiceNo.get(details.invoiceNo.toUpperCase());
    const pageKey = `${fIdx}_${pageIndex0 + 1}`;
    if (index.byFilePage.has(pageKey)) return index.byFilePage.get(pageKey);
    if (details.items && details.items.length > 0) return details.items;
    if (index.byOrderId.size === 1) return Array.from(index.byOrderId.values())[0];
    if (index.byInvoiceNo.size === 1) return Array.from(index.byInvoiceNo.values())[0];
    return [];
  }

  static cropAmazon(textItems, pageWidth, pageHeight, matchedItems = []) {
    const isThermalDimensions = (pageWidth <= 450 && pageHeight <= 650) || (pageHeight <= 450 && pageHeight / pageWidth < 1.7);
    const hasTaxInvoice = (textItems && textItems.length > 0) && textItems.some(it => {
      const s = (it.str || '').toLowerCase();
      return (it.transform && it.transform[5] < pageHeight * 0.52) && (
        s.includes('tax invoice') || s.includes('retail invoice') || s.includes('bill of supply')
      );
    });

    let box;
    let labelBottomY = 380.0;
    let labelTopY = 828.0;
    let minX = 15.0;
    let maxX = pageWidth - 15.0;

    // Full-page label if pre-cropped thermal OR if no on-page tax invoice exists (e.g. multi-page with separate invoice or pure vector/image label)
    const isFullPageLabel = isThermalDimensions || !hasTaxInvoice;

    if (isFullPageLabel) {
      labelBottomY = 0.0;
      labelTopY = pageHeight;
      minX = 0.0;
      maxX = pageWidth;
      box = {
        x: 0.0,
        y: 0.0,
        width: 1.0,
        height: 1.0,
        pageWidth,
        pageHeight,
        targetSize: '100 × 150 mm',
        courier: 'Amazon Shipping'
      };
    } else {
      // 2. Locate boundaries on A4 / multi-section page
      const taxInvoiceItems = textItems.filter(it => {
        if (!it.str || !it.transform) return false;
        const s = it.str.toLowerCase().trim();
        const y = it.transform[5];
        return (y < pageHeight * 0.52) && (
          s.includes('tax invoice') || s.includes('retail invoice') || s.includes('bill of supply') ||
          s.includes('cash memo') || s.includes('original for recipient') || s.includes('duplicate for transporter') ||
          (s.includes('invoice number') && y < 420) || (s.includes('sold by') && y < 420)
        );
      });

      let taxCutoffY = 0;
      if (taxInvoiceItems.length > 0) {
        taxCutoffY = Math.max(...taxInvoiceItems.map(it => it.transform[5])) + 8.0;
      } else {
        const dashedLine = textItems.find(it => {
          if (!it.str || !it.transform) return false;
          return (it.str.includes('---') || it.str.includes('_ _ _') || it.str.match(/-{4,}/)) && it.transform[5] < pageHeight * 0.52;
        });
        if (dashedLine) {
          taxCutoffY = dashedLine.transform[5] + 6.0;
        }
      }

      const bottomLabelItems = textItems.filter(it => {
        if (!it.str || !it.transform) return false;
        const s = it.str.toLowerCase().trim();
        const y = it.transform[5];
        return y >= 370 && y <= 455 && (
          s.includes('sold on') || s.includes('amazon.in') || s.includes('atspl') ||
          s === '1' || (it.transform[4] > 280 && it.transform[4] < 340 && s === '1') ||
          s.includes('blum') || s.includes('sbcz') || s.includes('mhyd') || s.includes('hybd')
        );
      });

      if (bottomLabelItems.length > 0) {
        labelBottomY = Math.min(...bottomLabelItems.map(it => it.transform[5])) - 10.0;
      } else if (taxCutoffY > 0) {
        labelBottomY = taxCutoffY;
      } else {
        // On A4 sheets, Amazon shipping label is located in the top half (boundary ~380 pt)
        labelBottomY = pageHeight > 600 ? 380.0 : 15.0;
      }
      if (taxCutoffY > 0) {
        labelBottomY = Math.max(labelBottomY, taxCutoffY);
      }

      const topLabelItems = textItems.filter(it => {
        if (!it.transform || !it.str) return false;
        const y = it.transform[5];
        const s = it.str.toLowerCase();
        return y >= 700 && (s.includes('awb') || s.includes('sur') || s.includes('pdd') || s.includes('prepaid') || s.includes('cod') || s.includes('ship to'));
      });

      if (topLabelItems.length > 0) {
        labelTopY = Math.min(pageHeight, Math.max(...topLabelItems.map(it => it.transform[5])) + 16.0);
      }

      const midLabelItems = textItems.filter(it => {
        if (!it.transform || !it.str || !it.str.trim()) return false;
        const y = it.transform[5];
        return y >= labelBottomY && y <= labelTopY;
      });

      if (midLabelItems.length > 0) {
        const itemsMaxX = Math.max(...midLabelItems.map(it => it.transform[4] + (it.width || 20)));
        const itemsMinX = Math.min(...midLabelItems.map(it => it.transform[4]));
        if (pageWidth > 450 && itemsMaxX < 320) {
          minX = 10.0;
          maxX = Math.max(itemsMaxX + 25.0, (pageWidth / 2) - 10.0);
        } else if (pageWidth > 450 && itemsMinX > 270) {
          minX = (pageWidth / 2) + 5.0;
          maxX = pageWidth - 10.0;
        }
      }

      box = this.clampBox({
        x: minX / pageWidth,
        y: (pageHeight - labelTopY) / pageHeight,
        width: (maxX - minX) / pageWidth,
        height: (labelTopY - labelBottomY) / pageHeight
      });

      box.pageWidth = pageWidth;
      box.pageHeight = pageHeight;
      box.targetSize = '100 × 150 mm';
      box.courier = 'Amazon Shipping';
    }

    // 3. Extract items: use matched items from index or extract from on-page invoice
    let items = (matchedItems && matchedItems.length > 0) ? matchedItems : [];
    if (items.length === 0) {
      const details = this.extractAmazonOrderDetails(textItems);
      if (details.items.length > 0) items = details.items;
      else items = this.extractAmazonSKUs(textItems, labelBottomY);
    }

    // Piece count detection directly on label text / Order ID (e.g. "Order Id: 303/0 2pc" or "303/0 2pc")
    const fullStr = (textItems || []).map(it => it.str || '').join(' ');
    const mPiece = fullStr.match(/(?:Order\s*(?:Id|ID|No\.?)|SKU|MSKU)\s*[:#]?\s*.*?\b(\d+)\s*(?:pc|pcs|pieces?|pk|pack)\b/i) ||
                   fullStr.match(/\b([A-Za-z0-9_\-./]+)\s+(\d+)\s*(?:pc|pcs|pieces?)\b/i) ||
                   fullStr.match(/\b(?:pack|set|combo)\s*(?:of)?\s*(\d+)\b/i);
    const pieceCount = mPiece ? parseInt(mPiece[1] || mPiece[2], 10) : 0;
    if (pieceCount >= 2) {
      if (items && items.length > 0) {
        items.forEach(it => {
          if (!it.qty || it.qty < pieceCount) it.qty = pieceCount;
          if (it.sku) it.sku = it.sku.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
          if (it.shortSku) it.shortSku = it.shortSku.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
          if (it.productName) it.productName = it.productName.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
        });
      }
    }

    // Blank kabhi nahi: naam khali ho to SKU naam ban jayega. SKU khali
    // ho to khali hi rahega — poora product name SKU field mein ghusne
    // se editor mein naam/SKU alag edit nahi hota tha aur line mein
    // naam do baar aa sakta tha. Dono khali wali entry hata do.
    if (items && items.length > 0) {
      items = items
        .map(e => {
          let sku = (e.sku || e.shortSku || '').trim();
          const productName = (e.productName || '').trim();
          if (sku && productName && sku.toLowerCase() === productName.toLowerCase()) sku = '';
          return { ...e, sku, shortSku: sku, productName: productName || sku };
        })
        .filter(e => e.sku || e.productName);
    }

    // 4. Attach overlay in safe blank slot or at cryptic SKU position
    if (items && items.length > 0) {
      const labelSkuItem = textItems.find(it => {
        if (!it.str || !it.transform) return false;
        const s = it.str.trim();
        const y = it.transform[5];
        return y >= labelBottomY && y <= labelTopY && (s.includes('| Qty:') || (s.toLowerCase().includes('sku') && !s.toLowerCase().includes('order id')));
      });

      let targetX = minX + 15.0;
      let targetY;
      let targetW = Math.max(260.0, (maxX - minX) - 30.0);

      if (labelSkuItem) {
        targetX = labelSkuItem.transform[4] || (minX + 15.0);
        targetY = (labelSkuItem.transform[5] || 460.0) - 4.0;
        targetW = Math.min(345.0, maxX - targetX - 10.0);
      } else {
        // Find ATS carrier routing box at bottom of label (BLUM, SBCZ, MTVC, ATSPL, SOLD ON)
        // Strictly avoid matching DELIVERY STATION or SORTZONE which sit in middle next to Order Id!
        const carrierBoxItem = textItems.find(it => {
          if (!it.str || !it.transform) return false;
          const s = it.str.toUpperCase().trim();
          const y = it.transform[5];
          return y >= labelBottomY && y <= labelBottomY + 120 && (
            s.includes('BLUM') || s.includes('SBCZ') || s.includes('MTVC') ||
            s.includes('ATSPL') || s.includes('SOLD ON') || s.includes('AMAZON.IN') ||
            /^[A-Z]{3,4}\s+[A-Z0-9]{3,4}/.test(s)
          );
        });
        if (carrierBoxItem) {
          const carrierTopY = carrierBoxItem.transform[5] + 16.0;
          targetY = carrierTopY + 4.0;
        } else {
          // Fallback based on coordinate space:
          if (labelBottomY < 50.0) {
            targetY = labelBottomY + (labelTopY - labelBottomY) * 0.20;
            targetX = 35.0;
            targetW = Math.min(520.0, pageWidth - 70.0);
          } else {
            // A4 half-sheet: label bottom is at ~405..415, safe slot above carrier box is at ~458
            targetY = labelBottomY + 48.0;
          }
        }
      }

      // Clamp targetY inside label boundaries
      const minY = labelBottomY + 10.0;
      const maxY = labelTopY - 30.0;
      targetY = Math.max(minY, Math.min(maxY, targetY));

      const N = items.length;
      // Lamba product name ek line mein bahut chhota ho jaata tha —
      // naam ki lambai ke hisaab se 2-3 line ki jagah rakho.
      const longestName = Math.max(...items.map(e => ((e.productName || e.sku || '') + '').length));
      const charsPerLine = Math.max(28, Math.floor(targetW / 5.4));
      const nameLines = N === 1 ? Math.min(3, Math.max(1, Math.ceil((longestName + 10) / charsPerLine))) : 1;
      const boxH = N === 1 ? Math.max(16.0, nameLines * 13.0 + 4.0) : (N === 2 ? 26.0 : Math.min(42.0, N * 11.5));
      const totalQty = Math.max(pieceCount, items.reduce((sum, e) => sum + (parseInt(e.qty, 10) || 1), 0));

      // Amazon par SKU/product name hamesha ON hai (koi toggle nahi) —
      // ek hi fixed slot busy ho to SKU chhodna galat hai (ek label par
      // aata tha, ek par nahi). Pehle fixed slot, phir aas-paas ki khali
      // jagah dhoondo; sirf jab label ke neeche wale hisse mein kahin bhi
      // khali patti na mile tabhi skip karo.
      const safeOpts = {
        minReadableFontSize: 4.5,
        maxFontSize: 8.5,
        minRowHeight: 5.5,
        labelType: 'amazon_sku',
        allowableExistingText: (str) => {
          return str.includes('| Qty:') || (str.toLowerCase().includes('sku') && !str.toLowerCase().includes('order id'));
        }
      };
      const labelH = labelTopY - labelBottomY;
      const scanTopY = Math.min(maxY, labelBottomY + labelH * 0.45);
      const candidates = [
        { minX: targetX, maxX: targetX + targetW, minY: targetY, maxY: targetY + boxH },
        // Fixed slot ke aas-paas bada area — evaluateSafeSpace beech ki khali gap dhoond lega
        { minX: targetX, maxX: targetX + targetW, minY: Math.max(minY, targetY - 36), maxY: Math.min(scanTopY, targetY + boxH + 54) },
        // Poori chaudaai, label ke neeche wala hissa
        { minX: minX + 12, maxX: maxX - 12, minY: minY, maxY: scanTopY },
      ];
      // Neeche se upar chhoti pattiyan bhi try karo
      for (let y = minY; y + 14 <= scanTopY; y += 8) {
        candidates.push({ minX: minX + 12, maxX: maxX - 12, minY: y, maxY: y + Math.max(18, boxH + 4) });
      }
      let safeCheck = null;
      for (const candBox of candidates) {
        if (candBox.maxY - candBox.minY < 12 || candBox.maxX - candBox.minX < 90) continue;
        const res = LabelDetector.evaluateSafeSpace(textItems, candBox, items, safeOpts);
        if (res.isSafe) { safeCheck = res; break; }
        if (!safeCheck) safeCheck = res;
      }

      if (!safeCheck || !safeCheck.isSafe) {
        // Safe blank patti na mile tab bhi product name/SKU gayab nahi
        // hoga — fixed slot (carrier routing box ke upar wali jagah) par
        // white backing ke saath attach karo, taaki naam label par dikhe
        // aur SKU Editor mein edit bhi ho sake. Pehle overlay null ho
        // jaata tha, isliye editor "cannot be changed" bolkar band ho
        // jaata tha aur product name dikhta hi nahi tha (ATS label).
        box.skuPlacementWarning = safeCheck ? safeCheck.warning : 'SKU placed in the standard slot.';
        box.skuPlacementSkipped = false;
        box.overlayText = {
          type: 'amazon_sku',
          x: targetX,
          y: targetY,
          boxW: targetW,
          boxH: Math.max(16.0, boxH),
          entries: items,
          sku: items[0].sku || '',
          productName: items[0].productName || '',
          qty: totalQty || 1,
          safeSpace: safeCheck
        };
        box.sku = items.map(e => `${e.productName || e.sku}${e.sku && e.productName && !e.productName.includes(e.sku) ? ` (${e.sku})` : ''}${e.qty > 1 ? ` (${e.qty})` : ''}`).join(', ');
      } else {
        box.overlayText = {
          type: 'amazon_sku',
          x: safeCheck.minX,
          y: safeCheck.minY,
          boxW: safeCheck.width,
          // White mask sirf utna jitna text ko chahiye, poori khali gap nahi
          boxH: Math.max(14.0, Math.min(safeCheck.height, boxH)),
          entries: items,
          sku: items[0].sku || '',
          productName: items[0].productName || '',
          qty: totalQty || 1,
          safeSpace: safeCheck
        };
        box.sku = items.map(e => `${e.productName || e.sku}${e.sku && e.productName && !e.productName.includes(e.sku) ? ` (${e.sku})` : ''}${e.qty > 1 ? ` (${e.qty})` : ''}`).join(', ');
      }
    } else {
      // Product details na milein tab bhi khali editor overlay rakho,
      // taaki seller khud product name/SKU type karke laga sake.
      // Entries khali hain, isliye label par kuch print nahi hoga jab
      // tak woh editor mein naam likh kar Apply na kare.
      const fullPage = labelBottomY < 50.0;
      box.overlayText = {
        type: 'amazon_sku',
        x: fullPage ? 35.0 : minX + 15.0,
        y: fullPage ? labelBottomY + (labelTopY - labelBottomY) * 0.20 : labelBottomY + 48.0,
        boxW: fullPage ? Math.min(520.0, pageWidth - 70.0) : Math.max(260.0, (maxX - minX) - 30.0),
        boxH: 30.0,
        entries: [],
        sku: '',
        productName: '',
        qty: 1
      };
      box.unmatchedNotice = 'Product details not found in uploaded PDF';
    }

    return box;
  }

  static extractAmazonSKUs(textItems, cutY) {
    let items = [];

    // 1. First priority: Check label text items for explicit "<SKU> | Qty: <N>"
    for (const it of textItems) {
      if (!it.str) continue;
      const m = it.str.match(/^([A-Za-z0-9_\-.\s]{2,40}?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
      if (m && !m[1].toLowerCase().includes('order id')) {
        const raw = m[1].trim();
        const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(raw);
        if (!isStatutory && !items.find(x => x.sku.toLowerCase() === raw.toLowerCase())) {
          items.push({ sku: raw, shortSku: raw, productName: raw, qty: parseInt(m[2], 10) || 1 });
        }
      }
    }
    if (items.length > 0) return items;

    // 2. Check Tax Invoice items below cutY
    const invoiceItems = textItems.filter(it => it.transform && it.str && it.str.trim() && it.transform[5] < cutY);

    // Look for explicit "SKU: <value>" or "SKU - <value>"
    invoiceItems.forEach(it => {
      const m = it.str.match(/(?<![A-Za-z0-9-])(?:SKU|MSKU)\s*[:#]\s*([^,\r\n\r\)]+)/i);
      if (m) {
        let skuVal = m[1].trim();
        const itY = it.transform[5];
        let itemQty = 1;

        // Find quantity near this row
        const qtyCandidates = invoiceItems.filter(q => {
          return Math.abs(q.transform[5] - itY) < 12 && /^\d+$/.test(q.str.trim());
        });
        if (qtyCandidates.length > 0) {
          itemQty = parseInt(qtyCandidates[0].str.trim(), 10) || 1;
        }

        if (!items.find(x => x.sku.toLowerCase() === skuVal.toLowerCase())) {
          items.push({ sku: skuVal, shortSku: skuVal, productName: skuVal, qty: itemQty });
        }
      }
    });

    // 3. Check Description / Title in invoice if no "SKU:" found
    // AMAZON RULE (Ship, 2026-12-09): Amazon par invoice mein jo product name dikhta hai
    // wahi label line mein jayega — pehle wala system. (Healthmug par sirf SKU code wala
    // rule alag hai, wo is function se nahi chalta.)
    if (items.length === 0) {
      const descHdr = invoiceItems.find(it => /description|title|item\s+name/i.test(it.str.trim()));
      if (descHdr) {
        const descX = descHdr.transform[4];
        const descRows = invoiceItems.filter(it => {
          const y = it.transform[5];
          const x = it.transform[4];
          return y < descHdr.transform[5] - 10 && Math.abs(x - descX) < 50 && it.str.trim().length > 3 &&
            !/hsn|total|tax|cgst|sgst|igst|amount|rate|discount|invoice|buyer|seller/i.test(it.str);
        });
        descRows.forEach(row => {
          const skuVal = row.str.trim();
          let itemQty = 1;
          const qtyCandidates = invoiceItems.filter(q => Math.abs(q.transform[5] - row.transform[5]) < 12 && /^\d+$/.test(q.str.trim()));
          if (qtyCandidates.length > 0) itemQty = parseInt(qtyCandidates[0].str.trim(), 10) || 1;
          if (!items.find(x => x.sku.toLowerCase() === skuVal.toLowerCase())) {
            items.push({ sku: skuVal, shortSku: skuVal, productName: skuVal, qty: itemQty });
          }
        });
      }
    }

    // 4. Check Order Id or shipping label text if invoice has no SKUs:
    if (items.length === 0) {
      const orderIdItem = textItems.find(it => it.str && /Order\s*Id\s*:\s*(.+)/i.test(it.str));
      if (orderIdItem) {
        const m = orderIdItem.str.match(/Order\s*Id\s*:\s*(.+)/i);
        if (m && m[1].trim() && !/^\d{3}-\d{7}-\d{7}$/.test(m[1].trim())) {
          items.push({ sku: m[1].trim(), shortSku: m[1].trim(), productName: m[1].trim(), qty: 1 });
        }
      }
    }

    return items;
  }

  /**
   * Intelligently detects the shipping courier from the label text
   * (Ekart, Amazon Shipping, Delhivery, Shadowfax, Xpressbees, Blue Dart, Ecom Express, Valmo, etc.)
   */
  static detectCourier(text) {
    if (!text) return 'Standard Courier';
    const t = text.toUpperCase();
    const cleanT = t.replace(/[\s\-_]/g, '');

    // 1. Ekart Logistics (Flipkart / Ekart 3PL)
    if (t.includes('E-KART') || t.includes('EKART') || t.includes('INSTAKART') || t.includes('FMPP') || t.includes('FMPC') || t.includes('FKG')) {
      return 'Ekart Logistics';
    }

    // 2. Shadowfax
    if (t.includes('SHADOWFAX') || t.includes('SFX') || /\bSF\d{10,}/i.test(t)) {
      return 'Shadowfax';
    }

    // 3. Delhivery
    if (t.includes('DELHIVERY') || t.includes('DLVRY') || cleanT.includes('DELHIVERY')) {
      return 'Delhivery';
    }

    // 4. Xpressbees (Handles "Xpress Bees", "Xpressbees", "XB Logistics", "XB Express")
    if (t.includes('XPRESS BEES') || t.includes('XPRESSBEES') || cleanT.includes('XPRESSBEES') || cleanT.includes('XPRESSBEE') || t.includes('XB LOGISTICS') || t.includes('XB EXPRESS')) {
      return 'XpressBees';
    }

    // 5. Valmo
    if (t.includes('VALMO') || cleanT.includes('VALMO')) {
      return 'Valmo';
    }

    // 6. Ecom Express
    if (t.includes('ECOM EXPRESS') || t.includes('ECOMEXPRESS') || cleanT.includes('ECOMEXPRESS')) {
      return 'Ecom Express';
    }

    // 7. DTDC
    if (t.includes('DTDC') || t.includes('DOTZOT') || /\b7D\d{8,}/.test(t)) {
      return 'DTDC';
    }

    // 8. Blue Dart
    if (t.includes('BLUE DART') || t.includes('BLUEDART') || cleanT.includes('BLUEDART')) {
      return 'Blue Dart';
    }

    // 9. Amazon ATS / Shipping
    if (
      t.includes('AMAZON SHIPPING') ||
      t.includes('ATS LOGISTICS') ||
      t.includes('ATSPL') ||
      t.includes('AMAZON TRANSPORT') ||
      t.includes('EASY SHIP') ||
      t.includes('SHIP.AMAZON.IN') ||
      t.includes('SOLD ON: WWW.AMAZON.IN') ||
      t.includes('AMAZON.IN') ||
      t.includes('AMAZON') ||
      t.includes('| QTY:') ||
      (t.includes('SORTZONE') && t.includes('DELIVERY STATION')) ||
      /BLUM|SBCZ|MTVC|QLNE|MHYD|HYBD/.test(t)
    ) {
      return 'Amazon Shipping';
    }

    // 10. Others
    if (t.includes('SMARTR')) return 'Smartr Logistics';
    if (t.includes('INDIA POST') || t.includes('SPEED POST')) return 'India Post';
    if (t.includes('KERRY INDEV')) return 'Kerry Indev';
    if (t.includes('LOADSHARE')) return 'Loadshare';

    return 'Standard Courier';
  }

  /**
   * Intelligently detects the product SKU or name from the label text
   */
  static detectProduct(text) {
    if (!text) return 'Unknown Product';
    const t = text.toUpperCase();
    
    // Look for common SKU markers
    const skuMatch = t.match(/SKU\s*[:\-]?\s*([A-Z0-9\-_]{4,20})/);
    if (skuMatch && skuMatch[1]) return skuMatch[1];
    
    const itemMatch = t.match(/ITEM DESCRIPTION\s*[:\-]?\s*([\w\s\-_]{5,30})/);
    if (itemMatch && itemMatch[1]) return itemMatch[1].trim();
    
    const prodMatch = t.match(/PRODUCT DETAILS\s*[:\-]?\s*([\w\s\-_]{5,30})/);
    if (prodMatch && prodMatch[1]) return prodMatch[1].trim();

    // Fallback: extract the first uppercase alphanumeric string longer than 7 chars that might be a SKU
    const fsnMatch = t.match(/FSN\s*[:\-]?\s*([A-Z0-9]{8,15})/);
    if (fsnMatch && fsnMatch[1]) return fsnMatch[1];
    
    return 'ZZ_Unknown';
  }

  /**
   * High-accuracy, collision-free platform discriminator
   */
  static identifyPDFPlatform(fullText, fileName = '') {
    const textStr = (fullText && typeof fullText === 'string') ? fullText : '';
    const fnStr = (fileName && typeof fileName === 'string') ? fileName.toLowerCase() : '';
    const lower = textStr.toLowerCase();
    const compressed = lower.replace(/[\s\-_]/g, '');

    // Step A: Accurate page-content text checks first (prevents collision across platforms)

    // 1. Healthmug Brand checks (HMTSD, Healthmug, OD26...) - Evaluated first to prevent courier/OD conflict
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
      (lower.includes('ordered from') && (lower.includes('healthmug') || lower.includes('hmtsd')))
    );

    // 2. Flipkart Brand & Logistics checks (OD... / FMP... / Ekart / Instakart) - Strictly excludes Healthmug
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

    // 3. Amazon Brand & Order ID checks (Easy Ship, ATS, Self-Ship, ASSPL, Order ID 4xx-xxxxxxx-xxxxxxx) - Excludes Healthmug
    const hasAmazonBrand = !hasHealthmugBrand && (
      compressed.includes('easyship') ||
      compressed.includes('amazonseller') ||
      compressed.includes('atspl') ||
      compressed.includes('atslogistics') ||
      compressed.includes('amazonshipping') ||
      lower.includes('sold on: www.amazon.in') ||
      lower.includes('sold on amazon') ||
      compressed.includes('amazon.in') ||
      compressed.includes('amazon') ||
      compressed.includes('asspl') ||
      /\b\d{3}-\d{7}-\d{7}\b/.test(lower) ||
      /\b(37\d{10}|TBA\d{10,14})\b/i.test(lower) ||
      (compressed.includes('sortzone') && (compressed.includes('deliverystation') || compressed.includes('sector'))) ||
      (lower.includes('pdd:') || (/\bsur\b/i.test(lower) && lower.includes('pdd'))) ||
      (lower.includes('customer self declaration') && lower.includes('end user consumption'))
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

    // Strict Decision Hierarchy
    if (hasHealthmugBrand) return 'healthmug';
    if (hasFlipkartBrand) return 'flipkart';
    if (hasMeeshoBrand) return 'meesho';
    if (hasAmazonBrand) return 'amazon';
    if (hasEkartTracking) return 'flipkart';

    // Generic Meesho layout fallback (Destination + Return Code + Customer Address ONLY if no other platform matched)
    if (
      !hasFlipkartBrand && !hasHealthmugBrand && !hasAmazonBrand && !hasEkartTracking &&
      ((lower.includes('destination code') || lower.includes('dest code') || lower.includes('dest:')) &&
       (lower.includes('return code') || lower.includes('ret code') || lower.includes('ret:')) &&
       lower.includes('customer address'))
    ) {
      return 'meesho';
    }

    // Step B: Filename Fallbacks (ONLY if page text had no explicit platform keywords)
    if (
      fnStr.includes('meesho') ||
      fnStr.includes('sub_order') ||
      fnStr.includes('suborder') ||
      fnStr.includes('sub-order') ||
      fnStr.includes('valmo') ||
      fnStr.includes('fashnear') ||
      /^m\d*[\._\-]/i.test(fnStr) ||
      fnStr === 'm.pdf' ||
      fnStr === 'm46.pdf'
    ) return 'meesho';

    if (
      fnStr.includes('healthmug') ||
      fnStr.includes('health_mug') ||
      fnStr.includes('health-mug') ||
      fnStr.includes('combined_slip') ||
      fnStr.includes('combinedslip') ||
      fnStr.includes('combined-slip') ||
      fnStr === 'hm.pdf' ||
      /^hm[\._\-0-9]/i.test(fnStr) ||
      /^hmtsd/i.test(fnStr) ||
      /^od26\d{10,18}/i.test(fnStr)
    ) return 'healthmug';

    if (
      fnStr.includes('flipkart') ||
      /^fk[\._\-0-9]/i.test(fnStr) ||
      fnStr === 'fk.pdf' ||
      fnStr === 'fkk.pdf' ||
      fnStr === 'flk.pdf'
    ) return 'flipkart';

    if (
      fnStr.includes('amazon') ||
      /^amz[\._\-0-9]/i.test(fnStr)
    ) return 'amazon';

    return null;
  }

  /**
   * Extract Order ID, AWB, SKU, Quantity, Courier, and Source File isolated per page
   */
  // Same-page invoice ki boundary (Ship, 2026-12-09): page ke text items
  // mein invoice header ('Tax Invoice' / 'TAX INVOICE' / 'Invoice/Bill')
  // dhoondo — uski top edge (page ke bottom se, points mein) return karo.
  // Invoice hamesha label ke NEECHE hota hai, isliye page ke upar wale
  // 35% hisse ke matches ignore karo (label ki chhoti print ho sakti hai).
  // Na mile to null.
  static findInvoiceRegionTopY(textItems, pageHeight) {
    if (!Array.isArray(textItems) || !pageHeight || pageHeight <= 0) return null;
    let best = null;
    for (const it of textItems) {
      if (!it || !it.str || !it.transform) continue;
      const s = it.str.trim().toLowerCase().replace(/\s+/g, ' ');
      const isHeader = s === 'tax invoice' || s.startsWith('tax invoice ') || s.startsWith('tax invoice:') || s.includes('invoice/bill');
      if (!isHeader) continue;
      const y = it.transform[5];
      if (typeof y !== 'number' || y > pageHeight * 0.65) continue;
      const topEdge = y + (it.height || 10);
      if (best === null || topEdge > best) best = topEdge;
    }
    return best;
  }

  static extractPageMetadata(textItems, fullText, platformId, fileName = '', pageNum = 1) {
    const lower = (fullText || '').toLowerCase();

    let orderId = '-';
    let awb = '-';
    let sku = '-';
    let qty = 1;
    // 1. Courier Detection (Unified with detectCourier)
    let courier = this.detectCourier(fullText);
    if ((platformId === 'amazon' || (fullText && fullText.toLowerCase().includes('| qty:'))) && (!courier || courier === 'Standard Courier')) {
      courier = 'Amazon Shipping';
    }

    // 2. Platform-specific metadata extraction
    if (platformId === 'flipkart') {
      const mOrder = fullText.match(/\b(OD\d{16,22})\b/i) || fullText.match(/Order\s*ID\s*[:#]?\s*([A-Za-z0-9_-]+)/i);
      if (mOrder) orderId = mOrder[1];

      const mAwb = fullText.match(/\b(FMPP\d{9,16}|FMPC\d{9,16}|FKG\d{9,16})\b/i) ||
                   fullText.match(/AWB\s*No\.?\s*[:#]?\s*([A-Za-z0-9_-]{8,22})/i);
      if (mAwb) awb = mAwb[1];

      const lines = this._extractLines(textItems);
      const items = [];
      let headerIdx = lines.findIndex(l => {
        const t = l.text.toLowerCase();
        return t.includes('sku id') || (t.includes('sku') && (t.includes('description') || t.includes('qty')));
      });

      if (headerIdx !== -1) {
        for (let i = headerIdx + 1; i < lines.length; i++) {
          const l = lines[i];
          const t = l.text.trim();
          const tl = t.toLowerCase();
          if (tl.includes('tax invoice') || tl.includes('retail invoice') || tl.includes('ordered through') || tl.includes('awb no') || tl.includes('customer address') || l.y < 450) {
            break;
          }
          if (t.includes('|')) {
            const p = t.split('|').map(x => x.trim());
            let s = p[0].replace(/^\d+\s+/, '').trim();
            if (!s && p.length > 1) s = p[1].replace(/^\d+\s+/, '').trim();
            s = s.replace(/[|].*$/, '').trim();
            let q = 1;
            const mq = t.match(/\s+(\d+)\s*$/);
            if (mq) q = parseInt(mq[1], 10) || 1;
            if (s && s.length > 1 && s.toLowerCase() !== 'id' && s.toLowerCase() !== 'description') {
              items.push({ sku: s, qty: q });
            }
          } else {
            const m = t.match(/^\d+\s+(.*?)(?:\s+(\d+))?$/);
            if (m && m[1] && m[1].length > 1 && m[1].toLowerCase() !== 'id') {
              items.push({ sku: m[1].trim(), qty: parseInt(m[2] || '1', 10) || 1 });
            }
          }
        }
      }

      if (items.length === 0) {
        const mFsn = fullText.match(/(?:FSN|SKU)\s*[:#]?\s*([A-Za-z0-9_-]+)/i);
        if (mFsn) sku = mFsn[1];
      } else {
        sku = items.map(it => it.sku).join(', ');
        qty = items.reduce((sum, it) => sum + it.qty, 0);
      }

    } else if (platformId === 'meesho') {
      const mOrder = fullText.match(/\b(\d{16,22}_\d+)\b/) ||
                     fullText.match(/Sub\s*Order\s*(?:ID|No|#)?\s*[:#]?\s*([A-Za-z0-9_]{8,22})/i) ||
                     fullText.match(/Purchase\s*Order\s*No\.?\s*[:#]?\s*([0-9_]{16,22})/i) ||
                     fullText.match(/\b(\d{18,20})\b/) ||
                     fullText.match(/\b(100\d{10,16})\b/);
      if (mOrder) orderId = mOrder[1];

      const mAwb = fullText.match(/\b(SF\d{10,14}[A-Z0-9]*)\b/i) ||
                   fullText.match(/\b(WAYBILL|AWB)\s*[:#]?\s*([0-9A-Za-z]{8,22})\b/i) ||
                   fullText.match(/\b(FMP[A-Za-z0-9]{8,18})\b/i) ||
                   fullText.match(/\b(1\d{11,15})\b/);
      if (mAwb) awb = mAwb[1] || mAwb[2];

      const mProd = fullText.match(/Product\s*Details[\s\S]*?SKU[\s\S]*?Size[\s\S]*?Qty[\s\S]*?Color[\s\S]*?Order\s*No\.?[\s\S]*?([\s\S]*?)(?:TAX\s*INVOICE|Original\s*For|BILL\s*TO|Sold\s*by|\r\n\r\n)/i);
      if (mProd) {
        const row = mProd[1].trim();
        const mRow = row.match(/^([\s\S]+?)\s+(Free\s*Size|[SMLX|0-9]+)\s+(\d+)\s+([A-Za-z0-9]+)\s+(\d+_\d+|\d+)/i);
        if (mRow) {
          sku = mRow[1].trim();
          qty = parseInt(mRow[3], 10) || 1;
          if (orderId === '-') orderId = mRow[5];
        } else {
          sku = row.split(/\s{2,}/)[0] || row.slice(0, 50);
        }
      }

    } else if (platformId === 'amazon') {
      const mOrder = fullText.match(/\b(\d{3}-\d{7}-\d{7})\b/) ||
                     fullText.match(/Order\s*(?:ID|Id|Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_\-\/]+(?:\s+\d+\s*(?:pc|pcs|pieces?|pk|pack))?)/i) ||
                     fullText.match(/Order\s*(?:ID|Id|Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9_-]+)/i);
      if (mOrder) orderId = mOrder[1].trim();
      else if (fileName) {
        const mFn = fileName.match(/\b(\d{10,20})\b/);
        if (mFn) orderId = mFn[1];
      }

      const mAwb = fullText.match(/AWB\s*#?\s*[:#]?\s*([A-Za-z0-9]+)/i) ||
                   fullText.match(/\b(37\d{10}|TBA\d{10,14}|\d{12})\b/);
      if (mAwb) awb = mAwb[1];

      // 1. Explicit SKU: or MSKU:
      const skuMatches = [...fullText.matchAll(/(?:SKU|MSKU)\s*[:#\-]?\s*([A-Za-z0-9_\-\s]+?)(?=(?:\s+\d+\s+[A-Za-z]|\s+Total|\s+Authorized|\||$))/gi)];
      if (skuMatches && skuMatches.length > 0) {
        sku = skuMatches.map(m => m[1].trim()).filter(Boolean).join(', ');
      }

      // 2. Parenthetical ASIN SKU in invoice: | B0XXXXXXXX ( <SKU> )
      if (sku === '-') {
        const mAsinSku = fullText.match(/\|\s*B0[A-Z0-9]{8,10}\s*(?:\(\s*([^()]+?)\s*\))/i) ||
                         fullText.match(/\(\s*([^()]{2,40})\s*\)\s*(?:HSN|\|\s*B0|$|\r\n)/i);
        if (mAsinSku && mAsinSku[1]) {
          sku = mAsinSku[1].trim();
        }
      }
      
      // 3. Label text: <SKU> | Qty: <N>
      if (sku === '-') {
        const mSkuLine = fullText.match(/([A-Za-z0-9_\-.\s]{2,40}?)\s*\|\s*Qty\s*[:=]?\s*(\d+)/i);
        if (mSkuLine && !mSkuLine[1].toLowerCase().includes('order id')) {
          const rawSku = mSkuLine[1].trim();
          const isStatutory = /gstin|seller|invoice|item\s*type|date|declaration|\d{2}[A-Z]{5}\d{4}|end\s*user/i.test(rawSku);
          if (!isStatutory && rawSku.length >= 2) {
            sku = rawSku;
            qty = parseInt(mSkuLine[2], 10) || 1;
          }
        }
      }

      // 4. Try parsed order details from invoice table or label items
      const parsedDetails = this.extractAmazonOrderDetails(textItems, fullText);
      if (parsedDetails && parsedDetails.items && parsedDetails.items.length > 0) {
        const parsedTotalQty = parsedDetails.items.reduce((sum, it) => sum + (parseInt(it.qty, 10) || 1), 0);
        if (parsedTotalQty > 0) qty = Math.max(qty, parsedTotalQty);
        if (sku === '-') {
          sku = parsedDetails.items.map(it => `${it.sku || it.productName}${it.qty > 1 ? ` (${it.qty})` : ''}`).join(', ');
        }
      }

      const mQty = fullText.match(/\bTotal\s*Qty\s*[:=]?\s*(\d+)/i) || fullText.match(/\bQty\s*[:=]?\s*(\d+)/i) || fullText.match(/\bQuantity\s*[:=]?\s*(\d+)/i) || fullText.match(/\b(\d+)\s+Units?\b/i);
      if (mQty && qty === 1) qty = parseInt(mQty[1], 10) || 1;

      const mPieceMeta = fullText.match(/(?:Order\s*(?:Id|ID|No\.?)|SKU|MSKU)\s*[:#]?\s*.*?\b(\d+)\s*(?:pc|pcs|pieces?|pk|pack)\b/i) ||
                         fullText.match(/\b([A-Za-z0-9_\-./]+)\s+(\d+)\s*(?:pc|pcs|pieces?)\b/i);
      if (mPieceMeta) {
        const pQty = parseInt(mPieceMeta[1] || mPieceMeta[2], 10);
        if (pQty >= 2) {
          qty = Math.max(qty, pQty);
          if (sku && sku !== '-') {
            sku = sku.replace(/\s*\b\d+\s*(?:pc|pcs|pieces?|pk|pack)\b/gi, '').trim();
          }
        }
      }

      courier = 'Amazon Shipping';

    } else if (platformId === 'healthmug') {
      const mOrder = fullText.match(/\b(OD\d{6,24})\b/i) ||
                     fullText.match(/\b(HMTSD\d+)\b/i) ||
                     fullText.match(/\b(HM-[A-Za-z0-9_-]+)\b/i) ||
                     fullText.match(/\b(HM\d{6,14})\b/i);
      if (mOrder) orderId = mOrder[1];

      const mAwb = fullText.match(/\b(37\d{10}|TBA\d{10,14})\b/) ||
                   fullText.match(/\b(7D\d{9,13})\b/i) ||
                   fullText.match(/\b(13\d{11,13})\b/) ||
                   fullText.match(/AWB\s*[:#]?\s*([A-Za-z0-9]+)/i);
      if (mAwb) awb = mAwb[1];

      const allSkus = this.extractAllHealthmugSKUs(textItems, 595, 842, courier === 'Amazon Shipping');
      if (allSkus && allSkus.length > 0) {
        sku = allSkus.map(s => s.shortSku || s.sku).join(', ');
        qty = allSkus.reduce((sum, it) => sum + (parseInt(it.qty, 10) || 1), 0);
        if (orderId === '-' && allSkus[0].orderId) orderId = allSkus[0].orderId;
      } else {
        const mSku = fullText.match(/SKU\s*[:=]\s*([^|]+)/i);
        if (mSku) sku = mSku[1].replace(/\s+HSN\s*:.*/i, '').trim();

        const mQty = fullText.match(/Total\s*Qty\s*[:=]?\s*(\d+)/i) || fullText.match(/Qty\s*[:=]?\s*(\d+)/i);
        if (mQty) qty = parseInt(mQty[1], 10) || 1;
      }
    }

    return {
      orderId: orderId || '-',
      awb: awb || '-',
      sku: sku || '-',
      quantity: qty || 1,
      courier: courier || 'Standard Courier',
      sourceFileName: fileName
    };
  }

  static _extractLines(textItems) {
    if (!textItems || !Array.isArray(textItems)) return [];
    const lineMap = new Map();
    for (const item of textItems) {
      if (!item.str || !item.transform) continue;
      const y = Math.round(item.transform[5]);
      const x = Math.round(item.transform[4]);
      let matchedY = null;
      for (const existingY of lineMap.keys()) {
        if (Math.abs(existingY - y) <= 3) {
          matchedY = existingY;
          break;
        }
      }
      const targetY = matchedY !== null ? matchedY : y;
      if (!lineMap.has(targetY)) {
        lineMap.set(targetY, []);
      }
      lineMap.get(targetY).push({ str: item.str, x, y });
    }

    const lines = [];
    for (const [y, items] of lineMap.entries()) {
      items.sort((a, b) => a.x - b.x);
      const text = items.map(it => it.str).join(' ').trim();
      if (text) {
        lines.push({ y, text });
      }
    }
    lines.sort((a, b) => b.y - a.y);
    return lines;
  }

  static clampBox(box) {
    const x = Math.max(0, Math.min(0.85, box.x));
    const y = Math.max(0, Math.min(0.85, box.y));
    const width = Math.max(0.15, Math.min(1.0 - x, box.width));
    const height = Math.max(0.15, Math.min(1.0 - y, box.height));
    return { x, y, width, height };
  }
}
window.LabelDetector = LabelDetector;
window.CropperUI = CropperUI;




/**
 * ShipCrop PDF Engine
 * Handles PDF parsing, rendering via PDF.js, and lossless vector cropping via PDF-Lib.
 * Completely client-side: zero document data leaves the user's browser.
 */

class PDFEngine {
  constructor() {
    this._initWorker();
  }

  _initWorker() {
    if (window.pdfjsLib) {
      try {
        if ((typeof process !== 'undefined' && process.versions && process.versions.node) || (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:')) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = '';
        } else {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', window.location.href).href;
        }
      } catch (e) {
        console.warn('PDF.js worker initialization notice:', e);
      }
    }
  }

  getPDFJS() {
    this._initWorker();
    return window.pdfjsLib;
  }

  getPDFLib() {
    return window.PDFLib;
  }

  /**
   * Loads a PDF Document from File, ArrayBuffer, or Blob
   */
  async loadDocument(fileOrBuffer) {
    let arrayBuffer;
    if (fileOrBuffer instanceof ArrayBuffer) {
      arrayBuffer = fileOrBuffer;
    } else if (fileOrBuffer instanceof Blob || fileOrBuffer instanceof File) {
      arrayBuffer = await fileOrBuffer.arrayBuffer();
    } else {
      throw new Error('Invalid file format. Please upload a standard PDF file.');
    }

    // Verify PDF header magic bytes "%PDF-"
    const header = new Uint8Array(arrayBuffer.slice(0, 5));
    const headerStr = String.fromCharCode(...header);
    if (!headerStr.startsWith('%PDF')) {
      throw new Error('The uploaded file is not a valid PDF document.');
    }

    const pdfjs = this.getPDFJS();
    if (!pdfjs) {
      throw new Error('PDF processing library is loading. Please try again in a moment.');
    }

    try {
      // Clone buffer for PDF.js Web Worker so postMessage transferable objects
      // do not detach the main thread's ArrayBuffer!
      const workerBuffer = arrayBuffer.slice(0);
      const standardFontDataUrl = new URL('vendor/standard_fonts/', window.location.href).href;
      const cMapUrl = new URL('vendor/cmaps/', window.location.href).href;
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(workerBuffer),
        cMapUrl,
        cMapPacked: true,
        standardFontDataUrl,
        // Embedded font hi use ho — system font se subset label text garbled
        // dikhta tha (Sayyan screenshot 2027-01-01)
        useSystemFonts: false,
        nativeImageDecoderSupport: 'none'
      });
      const pdfDoc = await loadingTask.promise;

      return {
        pdfDoc,
        pageCount: pdfDoc.numPages,
        rawBuffer: arrayBuffer // no extra clone (large-batch memory)
      };
    } catch (err) {
      if (err.name === 'PasswordException') {
        throw new Error('This PDF is password protected. Please unlock it before cropping.');
      }
      throw new Error('Unable to read this PDF file: ' + (err.message || 'File may be corrupted.'));
    }
  }

  /**
   * Renders a specific page to an HTML5 canvas and extracts text
   * @param {Object} pdfDoc - PDF.js document proxy
   * @param {number} pageNum - 1-based index
   * @param {number} scale - rendering scale (default 1.8 for razor sharp preview)
   */
  /**
   * Fast vector metadata extraction without allocating or rasterizing a canvas.
   * Extracts text items, viewport, unscaled dimensions, and viewBox in ~1-2ms.
   * @param {Object} pdfDoc - PDF.js document proxy
   * @param {number} pageNum - 1-based index
   * @returns {Promise<Object>}
   */
  async getPageMeta(pdfDoc, pageNum) {
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });

    let textContent = null;
    try {
      textContent = await page.getTextContent();
    } catch {
      textContent = { items: [] };
    }

    return {
      pdfPage: page,
      textContent,
      viewport,
      pageNum,
      originalWidth: viewport.width,
      originalHeight: viewport.height,
      view: page.view || (viewport?.viewBox) || [0, 0, viewport.width, viewport.height]
    };
  }

  /**
   * On-demand canvas rasterizer for preview and cropper interaction.
   * Called only when a page is actually viewed in the UI.
   * @param {Object} pdfDoc - PDF.js document proxy
   * @param {number} pageNum - 1-based index
   * @param {number} scale - rendering scale (default 1.8)
   * @returns {Promise<HTMLCanvasElement>}
   */
  async renderPageCanvas(pdfDoc, pageNum, scale = 1.8) {
    const isHighDpi = (typeof localStorage !== 'undefined' && (localStorage.getItem('shipcrop_opt_high_dpi') === 'true' || localStorage.getItem('shipcrop_high_dpi') === 'true'));
    const effectiveScale = isHighDpi ? Math.max(scale, 2.5) : scale;
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: effectiveScale });

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    await page.render({
      canvasContext: ctx,
      viewport: viewport
    }).promise;

    return canvas;
  }

  /**
   * Backward-compatible page renderer: loads both metadata and canvas.
   */
  async renderPage(pdfDoc, pageNum, scale = 1.8) {
    const meta = await this.getPageMeta(pdfDoc, pageNum);
    const canvas = await this.renderPageCanvas(pdfDoc, pageNum, scale);
    return {
      canvas,
      textContent: meta.textContent,
      viewport: meta.viewport,
      pageNum,
      originalWidth: meta.originalWidth,
      originalHeight: meta.originalHeight,
      view: meta.view
    };
  }

  /**
   * Losslessly crops pages of a PDF using PDF-Lib (preserving 100% vector text and barcode sharpness)
   * Handles non-zero origin MediaBoxes, rotation, and multi-page documents.
   * @param {ArrayBuffer} rawBuffer - original PDF bytes
   * @param {Array} cropConfigs - array of { pageNum: 1-indexed, box: {x, y, width, height}, rotation: 0|90|180|270 }
   * @param {number|null} singlePageNum - optional: if passed, output contains only that single page
   * @returns {Uint8Array} cropped PDF bytes
   */
  /**
   * High-precision lossless vector crop and merge for single or multiple shipping label PDFs
   * Preserves 100% original barcode and text vector sharpness.
   * Merges across multiple files and pages in the exact sorted order provided.
   * @param {Array<Object>} pagesList - array of page data objects
   * @param {Array} pagesList
   * @param {Function|null} onProgress - optional progress callback (current, total, message)
   * @returns {Promise<Uint8Array>} merged and cropped PDF bytes
   */
  async cropAndMergeLossless(pagesList, onProgress = null, options = {}) {
    const { PDFDocument, degrees } = this.getPDFLib();
    const finalDoc = await PDFDocument.create();

    // Pre-embed font once for overlays across all pages
    let cachedFont = null;
    const getCachedFont = async () => {
      if (!cachedFont) {
        const { StandardFonts } = this.getPDFLib();
        cachedFont = await finalDoc.embedFont(StandardFonts.HelveticaBold);
      }
      return cachedFont;
    };

    // Cache loaded source documents to prevent redundant decoding
    const docCache = new Map();
    for (const item of pagesList) {
      if (!docCache.has(item.rawBuffer)) {
        let bytesToLoad;
        if (item.rawBuffer instanceof Uint8Array) {
          try { bytesToLoad = new Uint8Array(item.rawBuffer.slice(0)); } catch (e) { bytesToLoad = item.rawBuffer; }
        } else if (item.rawBuffer instanceof ArrayBuffer) {
          try { bytesToLoad = new Uint8Array(item.rawBuffer.slice(0)); } catch (e) { bytesToLoad = new Uint8Array(item.rawBuffer); }
        } else if (item.rawBuffer?.buffer instanceof ArrayBuffer) {
          try { bytesToLoad = new Uint8Array(item.rawBuffer.buffer.slice(0)); } catch (e) { bytesToLoad = item.rawBuffer; }
        } else {
          bytesToLoad = item.rawBuffer;
        }
        const srcDoc = await PDFDocument.load(bytesToLoad, { ignoreEncryption: true });
        docCache.set(item.rawBuffer, srcDoc);
      }
    }

    // High-performance batch copyPages per unique source document (10x faster)
    const srcDocEntries = new Map();
    pagesList.forEach((item, listIndex) => {
      const srcDoc = docCache.get(item.rawBuffer);
      const pIdx = (item.filePageNum || item.pageNum || 1) - 1;
      if (!srcDocEntries.has(srcDoc)) {
        srcDocEntries.set(srcDoc, []);
      }
      srcDocEntries.get(srcDoc).push({ pIdx, listIndex });
    });

    const copiedPagesByIndex = new Array(pagesList.length);
    for (const [srcDoc, entries] of srcDocEntries.entries()) {
      // Chunked copy (100 pages at a time) so 500-600 order batches
      // do not spike memory / freeze the tab.
      for (let c = 0; c < entries.length; c += 100) {
        const chunk = entries.slice(c, c + 100);
        const copiedList = await finalDoc.copyPages(srcDoc, chunk.map(e => e.pIdx));
        chunk.forEach((entry, i) => {
          copiedPagesByIndex[entry.listIndex] = copiedList[i];
        });
        await new Promise(r => setTimeout(r, 0));
      }
    }

    for (let idx = 0; idx < pagesList.length; idx++) {
      const item = pagesList[idx];

      // Cooperative yielding every 4 pages to keep UI responsive on 100+ pages
      if (idx % 4 === 0) {
        await new Promise(r => setTimeout(r, 0));
      }

      if (typeof onProgress === 'function') {
        try {
          onProgress(idx + 1, pagesList.length, `Cropping label ${idx + 1} of ${pagesList.length}...`);
        } catch (e) {}
      }

      const copiedPage = copiedPagesByIndex[idx];

      const box = item.box || { x: 0.02, y: 0.02, width: 0.96, height: 0.50 };
      const mediaBox = copiedPage.getMediaBox();
      const existingCropBox = copiedPage.getCropBox();

      const hasCustomCropBox = existingCropBox && (
        Math.abs(existingCropBox.width - mediaBox.width) > 5 || 
        Math.abs(existingCropBox.height - mediaBox.height) > 5 ||
        existingCropBox.x !== mediaBox.x ||
        existingCropBox.y !== mediaBox.y
      );

      const effectiveBox = hasCustomCropBox ? existingCropBox : mediaBox;
      const originX = effectiveBox.x || 0;
      const originY = effectiveBox.y || 0;
      const origWidth = effectiveBox.width || copiedPage.getWidth();
      const origHeight = effectiveBox.height || copiedPage.getHeight();

      const cropX = originX + (box.x * origWidth);
      const cropW = box.width * origWidth;
      const cropH = box.height * origHeight;
      const cropY = originY + (origHeight - ((box.y + box.height) * origHeight));

      const safeX = Math.max(originX, Math.min(originX + origWidth - 10, cropX));
      const safeY = Math.max(originY, Math.min(originY + origHeight - 10, cropY));
      const safeW = Math.max(10, Math.min(originX + origWidth - safeX, cropW));
      const safeH = Math.max(10, Math.min(originY + origHeight - safeY, cropH));

      // Losslessly apply both CropBox and MediaBox
      copiedPage.setCropBox(safeX, safeY, safeW, safeH);
      copiedPage.setMediaBox(safeX, safeY, safeW, safeH);

      const mask = box.mask || item.mask;
      if (mask && mask.height > 0) {
        const { rgb } = this.getPDFLib();
        copiedPage.drawRectangle({
          x: mask.x,
          y: mask.y,
          width: mask.width,
          height: mask.height,
          color: rgb(1, 1, 1)
        });
      }

      // Healthmug SKU + Qty auto-fill overlay
      const overlay = box.overlayText || item.overlayText;
      if (overlay) {
        const { StandardFonts, rgb } = this.getPDFLib();
        const font = await getCachedFont();

        if (overlay.type === 'healthmug_ats') {
          // ATS (Amazon Shipping) Label: SKU overlay (about 8.5 pt bold)
          // Snug directly below Item description box with ~0.5 pt gap
          // Stacks multiple SKUs (1 to 4+) in the blank band above BLUM/SBCZ routing box
          const rawEntries = overlay.entries && overlay.entries.length > 0 
            ? overlay.entries 
            : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }];
          // Label par sirf asli SKU code wali entries jayengi — product name kabhi nahi
          const entries = rawEntries.filter(ent => ((ent.shortSku || ent.sku || '') + '').trim().length > 0).slice(0, 7);
          const N = entries.length;
          if (N === 0) return;
          const fontBold = await getCachedFont();

          const scaleY = origHeight / 841.89;
          const scaleX = origWidth / 595.28;

          const tableBottomY = overlay.tableBottomY || (491.0 * scaleY);
          const carrierTopY = overlay.carrierTopY || (442.0 * scaleY);
          const safeTopY = tableBottomY - (2.0 * scaleY);
          const safeBottomY = carrierTopY + (2.0 * scaleY);

          const leftX = overlay.x || (151.0 * scaleX);
          const rightX = leftX + (overlay.boxW || (292.0 * scaleX));
          const availH = safeTopY - safeBottomY;

          if (availH < 7.0) {
            return;
          }

          // ATS SKU overlay: bold, 1 SKU par 8.5 pt; zyada SKU (7 tak) par band ki
          // height ke hisaab se size/spacing — har line saaf padhne layak rahe
          let fontSize = Math.min(8.5, Math.max(7.4, 8.5 * Math.min(1.0, scaleY)));
          let rowSpacing = 0;
          if (N > 1) {
            rowSpacing = Math.min(10.5, (availH - 6.0) / (N - 1));
            fontSize = Math.min(fontSize, Math.max(5.8, rowSpacing * 1.02));
            if (fontSize + (N - 1) * rowSpacing > availH) {
              rowSpacing = (availH - fontSize) / (N - 1);
            }
          }

          const startY = safeTopY - (fontSize * 0.75);

          // Clear white backing strictly in plain white area behind active rows.
          // Backing item box ki black border ko KABHI nahi kategi — uski top hamesha
          // border se kam se kam 1.5 pt neeche rakhi hai (Ship, 2026-12-09: border erase ho rahi thi)
          const activeH = (N === 1) ? (fontSize + 2.5) : ((N - 1) * rowSpacing + fontSize + 2.5);
          const backY = Math.max(safeBottomY, startY - (N - 1) * rowSpacing - 1.5);
          const backTop = Math.min(backY + Math.min(availH, activeH), tableBottomY - (1.5 * scaleY));
          copiedPage.drawRectangle({
            x: leftX - 1.0,
            y: backY,
            width: (rightX - leftX) + 2.0,
            height: Math.max(0, backTop - backY),
            color: rgb(1, 1, 1)
          });

          // Text layout — left wala chhota checkbox box hata diya (Ship, 2026-12-09)
          const textX = leftX;
          const maxAllowedW = rightX - textX;

          const items = entries.map(ent => {
            let skuVal = (ent.shortSku || ent.sku || '').replace(/\s+/g, ' ').trim();
            skuVal = skuVal.replace(/^\d+[\s.)-]+/, '').trim();
            const mSku = skuVal.match(/\(SKU:\s*([^)]+)\)/i) || skuVal.match(/SKU\s*[:=-]\s*([^,\n)]+)/i);
            if (mSku) {
              skuVal = mSku[1].trim();
            }
            skuVal = skuVal.replace(/^SKU\s*[:=-]\s*/i, '').trim();
            if (!skuVal) {
              skuVal = 'NA';
            }
            const qVal = (ent.qty || '1').toString().trim();
            return {
              skuVal,
              qtyVal: qVal,
              fullLineText: `SKU: ${skuVal} | QTY: ${qVal}`
            };
          });

          for (let i = 0; i < N; i++) {
            const it = items[i];
            const rowTextY = startY - (i * rowSpacing);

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

            // Draw Text
            copiedPage.drawText(lineText, {
              x: textX,
              y: rowTextY,
              size: fontSize,
              font: fontBold,
              color: rgb(0, 0, 0)
            });
          }
        } else if (overlay.type === 'healthmug_small') {
          // TASK 2: Small Cropped Label — SKU lines Order ID ke right side
          // wali khali patti mein (label ke ANDAR, koi mask nahi kyunki
          // crop sirf border tak hai). 4 se zyada SKU par baaki lines
          // border ke neeche wali safed extension patti mein.
          const rawEntries = overlay.entries && overlay.entries.length > 0
            ? overlay.entries
            : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }];
          const fontBold = await getCachedFont();
          const items = rawEntries.map(ent => {
            let skuVal = (ent.shortSku || ent.sku || '').replace(/\s+/g, ' ').trim();
            skuVal = skuVal.replace(/^\d+[\s.)-]+/, '').trim();
            const mSku = skuVal.match(/\(SKU:\s*([^)]+)\)/i) || skuVal.match(/SKU\s*[:=-]\s*([^,\r\n)]+)/i);
            if (mSku) skuVal = mSku[1].trim();
            skuVal = skuVal.replace(/^SKU\s*[:=-]\s*/i, '').trim();
            const qVal = (ent.qty || '1').toString().trim();
            return { skuVal, qtyVal: qVal, fullLineText: `SKU: ${skuVal} | QTY: ${qVal}` };
          }).filter(it => it.skuVal);
          const N = items.length;
          if (N > 0) {
            const zoneX = overlay.zoneX || 233.0;
            const topBaseline = overlay.zoneTopBaseline || 633.0;
            const inZone = Math.min(N, 4);
            const fontSize = N === 1 ? 8.5 : (N === 2 ? 8.0 : (N === 3 ? 7.5 : 6.8));
            const rowH = N === 1 ? 11.0 : (N <= 3 ? 10.5 : 8.6);
            const fitLine = (it, maxW, size) => {
              let lineText = it.fullLineText;
              if (fontBold.widthOfTextAtSize(lineText, size) <= maxW) return lineText;
              let low = 1, high = it.skuVal.length, best = lineText;
              while (low <= high) {
                const mid = Math.floor((low + high) / 2);
                const cand = `SKU: ${it.skuVal.slice(0, mid)}... | QTY: ${it.qtyVal}`;
                if (fontBold.widthOfTextAtSize(cand, size) <= maxW) { best = cand; low = mid + 1; }
                else high = mid - 1;
              }
              return best;
            };
            for (let i = 0; i < inZone; i++) {
              const rightEdge = i < 2 ? (overlay.zoneRightTop || 376.0) : (overlay.zoneRightLow || 346.0);
              const lineText = fitLine(items[i], rightEdge - zoneX, fontSize);
              const baseY = (overlay.zoneBaselines && overlay.zoneBaselines[i]) || (topBaseline - i * rowH);
              copiedPage.drawText(lineText, {
                x: zoneX,
                y: baseY,
                size: fontSize,
                font: fontBold,
                color: rgb(0, 0, 0)
              });
            }
            if (N > inZone && overlay.extCount > 0) {
              // Extension band: pehle safed karo (neeche invoice header
              // hota hai), phir baaki lines wahan likho
              const bandTop = overlay.extBandTopY;
              const bandBottom = overlay.extBandBottomY;
              copiedPage.drawRectangle({
                x: overlay.boxMinX,
                y: bandBottom,
                width: (overlay.boxMaxX - overlay.boxMinX),
                height: bandTop - bandBottom,
                color: rgb(1, 1, 1)
              });
              const extSize = 7.0;
              const extRowH = 9.5;
              for (let j = 0; j < N - inZone; j++) {
                const it = items[inZone + j];
                const lineText = fitLine(it, (overlay.boxMaxX - overlay.boxMinX) - 12.0, extSize);
                copiedPage.drawText(lineText, {
                  x: overlay.boxMinX + 6.0,
                  y: bandTop - 9.0 - j * extRowH,
                  size: extSize,
                  font: fontBold,
                  color: rgb(0, 0, 0)
                });
              }
            }
          }
        } else if (overlay.type === 'healthmug_3pl' || overlay.type === 'healthmug_dtdc') {
          // DTDC / Xpressbees / 3PL Label: Professional line-by-line placement & Copy-Paste Accuracy
          // Pristine white area below dotted line completely clears old invoice with zero residual text
          const entries = overlay.entries && overlay.entries.length > 0 
            ? overlay.entries 
            : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }];
          const N = entries.length;
          const fontBold = await getCachedFont();

          // Safe mask top: dynamically stays below all shipping label text and GSTIN
          const maskTopPt = overlay.maskTopY || 562.0;
          const blank = overlay.blankArea || {
            x: overlay.x || 148.0,
            topY: maskTopPt,
            bottomY: 370.0,
            width: overlay.boxW || 298.0,
            height: maskTopPt - 370.0
          };

          const leftX = blank.x + 6.0;
          const rightX = blank.x + blank.width - 6.0;
          const topY = maskTopPt - 4.0;
          const bottomY = blank.bottomY + 4.0;
          const availH = topY - bottomY;

          // Clean white backing: covers old invoice completely below maskTopPt down to bottom
          const clearX = overlay.minX || overlay.blankArea?.x || safeX || 135.0;
          const clearW = overlay.blankArea?.width || (safeW || 325.0);
          const clearBottomY = overlay.safeBottomY || overlay.blankArea?.bottomY || safeY || 368.0;
          const clearTopY = overlay.maskTopY || maskTopPt;
          copiedPage.drawRectangle({
            x: clearX,
            y: clearBottomY,
            width: clearW,
            height: Math.max(0, clearTopY - clearBottomY),
            color: rgb(1, 1, 1)
          });

          // Dynamic compact equal spacing for unlimited multiple products
          const textX = leftX;
          const maxAllowedW = rightX - textX;

          let rowH, fontSize, startY;
          if (N === 1) {
            rowH = 13.0;
            fontSize = 8.5;
            startY = topY - 8.0;
          } else if (N <= 5) {
            rowH = 12.5;
            fontSize = 8.0;
            startY = topY - 7.0;
          } else if (N <= 12) {
            rowH = Math.min(12.0, Math.max(8.5, (availH - 6.0) / N));
            fontSize = Math.min(7.0, Math.max(5.2, rowH * 0.68));
            startY = topY - 6.0;
          } else {
            rowH = Math.max(6.0, (availH - 5.0) / N);
            fontSize = Math.max(4.0, Math.min(6.0, rowH * 0.70));
            startY = topY - 5.0;
          }

          // Format entries: Checkbox followed by SKU: [ACTUAL SKU CODE] | QTY: [QUANTITY]
          let items = entries.map((ent, idx) => {
            let skuVal = (ent.shortSku || ent.sku || '').replace(/\s+/g, ' ').trim();
            skuVal = skuVal.replace(/^\d+[\s.)-]+/, '').trim();
            const mSku = skuVal.match(/\(SKU:\s*([^)]+)\)/i) || skuVal.match(/SKU\s*[:=-]\s*([^,\r\n)]+)/i);
            if (mSku) {
              skuVal = mSku[1].trim();
            }
            skuVal = skuVal.replace(/^SKU\s*[:=-]\s*/i, '').trim();
            const qVal = (ent.qty || '1').toString().trim();
            const fullLine = `SKU: ${skuVal} | QTY: ${qVal}`;
            return {
              skuVal,
              qtyVal: qVal,
              fullLineText: fullLine
            };
          });

          items = items.filter(it => it.skuVal);
          const drawN = items.length;

          // Consistent Quantity Column Alignment across multiple products
          let qtyColX = null;
          if (drawN > 1) {
            const maxSkuW = Math.max(...items.map(it => fontBold.widthOfTextAtSize(`SKU: ${it.skuVal}`, fontSize)));
            const maxQtyW = Math.max(...items.map(it => fontBold.widthOfTextAtSize(` | QTY: ${it.qtyVal}`, fontSize)));
            qtyColX = Math.min(rightX - maxQtyW - 4.0, textX + maxSkuW + 10.0);
          }

          for (let i = 0; i < drawN; i++) {
            const it = items[i];
            const rowTextY = startY - (i * rowH);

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

            if (drawN > 1 && qtyColX) {
              // Draw SKU with consistent quantity column
              copiedPage.drawText(`SKU: ${it.skuVal}`, {
                x: textX,
                y: rowTextY,
                size: fontSize,
                font: fontBold,
                color: rgb(0, 0, 0)
              });
              copiedPage.drawText(` | QTY: ${it.qtyVal}`, {
                x: qtyColX,
                y: rowTextY,
                size: fontSize,
                font: fontBold,
                color: rgb(0, 0, 0)
              });
            } else {
              // Draw full unified line
              copiedPage.drawText(lineText, {
                x: textX,
                y: rowTextY,
                size: fontSize,
                font: fontBold,
                color: rgb(0, 0, 0)
              });
            }
          }
        } else if (overlay.type === 'amazon_sku') {
          // AMAZON RULE (Ship, 2026-12-09): pehle wala system — invoice ka product name
          // hi line mein jayega; alag SKU code ho to naam ke saath (code) mein
          const entries = (overlay.entries && overlay.entries.length > 0 ? overlay.entries : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }]).filter(e => ((e.productName || '') + (e.sku || '')).trim().length > 0);
          const N = entries.length;
          const boxX = overlay.x || 35.0;
          const boxY = overlay.y || 460.0;
          const boxW = overlay.boxW || 340.0;
          const boxH = overlay.boxH || (N === 1 ? 16.0 : (N === 2 ? 26.0 : Math.min(42.0, N * 11.5)));

          // Solid clean white background rectangle to replace any existing cryptic SKU text
          if (N > 0) copiedPage.drawRectangle({
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            color: rgb(1, 1, 1)
          });

          if (N === 1) {
            const ent = entries[0];
            const pName = (ent.productName || '').trim();
            const pSku = (ent.sku || '').trim();
            let display = pName;
            if (pSku && !pName.toLowerCase().includes(pSku.toLowerCase())) {
              display = pName ? `${pName} (${pSku})` : pSku;
            } else if (!pName && pSku) {
              display = pSku;
            }
            if (display && display.trim()) {
              const lineText = `${display} | QTY: ${ent.qty || 1}`;
              const maxTextW = boxW - 12.0;
              // Lamba naam chhota karne ke bajaye 2-3 line mein wrap karo
              let effFSize = 10.5;
              const wrap = (size) => {
                const words = lineText.split(/\s+/); const lines = []; let cur = '';
                for (const w of words) {
                  const cand = cur ? cur + ' ' + w : w;
                  if (cur && font.widthOfTextAtSize(cand, size) > maxTextW) { lines.push(cur); cur = w; }
                  else cur = cand;
                }
                if (cur) lines.push(cur);
                return lines;
              };
              let lines = wrap(effFSize);
              while (lines.length > 3 && effFSize > 7.0) { effFSize -= 0.5; lines = wrap(effFSize); }
              if (lines.length > 3) lines = lines.slice(0, 3);
              const lineH = effFSize + 2.5;
              const startY = boxY + boxH - ((boxH - lines.length * lineH) / 2) - effFSize;
              lines.forEach((ln, li) => {
                copiedPage.drawText(ln, {
                  x: boxX + 6.0,
                  y: startY - li * lineH,
                  size: effFSize,
                  font: font,
                  color: rgb(0, 0, 0)
                });
              });
            }
          } else {
            // Multi-item stacked rows
            const rowH = boxH / N;
            const baseFontSize = Math.min(8.0, Math.max(5.5, rowH - 2.5));

            for (let i = 0; i < N; i++) {
              const ent = entries[i];
              const pName = (ent.productName || '').trim();
              const pSku = (ent.sku || '').trim();
              let display = pName;
              if (pSku && !pName.toLowerCase().includes(pSku.toLowerCase())) {
                display = pName ? `${pName} (${pSku})` : pSku;
              } else if (!pName && pSku) {
                display = pSku;
              }
              const lineText = `${i + 1}. ${display} | QTY: ${ent.qty || 1}`;

              let effFSize = baseFontSize;
              let textW = font.widthOfTextAtSize(lineText, effFSize);
              const maxTextW = boxW - 12.0;
              if (textW > maxTextW) {
                effFSize = Math.max(5.0, effFSize * (maxTextW / textW));
              }

              const rowBottomY = boxY + boxH - ((i + 1) * rowH);
              const textY = rowBottomY + (rowH - effFSize) / 2 + 1.0;

              copiedPage.drawText(lineText, {
                x: boxX + 6.0,
                y: textY,
                size: effFSize,
                font: font,
                color: rgb(0, 0, 0)
              });
            }
          }
        } else if (overlay.type === 'ats_box') {
          const ox = overlay.x;
          const oy = overlay.y;
          const ow = overlay.boxW || 54;
          const oh = overlay.boxH || 22.5;

          copiedPage.drawRectangle({
            x: ox + 0.8,
            y: oy + 0.8,
            width: ow - 1.6,
            height: oh - 1.6,
            color: rgb(1, 1, 1)
          });

          const entries = overlay.entries || [];
          if (entries.length === 1 || (overlay.lines && overlay.lines.length > 0)) {
            const line1 = entries[0] ? entries[0].sku : overlay.lines[0];
            let fSize1 = 8.5;
            let w1 = font.widthOfTextAtSize(line1, fSize1);
            if (w1 > ow - 4) {
              fSize1 = Math.max(5.0, fSize1 * ((ow - 4) / w1));
              w1 = font.widthOfTextAtSize(line1, fSize1);
            }
            const x1 = ox + Math.max(2, (ow - w1) / 2);
            const y1 = oy + oh - fSize1 - 3.0;
            copiedPage.drawText(line1, { x: x1, y: y1, size: fSize1, font: font, color: rgb(0, 0, 0) });

            const line2 = entries[0] ? `Qty: ${entries[0].qty}` : overlay.lines[1];
            const fSize2 = 7.5;
            const w2 = font.widthOfTextAtSize(line2, fSize2);
            const x2 = ox + Math.max(2, (ow - w2) / 2);
            const y2 = oy + 3.5;
            copiedPage.drawText(line2, { x: x2, y: y2, size: fSize2, font: font, color: rgb(0, 0, 0) });
          } else if (entries.length === 2) {
            for (let i = 0; i < 2; i++) {
              const lineText = `${i + 1}. ${entries[i].sku} x${entries[i].qty}`;
              let fSize = 5.2;
              let wText = font.widthOfTextAtSize(lineText, fSize);
              if (wText > ow - 2) {
                fSize = Math.max(3.8, fSize * ((ow - 2) / wText));
                wText = font.widthOfTextAtSize(lineText, fSize);
              }
              const rowY = i === 0 ? (oy + oh - fSize - 3.0) : (oy + 3.0);
              copiedPage.drawText(lineText, {
                x: ox + 1.5,
                y: rowY,
                size: fSize,
                font: font,
                color: rgb(0, 0, 0)
              });
            }
          }
        } else if (overlay.type === 'compact_badge' || overlay.text || overlay.entries) {
          const entries = overlay.entries || (overlay.text ? [{ sku: overlay.sku || overlay.text, qty: overlay.qty || '1' }] : []);
          const boxX = overlay.x;
          const boxY = overlay.y;
          const boxW = overlay.boxW || 120;
          const boxH = overlay.boxH || 16;

          copiedPage.drawRectangle({
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            color: rgb(1, 1, 1),
            borderColor: rgb(0.1, 0.1, 0.1),
            borderWidth: 1.0
          });

          if (entries.length === 1) {
            const prefix = entries[0].sku.toLowerCase().startsWith('sku') ? '' : 'SKU: ';
            const skuText = prefix + entries[0].sku;
            const qtyText = `Qty: ${entries[0].qty}`;
            
            let line1 = skuText;
            let line2 = qtyText;
            let yOffset = 0;
            
            if (skuText.length > 35) {
              const splitIdx = skuText.lastIndexOf(' ', 35);
              if (splitIdx > 0) {
                line1 = skuText.substring(0, splitIdx);
                line2 = skuText.substring(splitIdx + 1);
                yOffset = 4;
              }
            }

            let skuFontSize = 8.5;
            let skuW = font.widthOfTextAtSize(line1, skuFontSize);
            if (skuW > boxW - 4) {
              skuFontSize = Math.max(5.0, skuFontSize * ((boxW - 4) / skuW));
              skuW = font.widthOfTextAtSize(line1, skuFontSize);
            }
            const skuX = boxX + Math.max(2, (boxW - skuW) / 2);
            const skuY = boxY + boxH - skuFontSize - 2.5;
            copiedPage.drawText(line1, { x: skuX, y: skuY, size: skuFontSize, font, color: rgb(0, 0, 0) });

            if (yOffset > 0) {
              let skuFontSize2 = 7.0;
              let skuW2 = font.widthOfTextAtSize(line2, skuFontSize2);
              if (skuW2 > boxW - 4) {
                 skuFontSize2 = Math.max(4.5, skuFontSize2 * ((boxW - 4) / skuW2));
                 skuW2 = font.widthOfTextAtSize(line2, skuFontSize2);
              }
              const skuX2 = boxX + Math.max(2, (boxW - skuW2) / 2);
              copiedPage.drawText(line2, { x: skuX2, y: skuY - 8.5, size: skuFontSize2, font, color: rgb(0, 0, 0) });
              
              const qtyFontSize = 7.0;
              const qtyW = font.widthOfTextAtSize(qtyText, qtyFontSize);
              const qtyX = boxX + Math.max(2, (boxW - qtyW) / 2);
              copiedPage.drawText(qtyText, { x: qtyX, y: boxY + 2.0, size: qtyFontSize, font, color: rgb(0, 0, 0) });
            } else {
              const qtyFontSize = 8.0;
              const qtyW = font.widthOfTextAtSize(qtyText, qtyFontSize);
              const qtyX = boxX + Math.max(2, (boxW - qtyW) / 2);
              copiedPage.drawText(qtyText, { x: qtyX, y: boxY + 3.0, size: qtyFontSize, font, color: rgb(0, 0, 0) });
            }
          } else {
            const rowCount = entries.length;
            const rowHeight = (boxH - 4) / rowCount;
            let baseFontSize = Math.min(8.0, Math.max(5.0, rowHeight - 2.0));

            for (let i = 0; i < rowCount; i++) {
              const prefix = entries[i].sku.toLowerCase().startsWith('sku') ? '' : 'SKU: ';
              const rowText = `${prefix}${entries[i].sku}  Qty: ${entries[i].qty}`;
              let effFontSize = baseFontSize;
              let textW = font.widthOfTextAtSize(rowText, effFontSize);
              if (textW > boxW - 6) {
                effFontSize = Math.max(5.0, effFontSize * ((boxW - 6) / textW));
              }
              const rowY = boxY + boxH - 3 - ((i + 1) * rowHeight) + 2.5;
              copiedPage.drawText(rowText, {
                x: boxX + 4,
                y: rowY,
                size: effFontSize,
                font,
                color: rgb(0, 0, 0)
              });
            }
          }
        }
      }

      // Output size handling:
      // Auto-Fit / Meesho / Healthmug: Output the natural complete label with zero top/bottom white margins
      const isMeesho = item.platform?.id === 'meesho' || (item.courier && (item.courier.toLowerCase().includes('shadowfax') || item.courier.toLowerCase().includes('delhivery')) && item.box?.targetSize === '210 × 120 mm');
      const isHealthmugAuto = item.platform?.id === 'healthmug' && (!item.platform.customWidth || !item.platform.customHeight || item.platform.outputSize === 'auto');
      const isAutoFit = (isMeesho || isHealthmugAuto || box.forceAutoFit === true || !item.platform || item.platform.outputSize === 'auto' || (!item.platform.customWidth && !item.platform.customHeight));

      if (isAutoFit) {
        // Direct lossless vector page with exact CropBox and MediaBox
        // Zero top/bottom white space, full natural label size
        copiedPage.setCropBox(safeX, safeY, safeW, safeH);
        copiedPage.setMediaBox(safeX, safeY, safeW, safeH);
        if (item.rotation) {
          copiedPage.setRotation(degrees(item.rotation % 360));
        }
        finalDoc.addPage(copiedPage);
      } else {
        const plat = item.platform || {};
        let multiplier = 72 / 25.4; // exact mm to points (2.834645669...)
        if (plat.unit === 'inch' || plat.unit === 'in') multiplier = 72;
        if (plat.unit === 'pt' || plat.unit === 'px') multiplier = 1;

        const targetWidth = (plat.customWidth || 100) * multiplier;
        const targetHeight = (plat.customHeight || 150) * multiplier;

        const embedded = await finalDoc.embedPage(copiedPage, {
          left: safeX,
          bottom: safeY,
          right: safeX + safeW,
          top: safeY + safeH
        });

        const newPage = finalDoc.addPage([targetWidth, targetHeight]);
        const targetRatio = targetWidth / targetHeight;
        const srcRatio = safeW / safeH;

        if (plat.id === 'flipkart') {
          // Flipkart: 75 × 125 mm exact thermal label fit with clearly visible, crisp border finishing
          // 1.2 mm uniform margin ensures the entire outer black border line is 100% visible and not cut off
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

    const outBytes = await finalDoc.save();

    // Strict Programmatic Output Verification
    if (!outBytes || outBytes.byteLength < 500) {
      throw new Error("Output verification failed: Generated PDF is empty or corrupt.");
    }
    const header = String.fromCharCode(...outBytes.slice(0, 5));
    if (!header.startsWith('%PDF')) {
      throw new Error("Output verification failed: Generated file does not contain a valid PDF header.");
    }
    const verifyDoc = await PDFDocument.load(outBytes, { ignoreEncryption: true });
    if (verifyDoc.getPageCount() !== pagesList.length) {
      throw new Error(`Output verification failed: Expected ${pagesList.length} pages, but generated ${verifyDoc.getPageCount()} pages.`);
    }

    return outBytes;
  }

  /**
   * Alag Invoice PDF builder (Ship, 2026-12-09 — revised design): invoice
   * label PDF mein NAHI judta; uski apni PDF banti hai.
   * entries: [{ rawBuffer, pageIndex (0-based), regionTopFromBottom (pt) | null }]
   * - regionTopFromBottom null  → poora original page as-is
   * - regionTopFromBottom > 0   → page ka neeche wala hissa (bottom se itne
   *   points tak) — Healthmug A4 par dotted line ke neeche wala GST invoice
   * @returns {Promise<Uint8Array|null>} bytes, ya null agar koi page na bane
   */
  async buildInvoicePdfBytes(entries) {
    if (!entries || entries.length === 0) return null;
    const { PDFDocument } = this.getPDFLib();
    const outDoc = await PDFDocument.create();
    const docCache = new Map();
    let added = 0;

    for (const e of entries) {
      if (!e || !e.rawBuffer) continue;
      let srcDoc = docCache.get(e.rawBuffer);
      if (!srcDoc) {
        let bytesToLoad;
        if (e.rawBuffer instanceof Uint8Array) {
          try { bytesToLoad = new Uint8Array(e.rawBuffer.slice(0)); } catch (err) { bytesToLoad = e.rawBuffer; }
        } else if (e.rawBuffer instanceof ArrayBuffer) {
          try { bytesToLoad = new Uint8Array(e.rawBuffer.slice(0)); } catch (err) { bytesToLoad = new Uint8Array(e.rawBuffer); }
        } else if (e.rawBuffer?.buffer instanceof ArrayBuffer) {
          try { bytesToLoad = new Uint8Array(e.rawBuffer.buffer.slice(e.rawBuffer.byteOffset || 0, (e.rawBuffer.byteOffset || 0) + (e.rawBuffer.byteLength || 0))); } catch (err) { bytesToLoad = e.rawBuffer; }
        } else {
          bytesToLoad = e.rawBuffer;
        }
        srcDoc = await PDFDocument.load(bytesToLoad, { ignoreEncryption: true });
        docCache.set(e.rawBuffer, srcDoc);
      }
      const idx = e.pageIndex;
      if (!Number.isInteger(idx) || idx < 0 || idx >= srcDoc.getPageCount()) continue;
      const [copied] = await outDoc.copyPages(srcDoc, [idx]);
      if (e.regionTopFromBottom && e.regionTopFromBottom > 0) {
        try {
          const size = copied.getSize();
          // +10pt safety margin upar ki taraf — "GST/" header ki pehli line
          // dotted line ke bilkul paas hoti hai, bina margin ke kat sakti hai
          const h = Math.min(e.regionTopFromBottom + 10, size.height);
          // Sanity: region page ke 10% se 95% ke beech ho tabhi crop karo,
          // warna poora page hi de do (galat kata hua invoice bekaar hai)
          if (h > size.height * 0.10 && h < size.height * 0.95) {
            copied.setMediaBox(0, 0, size.width, h);
            copied.setCropBox(0, 0, size.width, h);
          }
        } catch (regErr) {}
      }
      outDoc.addPage(copied);
      added++;
    }

    if (added === 0) return null;
    const outBytes = await outDoc.save();
    if (!outBytes || outBytes.byteLength < 500) return null;
    const header = String.fromCharCode(...outBytes.slice(0, 5));
    if (!header.startsWith('%PDF')) return null;
    return outBytes;
  }

  /**
   * Adapter for cropPDFLossless backwards-compatibility
   */
  async cropPDFLossless(rawBuffer, cropConfigs, singlePageNum = null) {
    const configs = Array.isArray(cropConfigs) ? cropConfigs : [cropConfigs];
    const pages = configs
      .filter(c => singlePageNum === null || c.pageNum === singlePageNum)
      .map(c => ({
        rawBuffer,
        filePageNum: c.pageNum || 1,
        box: c.box,
        rotation: c.rotation || 0,
        platform: c.platform || null,
        mask: c.mask || null,
        overlayText: c.overlayText || null
      }));
    return await this.cropAndMergeLossless(pages);
  }

  async cropPDF(pagesList) {
    if (Array.isArray(pagesList) && pagesList.length > 0 && pagesList[0].rawBuffer) {
      return await this.cropAndMergeLossless(pagesList);
    }
    return await this.cropPDFLossless(...arguments);
  }

  static getCroppedCanvas(sourceCanvas, box, rotation = 0, platform = null) {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;

    const sx = Math.floor(box.x * sw);
    const sy = Math.floor(box.y * sh);
    const sWidth = Math.floor(box.width * sw);
    const sHeight = Math.floor(box.height * sh);

    const outCanvas = document.createElement('canvas');
    if (rotation === 90 || rotation === 270) {
      outCanvas.width = sHeight;
      outCanvas.height = sWidth;
    } else {
      outCanvas.width = sWidth;
      outCanvas.height = sHeight;
    }

    const ctx = outCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    if (rotation === 90) {
      ctx.translate(sHeight, 0);
      ctx.rotate(Math.PI / 2);
    } else if (rotation === 180) {
      ctx.translate(sWidth, sHeight);
      ctx.rotate(Math.PI);
    } else if (rotation === 270) {
      ctx.translate(0, sWidth);
      ctx.rotate(-Math.PI / 2);
    }

    ctx.drawImage(sourceCanvas, sx, sy, sWidth, sHeight, 0, 0, sWidth, sHeight);

    // If box has a mask (e.g. Meesho bottom Tax Invoice mask), fill white over the masked area
    if (box && box.mask) {
      const ratio = box.mask.heightRatio || (box.mask.height && box.height ? box.mask.height / (box.height * (sourceCanvas.height / 1.8)) : 0);
      const effectiveRatio = ratio > 0 ? ratio : (box.mask.height ? box.mask.height / 357.165 : 0);
      if (effectiveRatio > 0) {
        const maskPxH = Math.ceil(effectiveRatio * sHeight);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, sHeight - maskPxH, sWidth, maskPxH + 2);
      }
    }

    // If box has overlayText (e.g. Healthmug SKU + Qty auto-fill), render cleanly into blank space
    if (box && box.overlayText) {
      const pw = box.pageWidth || 595.28;
      const ph = box.pageHeight || 841.89;
      const scaleFactor = sw / pw;

      const overlay = box.overlayText;
      const ox = overlay.x;
      const oy = overlay.y;
      const ow = overlay.boxW || 120;
      const oh = overlay.boxH || 16;

      const normX = ox / pw;
      const normY = (ph - (oy + oh)) / ph;
      const cx = Math.round((normX - box.x) * sw);
      const cy = Math.round((normY - box.y) * sh);
      const cw = Math.round(ow * scaleFactor);
      const ch = Math.round(oh * scaleFactor);

      if (overlay.type === 'healthmug_ats') {
        ctx.save();
        const rawEntries = overlay.entries && overlay.entries.length > 0 
          ? overlay.entries 
          : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }];
        // Label par sirf asli SKU code wali entries jayengi — product name kabhi nahi
        const entries = rawEntries.filter(ent => ((ent.shortSku || ent.sku || '') + '').trim().length > 0).slice(0, 7);
        const N = entries.length;
        if (N === 0) { ctx.restore(); return; }

        const scaleY = ph / 841.89;
        const scaleX = pw / 595.28;

        const tableBottomPt = overlay.tableBottomY || (491.0 * scaleY);
        const carrierTopPt = overlay.carrierTopY || (442.0 * scaleY);
        const safeTopPt = tableBottomPt - (2.0 * scaleY);
        const safeBottomPt = carrierTopPt + (2.0 * scaleY);

        const safeTopCanvasY = Math.round(((ph - safeTopPt) / ph - box.y) * sh);
        const safeBottomCanvasY = Math.round(((ph - safeBottomPt) / ph - box.y) * sh);

        const leftCanvasX = Math.round((((overlay.x || (151.0 * scaleX)) / pw) - box.x) * sw);
        const rightCanvasX = Math.round(((((overlay.x || (151.0 * scaleX)) + (overlay.boxW || (292.0 * scaleX))) / pw) - box.x) * sw);

        const availCanvasH = safeBottomCanvasY - safeTopCanvasY;
        const availPtH = safeTopPt - safeBottomPt;

        if (availPtH < 7.0) {
          ctx.restore();
          return;
        }

        // ATS SKU overlay: bold, 1 SKU par 8.5 pt; zyada SKU (7 tak) par band ke hisaab se size
        let fSizePt = Math.min(8.5, Math.max(7.4, 8.5 * Math.min(1.0, scaleY)));
        let rowSpacingPt = 0;
        if (N > 1) {
          rowSpacingPt = Math.min(10.5, (availPtH - 6.0) / (N - 1));
          fSizePt = Math.min(fSizePt, Math.max(5.8, rowSpacingPt * 1.02));
          if (fSizePt + (N - 1) * rowSpacingPt > availPtH) {
            rowSpacingPt = (availPtH - fSizePt) / (N - 1);
          }
        }

        const fSizePx = Math.max(8, Math.round(fSizePt * scaleFactor));
        const textCanvasX = leftCanvasX;
        const maxAllowedW = rightCanvasX - textCanvasX;

        // Clean white backing strictly behind active rows
        const rowSpacingPx = (N > 1) ? Math.round(rowSpacingPt * scaleFactor) : 0;
        const activeCanvasH = (N === 1) ? (fSizePx + 4) : ((N - 1) * rowSpacingPx + fSizePx + 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(leftCanvasX, safeTopCanvasY, rightCanvasX - leftCanvasX, Math.min(availCanvasH, activeCanvasH));

        ctx.font = `bold ${fSizePx}px Arial, sans-serif`;
        ctx.fillStyle = '#000000';
        ctx.textBaseline = 'top';

        const items = entries.map(ent => {
          let skuVal = (ent.shortSku || ent.sku || '').replace(/\s+/g, ' ').trim();
          skuVal = skuVal.replace(/^\d+[\s.)-]+/, '').trim();
          const mSku = skuVal.match(/\(SKU:\s*([^)]+)\)/i) || skuVal.match(/SKU\s*[:=-]\s*([^,\n)]+)/i);
          if (mSku) {
            skuVal = mSku[1].trim();
          }
          skuVal = skuVal.replace(/^SKU\s*[:=-]\s*/i, '').trim();
          if (!skuVal) {
            skuVal = 'NA';
          }
          const qVal = (ent.qty || '1').toString().trim();
          return {
            skuVal,
            qtyVal: qVal,
            fullLineText: `SKU: ${skuVal} | QTY: ${qVal}`
          };
        });

        for (let i = 0; i < N; i++) {
          const it = items[i];
          const lineY = safeTopCanvasY + Math.round(i * rowSpacingPx);

          let lineText = it.fullLineText;
          if (ctx.measureText(lineText).width > maxAllowedW) {
            let low = 1, high = it.skuVal.length, best = it.skuVal;
            while (low <= high) {
              const mid = Math.floor((low + high) / 2);
              const cand = `SKU: ${it.skuVal.slice(0, mid)}... | QTY: ${it.qtyVal}`;
              if (ctx.measureText(cand).width <= maxAllowedW) {
                best = cand;
                low = mid + 1;
              } else {
                high = mid - 1;
              }
            }
            lineText = best;
          }

          // Draw Text — left wala chhota checkbox box hata diya (Ship, 2026-12-09)
          ctx.fillStyle = '#000000';
          ctx.textAlign = 'left';
          ctx.fillText(lineText, textCanvasX, lineY);
        }
        ctx.restore();
      } else if (overlay.type === 'healthmug_3pl' || overlay.type === 'healthmug_dtdc') {
        ctx.save();
        const entries = overlay.entries && overlay.entries.length > 0 
          ? overlay.entries 
          : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }];
        const N = entries.length;

        // Safe mask top: dynamically stays below all shipping label text and GSTIN
        const maskTopPt = overlay.maskTopY || 562.0;
        const blank = overlay.blankArea || {
          x: overlay.x || 148.0,
          topY: maskTopPt,
          bottomY: 370.0,
          width: overlay.boxW || 298.0,
          height: maskTopPt - 370.0
        };

        const clearPtX = 135.0;
        const clearPtW = 325.0;
        const bgX = Math.round((clearPtX / pw - box.x) * sw);
        const bgY = Math.round(((ph - maskTopPt) / ph - box.y) * sh);
        const bgW = Math.round((clearPtW / pw) * sw);
        const bgH = Math.round(((maskTopPt - 368.0) / ph) * sh);

        // White out canvas preview area completely below dotted line (zero sliced invoice text)
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(bgX, bgY, bgW, bgH);

        const leftX = bgX + Math.round(6.0 * scaleFactor);
        const rightX = bgX + bgW - Math.round(6.0 * scaleFactor);
        const availH = bgH - Math.round(12.0 * scaleFactor);
        const topY = bgY + Math.round(8.0 * scaleFactor);

        let rowH, fSizePt;
        if (N === 1) {
          rowH = Math.round(15.0 * scaleFactor);
          fSizePt = 8.5;
        } else if (N <= 5) {
          rowH = Math.round(14.5 * scaleFactor);
          fSizePt = 8.0;
        } else if (N <= 12) {
          rowH = Math.max(Math.round(9.5 * scaleFactor), Math.floor((availH - 8) / N));
          fSizePt = Math.min(7.8, Math.max(5.8, (rowH / scaleFactor) * 0.68));
        } else {
          rowH = Math.max(Math.round(6.5 * scaleFactor), Math.floor((availH - 6) / N));
          fSizePt = Math.max(4.0, Math.min(6.5, (rowH / scaleFactor) * 0.70));
        }

        const fSizePx = Math.max(6, Math.round(fSizePt * scaleFactor));
        const textCanvasX = leftX;
        const maxAllowedW = rightX - textCanvasX;

        ctx.font = `bold ${fSizePx}px Arial, sans-serif`;
        ctx.fillStyle = '#000000';
        ctx.textBaseline = 'top';

        // Format entries: Checkbox followed by SKU: [ACTUAL SKU CODE] | QTY: [QUANTITY]
        let items = entries.map((ent, idx) => {
          let skuVal = (ent.shortSku || ent.sku || '').replace(/\s+/g, ' ').trim();
          skuVal = skuVal.replace(/^\d+[\s.)-]+/, '').trim();
          const mSku = skuVal.match(/\(SKU:\s*([^)]+)\)/i) || skuVal.match(/SKU\s*[:=-]\s*([^,\r\n)]+)/i);
          if (mSku) {
            skuVal = mSku[1].trim();
          }
          skuVal = skuVal.replace(/^SKU\s*[:=-]\s*/i, '').trim();
          const qVal = (ent.qty || '1').toString().trim();
          const fullLine = `SKU: ${skuVal} | QTY: ${qVal}`;
          return {
            skuVal,
            qtyVal: qVal,
            fullLineText: fullLine
          };
        });

        items = items.filter(it => it.skuVal);
        const drawN = items.length;

        // Consistent Quantity Column Alignment across multiple products
        let canvasQtyColX = null;
        if (drawN > 1) {
          const maxSkuW = Math.max(...items.map(it => ctx.measureText(`SKU: ${it.skuVal}`).width));
          const maxQtyW = Math.max(...items.map(it => ctx.measureText(` | QTY: ${it.qtyVal}`).width));
          canvasQtyColX = Math.min(rightX - maxQtyW - 4.0, textCanvasX + maxSkuW + 10.0);
        }

        for (let i = 0; i < drawN; i++) {
          const it = items[i];
          const lineY = (N === 1) ? (topY + Math.round(2.0 * scaleFactor)) : (topY + (i * rowH));

          let lineText = it.fullLineText;
          if (ctx.measureText(lineText).width > maxAllowedW) {
            let low = 1, high = it.skuVal.length, best = it.skuVal;
            while (low <= high) {
              const mid = Math.floor((low + high) / 2);
              const cand = `SKU: ${it.skuVal.slice(0, mid)}... | QTY: ${it.qtyVal}`;
              if (ctx.measureText(cand).width <= maxAllowedW) {
                best = cand;
                low = mid + 1;
              } else {
                high = mid - 1;
              }
            }
            lineText = best;
          }

          ctx.fillStyle = '#000000';
          ctx.textAlign = 'left';
          if (drawN > 1 && canvasQtyColX) {
            ctx.fillText(`SKU: ${it.skuVal}`, textCanvasX, lineY);
            ctx.fillText(` | QTY: ${it.qtyVal}`, canvasQtyColX, lineY);
          } else {
            ctx.fillText(lineText, textCanvasX, lineY);
          }
        }
        ctx.restore();
      } else if (overlay.type === 'healthmug_small') {
        // TASK 2: Small label preview — SKU lines Order ID ke paas wali
        // khali patti mein (PDF renderer jaisi hi geometry)
        ctx.save();
        const rawEntries = overlay.entries && overlay.entries.length > 0
          ? overlay.entries
          : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }];
        const entries = rawEntries.filter(ent => ((ent.shortSku || ent.sku || '') + '').trim().length > 0).slice(0, 7);
        const N = entries.length;
        if (N > 0) {
          const items = entries.map(ent => {
            let skuVal = (ent.shortSku || ent.sku || '').replace(/\s+/g, ' ').trim();
            skuVal = skuVal.replace(/^\d+[\s.)-]+/, '').trim();
            const mSku = skuVal.match(/\(SKU:\s*([^)]+)\)/i) || skuVal.match(/SKU\s*[:=-]\s*([^,\n)]+)/i);
            if (mSku) skuVal = mSku[1].trim();
            skuVal = skuVal.replace(/^SKU\s*[:=-]\s*/i, '').trim();
            const qVal = (ent.qty || '1').toString().trim();
            return { skuVal, qtyVal: qVal, fullLineText: `SKU: ${skuVal} | QTY: ${qVal}` };
          }).filter(it => it.skuVal);
          const drawN = items.length;
          if (drawN > 0) {
            const fontSizePt = drawN === 1 ? 8.5 : (drawN === 2 ? 8.0 : (drawN === 3 ? 7.5 : 6.8));
            const rowHPt = drawN === 1 ? 11.0 : (drawN <= 3 ? 10.5 : 8.6);
            const fPx = Math.max(7, Math.round(fontSizePt * scaleFactor));
            ctx.font = `bold ${fPx}px Arial, sans-serif`;
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const zoneXPx = Math.round((((overlay.zoneX || 233.0) / pw) - box.x) * sw);
            const inZone = Math.min(drawN, 4);
            const fitPx = (it, maxWpx) => {
              let lineText = it.fullLineText;
              if (ctx.measureText(lineText).width <= maxWpx) return lineText;
              let low = 1, high = it.skuVal.length, best = lineText;
              while (low <= high) {
                const mid = Math.floor((low + high) / 2);
                const cand = `SKU: ${it.skuVal.slice(0, mid)}... | QTY: ${it.qtyVal}`;
                if (ctx.measureText(cand).width <= maxWpx) { best = cand; low = mid + 1; }
                else high = mid - 1;
              }
              return best;
            };
            for (let i = 0; i < inZone; i++) {
              const rightPt = i < 2 ? (overlay.zoneRightTop || 376.0) : (overlay.zoneRightLow || 346.0);
              const rightPx = Math.round(((rightPt / pw) - box.x) * sw);
              const baselinePt = (overlay.zoneBaselines && overlay.zoneBaselines[i]) || ((overlay.zoneTopBaseline || 633.0) - i * rowHPt);
              const lineY = Math.round((((ph - baselinePt) / ph) - box.y) * sh) - Math.round(fPx * 0.85);
              ctx.fillText(fitPx(items[i], rightPx - zoneXPx), zoneXPx, lineY);
            }
            if (drawN > inZone && overlay.extCount > 0) {
              // Extension band: safed patti + baaki lines
              const bandX = Math.round((((overlay.boxMinX || 132.5) / pw) - box.x) * sw);
              const bandW = Math.round(((overlay.boxMaxX - overlay.boxMinX) / pw) * sw);
              const bandTopY = Math.round((((ph - (overlay.extBandTopY || 612.0)) / ph) - box.y) * sh);
              const bandBotY = Math.round((((ph - (overlay.extBandBottomY || 612.0)) / ph) - box.y) * sh);
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(bandX, bandTopY, bandW, bandBotY - bandTopY);
              ctx.fillStyle = '#000000';
              const extFPx = Math.max(7, Math.round(7.0 * scaleFactor));
              ctx.font = `bold ${extFPx}px Arial, sans-serif`;
              for (let j = 0; j < drawN - inZone; j++) {
                const it = items[inZone + j];
                const lineY = bandTopY + Math.round((3 + j * 9.5) * scaleFactor);
                ctx.fillText(fitPx(it, bandW - Math.round(12 * scaleFactor)), bandX + Math.round(6 * scaleFactor), lineY);
              }
            }
          }
        }
        ctx.restore();
      } else if (overlay.type === 'amazon_sku') {
        ctx.save();
        // AMAZON RULE (Ship, 2026-12-09): pehle wala system — invoice ka product name
        // hi line mein jayega; alag SKU code ho to naam ke saath (code) mein
        const entries = (overlay.entries && overlay.entries.length > 0 ? overlay.entries : [{ sku: overlay.sku, productName: overlay.productName, qty: overlay.qty }]).filter(e => ((e.productName || '') + (e.sku || '')).trim().length > 0);
        const N = entries.length;
        const boxX = overlay.x || 35.0;
        const boxY = overlay.y || 460.0;
        const boxW = overlay.boxW || 340.0;
        const boxH = overlay.boxH || (N === 1 ? 16.0 : (N === 2 ? 26.0 : Math.min(42.0, N * 11.5)));

        const bgX = Math.round((boxX / pw - box.x) * sw);
        const bgY = Math.round(((ph - (boxY + boxH)) / ph - box.y) * sh);
        const bgW = Math.round((boxW / pw) * sw);
        const bgH = Math.round((boxH / ph) * sh);

        // Seamless white background patch (khali editor overlay par nahi)
        if (N > 0) { ctx.fillStyle = '#ffffff'; ctx.fillRect(bgX, bgY, bgW, bgH); }

        if (N === 1) {
          const ent = entries[0];
          const pName = (ent.productName || '').trim();
          const pSku = (ent.sku || '').trim();
          let display = pName;
          if (pSku && !pName.toLowerCase().includes(pSku.toLowerCase())) {
            display = pName ? `${pName} (${pSku})` : pSku;
          } else if (!pName && pSku) {
            display = pSku;
          }
          if (display && display.trim()) {
            const lineText = `${display} | QTY: ${ent.qty || 1}`;
            const maxTextW = bgW - Math.round(12.0 * scaleFactor);
            let fSize = Math.max(10, Math.round(11.0 * scaleFactor));
            const wrap = (size) => {
              ctx.font = `bold ${size}px Arial, sans-serif`;
              const words = lineText.split(/\s+/); const lines = []; let cur = '';
              for (const w of words) {
                const cand = cur ? cur + ' ' + w : w;
                if (cur && ctx.measureText(cand).width > maxTextW) { lines.push(cur); cur = w; }
                else cur = cand;
              }
              if (cur) lines.push(cur);
              return lines;
            };
            let lines = wrap(fSize);
            while (lines.length > 3 && fSize > 8) { fSize -= 1; lines = wrap(fSize); }
            if (lines.length > 3) lines = lines.slice(0, 3);
            ctx.font = `bold ${fSize}px Arial, sans-serif`;
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const lineH = fSize + Math.round(2.5 * scaleFactor);
            const startY = bgY + (bgH / 2) - ((lines.length - 1) * lineH) / 2;
            lines.forEach((ln, li) => {
              ctx.fillText(ln, bgX + Math.round(6.0 * scaleFactor), startY + li * lineH);
            });
          }
        } else {
          // Multi-item stacked rows
          const rowH = bgH / N;
          let baseFSize = Math.max(7, Math.round(Math.min(8.0, (boxH / N) - 2.5) * scaleFactor));

          for (let i = 0; i < N; i++) {
            const ent = entries[i];
            const pName = (ent.productName || '').trim();
            const pSku = (ent.sku || '').trim();
            let display = pName;
            if (pSku && !pName.toLowerCase().includes(pSku.toLowerCase())) {
              display = pName ? `${pName} (${pSku})` : pSku;
            } else if (!pName && pSku) {
              display = pSku;
            }
            const lineText = `${i + 1}. ${display} | QTY: ${ent.qty || 1}`;
            let fSize = baseFSize;
            ctx.font = `bold ${fSize}px Arial, sans-serif`;
            let textW = ctx.measureText(lineText).width;
            const maxTextW = bgW - Math.round(12.0 * scaleFactor);
            if (textW > maxTextW) {
              fSize = Math.max(5, Math.floor(fSize * (maxTextW / textW)));
              ctx.font = `bold ${fSize}px Arial, sans-serif`;
            }
            const lineY = bgY + Math.round((i + 0.5) * rowH);
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(lineText, bgX + Math.round(6.0 * scaleFactor), lineY);
          }
        }
        ctx.restore();
      } else if (overlay.type === 'ats_box') {
        // Dedicated 2-line ATS blank box preview
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(cx + 1, cy + 1, cw - 2, ch - 2);

        const entries = overlay.entries || [];
        if (entries.length === 1 || (overlay.lines && overlay.lines.length > 0)) {
          const line1 = entries[0] ? entries[0].sku : overlay.lines[0];
          let fSize1 = Math.max(8, Math.round(6.0 * scaleFactor));
          ctx.font = `bold ${fSize1}px Arial, sans-serif`;
          let textW1 = ctx.measureText(line1).width;
          if (textW1 > cw - 4) {
            fSize1 = Math.max(6, Math.floor(fSize1 * ((cw - 4) / textW1)));
            ctx.font = `bold ${fSize1}px Arial, sans-serif`;
          }
          ctx.fillStyle = '#000000';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(line1, cx + (cw / 2), cy + Math.round(2.5 * scaleFactor));

          const line2 = entries[0] ? `Qty: ${entries[0].qty}` : overlay.lines[1];
          const fSize2 = Math.max(8, Math.round(6.0 * scaleFactor));
          ctx.font = `bold ${fSize2}px Arial, sans-serif`;
          ctx.textBaseline = 'bottom';
          ctx.fillText(line2, cx + (cw / 2), cy + ch - Math.round(2 * scaleFactor));
        } else if (entries.length === 2) {
          for (let i = 0; i < 2; i++) {
            const lineText = `${i + 1}. ${entries[i].sku} x${entries[i].qty}`;
            let fSize = Math.max(7, Math.round(5.2 * scaleFactor));
            ctx.font = `bold ${fSize}px Arial, sans-serif`;
            let textW = ctx.measureText(lineText).width;
            if (textW > cw - 4) {
              fSize = Math.max(5, Math.floor(fSize * ((cw - 4) / textW)));
              ctx.font = `bold ${fSize}px Arial, sans-serif`;
            }
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'left';
            ctx.textBaseline = i === 0 ? 'top' : 'bottom';
            const yPos = i === 0 ? (cy + Math.round(2 * scaleFactor)) : (cy + ch - Math.round(2 * scaleFactor));
            ctx.fillText(lineText, cx + 3, yPos);
          }
        }
        ctx.restore();
      } else if (overlay.type === 'compact_badge' || overlay.text || overlay.entries) {
        const entries = overlay.entries || (overlay.text ? [{ sku: overlay.sku || overlay.text, qty: overlay.qty || '1' }] : []);

        ctx.save();
        

        if (entries.length === 1) {
          const singleText = `SKU: ${entries[0].sku} | Qty: ${entries[0].qty}`;
          let fontSizePx = Math.max(9, Math.round(7.5 * scaleFactor));
          ctx.font = `bold ${fontSizePx}px Arial, sans-serif`;
          let textMetrics = ctx.measureText(singleText);
          if (textMetrics.width > cw - 4) {
            fontSizePx = Math.max(7, Math.floor(fontSizePx * ((cw - 4) / textMetrics.width)));
            ctx.font = `bold ${fontSizePx}px Arial, sans-serif`;
          }
          ctx.fillStyle = '#000000';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(singleText, cx + (cw / 2), cy + (ch / 2));
        } else if (entries.length > 1) {
          const rowCount = entries.length;
          const rowHeightPx = ch / rowCount;
          let fontSizePx = Math.max(7, Math.min(Math.round(11 * scaleFactor), Math.round(rowHeightPx * 0.72)));

          for (let i = 0; i < rowCount; i++) {
            const prefix = entries[i].sku.toLowerCase().startsWith('sku') ? '' : 'SKU: ';
            const rowText = `${prefix}${entries[i].sku}  Qty: ${entries[i].qty}`;
            ctx.font = `bold ${fontSizePx}px Arial, sans-serif`;
            let textMetrics = ctx.measureText(rowText);
            let rowFSize = fontSizePx;
            if (textMetrics.width > cw - 6) {
              rowFSize = Math.max(6, Math.floor(fontSizePx * ((cw - 6) / textMetrics.width)));
              ctx.font = `bold ${rowFSize}px Arial, sans-serif`;
            }
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const rowMidY = cy + (i * rowHeightPx) + (rowHeightPx / 2);
            ctx.fillText(rowText, cx + 4, rowMidY);
          }
        }
        ctx.restore();
      }
    }

    ctx.restore();

    // If platform has explicit target dimensions (e.g. Healthmug: 115 x 163 mm, Flipkart: 75 x 125 mm),
    // ensure preview canvas dimensions, aspect ratio, and scaling match the downloaded PDF layout exactly
    if (platform && platform.id === 'flipkart') {
      const targetCanvas = document.createElement('canvas');
      const targetRatio = 75 / 125;
      const tHeight = outCanvas.height;
      const tWidth = Math.round(tHeight * targetRatio);
      targetCanvas.width = tWidth;
      targetCanvas.height = tHeight;
      const tCtx = targetCanvas.getContext('2d');
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = 'high';
      tCtx.fillStyle = '#ffffff';
      tCtx.fillRect(0, 0, tWidth, tHeight);
      
      const marginPx = Math.round(tWidth * (1.2 / 75)); // 1.2 mm margin in canvas pixels
      const dW = tWidth - (2 * marginPx);
      const dH = tHeight - (2 * marginPx);
      tCtx.drawImage(outCanvas, marginPx, marginPx, dW, dH);
      return targetCanvas;
    }

    // TASK 2 fix (Ship, 2026-12-09 raat): Small Cropped Label wale box par
    // (pehchan: box.forceAutoFit === true — generator usi flag se natural size rakhta hai)
    // preview ko 115 × 163 portrait mein kheenchna GALAT tha — download proper aata tha lekin
    // screen par label lamba-khincha dikhta tha. Small format mein preview bilkul waisa hi
    // dikhega jaisa download hota hai — asli box ke size mein, koi stretch nahi.
    if (platform && platform.id === 'healthmug' && platform.customWidth && platform.customHeight && !(box && box.forceAutoFit === true)) {
      const targetCanvas = document.createElement('canvas');
      const targetRatio = platform.customWidth / platform.customHeight; // 115 / 163 = 0.7055
      targetCanvas.height = outCanvas.height;
      targetCanvas.width = Math.round(outCanvas.height * targetRatio);
      const tCtx = targetCanvas.getContext('2d');
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = 'high';
      tCtx.fillStyle = '#ffffff';
      tCtx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);
      tCtx.drawImage(outCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
      return targetCanvas;
    }

    return outCanvas;
  }
}

const pdfEngine = new PDFEngine();
window.pdfEngine = pdfEngine;



/**
 * ShipCrop Main Application Controller
 * Handles user interactions, file dropzone, batch PDF processing,
 * previewing, lossless vector cropping, printing, and downloads.
 */


class ShipCropApp {
  static isMultiPlatformAllowedUser() {
    // Multi-Platform Organizer is LIVE for all users
    return true;
  }

  constructor() {
    this.currentFile = null;
    this.rawBuffer = null;
    this.pdfDoc = null;
    this.pageCount = 0;
    this.currentPageIndex = 0; // 0-based
    this.pagesData = []; // Array of { pageNum, canvas, textContent, box, rotation, platform, reason, originalWidth, originalHeight }
    this.allRawPagesData = [];
    this.loadedPdfFiles = []; // Preserves all parsed pages for dynamic in-session courier filtering
    this.lockedPlatformId = document.body?.dataset?.lockedPlatform || null;
    this.selectedPlatformId = this.lockedPlatformId || 'flipkart'; // Dedicated pages stay on their platform
    this.selectedCourier = localStorage.getItem('shipcrop_selected_courier') || 'all'; // Default: All Couriers

    this.cropperUI = null;
    this.isAdjustMode = false;
    this.processingAborted = false;
    this.processingStartTime = null;
    this.processingTimerInterval = null;
    this.bgRenderActive = false;
    this.pastedHealthmugSKUs = [];
    this.pastedHealthmugSKUsByOrderId = new Map();

    window.shipCropApp = window.appInstance = this;

    this.cacheDOM();
    this.bindEvents();
    this.populatePlatforms();
    this.restoreState();
  }

  restoreOptionsState() {
    if (this.optSortCourier) {
      const saved = localStorage.getItem("shipcrop_opt_sort_courier");
      if (saved !== null) {
        this.optSortCourier.checked = (saved === "true");
      } else {
        this.optSortCourier.checked = true;
        localStorage.setItem("shipcrop_opt_sort_courier", "true");
      }
      this.optSortCourier.addEventListener("change", () => {
        localStorage.setItem("shipcrop_opt_sort_courier", this.optSortCourier.checked ? "true" : "false");
        this.reSortPages();
      });
    }
    if (this.optSortProduct) {
      const saved = localStorage.getItem("shipcrop_opt_sort_product");
      if (saved !== null) {
        this.optSortProduct.checked = (saved === "true");
      } else {
        this.optSortProduct.checked = false;
        localStorage.setItem("shipcrop_opt_sort_product", "false");
      }
      this.optSortProduct.addEventListener("change", () => {
        localStorage.setItem("shipcrop_opt_sort_product", this.optSortProduct.checked ? "true" : "false");
        this.reSortPages();
      });
    }
    if (this.optMergeFiles) {
      const saved = localStorage.getItem("shipcrop_opt_merge_files");
      if (saved !== null) {
        this.optMergeFiles.checked = (saved === "true");
      } else {
        this.optMergeFiles.checked = true;
        localStorage.setItem("shipcrop_opt_merge_files", "true");
      }
      this.optMergeFiles.addEventListener("change", () => {
        localStorage.setItem("shipcrop_opt_merge_files", this.optMergeFiles.checked ? "true" : "false");
      });
    }
    if (this.optDirectDownload) {
      const saved = localStorage.getItem("shipcrop_opt_direct_download");
      if (saved !== null) {
        this.optDirectDownload.checked = (saved === "true");
      } else {
        this.optDirectDownload.checked = false;
        localStorage.setItem("shipcrop_opt_direct_download", "false");
      }
      this.optDirectDownload.addEventListener("change", () => {
        localStorage.setItem("shipcrop_opt_direct_download", this.optDirectDownload.checked ? "true" : "false");
      });
    }
  }

  async restoreState() {
        // 1. Restore platform (supports URL query params & SEO landing page paths)
    const urlParams = new URLSearchParams(window.location.search);
    const pathLower = window.location.pathname.toLowerCase();
    const urlPlat = urlParams.get('platform') ||
      (pathLower.includes('flipkart') ? 'flipkart' :
      (pathLower.includes('meesho') ? 'meesho' :
      (pathLower.includes('amazon') ? 'amazon' :
      (pathLower.includes('healthmug') ? 'healthmug' : null))));
    let savedPlatform = this.lockedPlatformId || urlPlat || localStorage.getItem("shipcrop_active_platform");
    if ((savedPlatform === 'auto' || savedPlatform === 'multi') && !ShipCropApp.isMultiPlatformAllowedUser()) {
      savedPlatform = 'flipkart';
    }
    if (savedPlatform) {
      this.selectPlatform(savedPlatform, false);
    } else {
      this.selectPlatform(this.selectedPlatformId || 'flipkart', false);
    }

    // 2. Restore Options Checkboxes
    this.restoreOptionsState();

    // 3. Restore Courier Filter UI
    this.updateCourierFilterUI();

    // 4. Restore Workspace if user was in preview section before refresh
    const activeSection = localStorage.getItem("shipcrop_active_section");
    if (activeSection === 'preview' && window.loadFilesFromIDB) {
      try {
        const savedFiles = await window.loadFilesFromIDB();
        if (savedFiles && savedFiles.length > 0) {
          console.log(`Restoring ${savedFiles.length} file(s) across refresh...`);
          await this.handleMultipleFileUpload(savedFiles, true);
        }
      } catch (e) {
        console.warn('Workspace restore error:', e);
      }
    }
  }

  cacheDOM() {
    // Sections
    this.uploadSection = document.getElementById('uploadSection');
    this.progressSection = document.getElementById('progressSection');
    this.previewSection = document.getElementById('previewSection');

    // Dedicated E-Commerce Platform Cards
    this.platformCards = document.querySelectorAll('.ecommerce-card');

    // Platform Selection Tabs (Step 1)
    this.platformTabs = document.querySelectorAll('.btn-plat-tab');

    // Courier Filter Selection Elements (Step 2)
    this.courierChips = document.querySelectorAll('.btn-courier-chip');
    this.badgeFilteredCourier = document.getElementById('badgeFilteredCourier');
    this.panelSelectCourier = document.getElementById('panelSelectCourier');

    // Active Platform Header Banner
    this.activePlatformBanner = document.getElementById('activePlatformBanner');
    this.activePlatformTitle = document.getElementById('activePlatformTitle');
    this.activePlatformSubtitle = document.getElementById('activePlatformSubtitle');
    this.activePlatformIcon = document.getElementById('activePlatformIcon');

    // Automation & Cropping Options (Courier Sort, Merge Files, Direct Download)
    this.optSortCourier = document.getElementById('optSortCourier');
    this.optSortProduct = document.getElementById('optSortProduct');
    this.optMergeFiles = document.getElementById('optMergeFiles');
    this.optDirectDownload = document.getElementById('optDirectDownload');

    // Auto-download Success Banner
    this.autoDownloadSuccessBanner = document.getElementById('autoDownloadSuccessBanner');
    this.autoDownloadText = document.getElementById('autoDownloadText');

    // Upload elements
    this.dropZone = document.getElementById('uploadSection');
    this.fileInput = document.getElementById('fileInput');
    this.btnSelectPdf = document.getElementById('btnSelectPdf');
    this.samplePills = document.querySelectorAll('.sample-btn');
    this.platformSelect = document.getElementById('platformSelect');
    this.errorMessage = document.getElementById('errorMessage');

    // Healthmug Copy-Paste SKU Modal & Controls
    this.modalPasteSku = document.getElementById('modalPasteSku');
    this.btnPasteSku = document.getElementById('btnPasteSku');
    this.btnQuickPasteSku = document.getElementById('btnQuickPasteSku');
    this.btnClosePasteSku = document.getElementById('btnClosePasteSku');
    this.btnCancelPasteSku = document.getElementById('btnCancelPasteSku');
    this.btnApplyPasteSku = document.getElementById('btnApplyPasteSku');
    this.btnClearPastedSku = document.getElementById('btnClearPastedSku');
    this.txtPasteSku = document.getElementById('txtPasteSku');
    this.pasteSkuSummary = document.getElementById('pasteSkuSummary');
    this.pasteCount = document.getElementById('pasteCount');
    this.pasteTableBody = document.getElementById('pasteTableBody');
    this.badgePasteCount = document.getElementById('badgePasteCount');
    this.badgePasteCountUpload = document.getElementById('badgePasteCountUpload');

    // Universal Live Progress & Metrics Dashboard
    this.selectedFileName = document.getElementById('selectedFileName');
    this.selectedFileSize = document.getElementById('selectedFileSize');
    this.progressStatusText = document.getElementById('progressStatusText');
    this.progressDetailText = document.getElementById('progressDetailText');
    this.progressBar = document.getElementById('progressBar');
    this.progressPercentBadge = document.getElementById('progressPercentBadge');
    this.progressFilesCount = document.getElementById('progressFilesCount');
    this.progressPagesCount = document.getElementById('progressPagesCount');
    this.progressTimer = document.getElementById('progressTimer');
    this.btnCancelProcessing = document.getElementById('btnCancelProcessing');
    this.stepUpload = document.getElementById('stepUpload');
    this.stepExtract = document.getElementById('stepExtract');
    this.stepDetect = document.getElementById('stepDetect');
    this.stepMatch = document.getElementById('stepMatch');
    this.stepCrop = document.getElementById('stepCrop');
    this.stepReady = document.getElementById('stepReady');

    // Uncertain platform banner
    this.uncertainPlatformBar = document.getElementById('uncertainPlatformBar');
    this.platformOrganizerWorkspace = document.getElementById('platformOrganizerWorkspace');
    this.platformOrganizer = null;
    this.platformOrganizerSummary = null;
    this.platformChoices = document.querySelectorAll('.btn-platform-choice');

    // Preview elements
    this.cropperMount = document.getElementById('cropperMount');
    this.croppedPreviewContainer = document.getElementById('croppedPreviewContainer');
    this.croppedPreviewImg = document.getElementById('croppedPreviewImg');
    this.badgePlatform = document.getElementById('badgePlatform');
    this.badgeCourierSummary = document.getElementById('badgeCourierSummary');
    this.previewPageCount = document.getElementById('previewPageCount');
    this.previewOriginalSize = document.getElementById('previewOriginalSize');
    this.previewCroppedSize = document.getElementById('previewCroppedSize');

    this.pageIndicator = document.getElementById('pageIndicator');
    this.prevPageBtn = document.getElementById('prevPageBtn');
    this.nextPageBtn = document.getElementById('nextPageBtn');
    this.batchNav = document.getElementById('batchNav');
    this.batchThumbnails = document.getElementById('batchThumbnails');

    // Mode tabs
    this.tabCropped = document.getElementById('tabCropped');
    this.tabAdjust = document.getElementById('tabAdjust');
    this.adjustControls = document.getElementById('adjustControls');

    // Presets in adjust bar
    this.btnPresetFlipkart = document.getElementById('btnPresetFlipkart');
    this.btnPresetAmazon = document.getElementById('btnPresetAmazon');
    this.btnPresetMeesho = document.getElementById('btnPresetMeesho');
    this.btnPresetHealthmug = document.getElementById('btnPresetHealthmug');
    this.btnPresetRotate = document.getElementById('btnPresetRotate');
    this.btnApplyToAll = document.getElementById('btnApplyToAll');

    // Action buttons
    this.btnDownload = document.getElementById('btnDownload');
    this.btnDownloadInvoice = document.getElementById('btnDownloadInvoice');
    this.btnDownloadInvoiceRetention = document.getElementById('btnDownloadInvoiceRetention');
    this.btnPrint = document.getElementById('btnPrint');
    this.btnCropAgain = document.getElementById('btnCropAgain');
    this.btnNewPdf = document.getElementById('btnNewPdf');
    this.btnClearSection = document.getElementById('btnClearSection');
  }

  populatePlatforms() {
    platformManager.loadLiveConfig();
    const plats = platformManager.getAll();
    const activePlatforms = plats.filter(p => !p.isAuto && p.enabled !== false && p.status !== 'disabled' && (!this.lockedPlatformId || p.id === this.lockedPlatformId));

    // Display e-commerce platforms in alphabetical order: Amazon, Flipkart, Healthmug, Meesho, followed by others
    const priorityList = ['amazon', 'flipkart', 'healthmug', 'meesho'];
    activePlatforms.sort((a, b) => {
      const idxA = priorityList.indexOf(a.id);
      const idxB = priorityList.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return (a.name || a.id).localeCompare(b.name || b.id);
    });

    // 1. Populate Dropdown if present
    if (this.platformSelect) {
      this.platformSelect.innerHTML = `
        ${this.lockedPlatformId ? '' : '<option value="auto">Auto Detect (Recommended)</option>'}
        ${activePlatforms.map(p => `
          <option value="${p.id}" ${p.id === this.selectedPlatformId ? 'selected' : ''}>${p.name}</option>
        `).join("")}
      `;
    }

    // 2. Dynamically Populate E-Commerce Marketplace Cards Grid
    const cardsContainer = document.getElementById('platformCardsGroup');
    if (cardsContainer) {
      if (activePlatforms.length === 0) {
        cardsContainer.innerHTML = `
          <div style="grid-column: 1 / -1; text-align: center; padding: 40px; background: #f8fafc; border: 1.5px dashed #cbd5e1; border-radius: 16px;">
            <p style="font-weight: 600; color: #475569; margin: 0 0 6px 0;">No active platforms configured in Admin Panel.</p>
            <p style="font-size: 13px; color: #94a3b8; margin: 0;">Enable platforms in the Admin Panel to display them here.</p>
          </div>
        `;
      } else {
        cardsContainer.innerHTML = activePlatforms.map(p => {
                    let badgeClass = '';
          let badgeStyle = '';
          let badgeContent = '';
          if (p.id === 'flipkart') {
            badgeClass = 'ecom-fk';
            badgeContent = '<img src="assets/flipkart-logo.svg" alt="Flipkart" class="ecom-logo-img">';
          } else if (p.id === 'meesho') {
            badgeClass = 'ecom-ms';
            badgeContent = '<img src="assets/meesho-logo.png" alt="Meesho" class="ecom-logo-img">';
          } else if (p.id === 'amazon') {
            badgeClass = 'ecom-az';
            badgeContent = '<img src="assets/amazon-logo.svg" alt="Amazon" class="ecom-logo-img">';
          } else if (p.id === 'healthmug') {
            badgeClass = 'ecom-hm';
            badgeContent = '<img src="assets/healthmug-logo.png" alt="Healthmug" class="ecom-logo-img">';
          } else {
            badgeStyle = 'background: linear-gradient(135deg, #4F46E5 0%, #3730A3 100%); color: #ffffff;';
            badgeContent = (p.name ? p.name.substring(0, 2).toUpperCase() : 'PL');
          }

          let sizeTag = '';
          if (p.outputSize === 'auto' || (!p.customWidth && !p.customHeight)) {
            sizeTag = 'Auto-Fit';
          } else if (p.customWidth && p.customHeight) {
            sizeTag = `${p.customWidth} × ${p.customHeight} ${p.unit || 'mm'}`;
          } else if (p.outputSize) {
            sizeTag = p.outputSize.includes('x') ? p.outputSize.replace('x', ' × ') + (p.unit ? ` ${p.unit}` : ' mm') : p.outputSize;
          } else {
            sizeTag = '4×6 Thermal';
          }
          // Homepage cards always show the standard full thermal size tag.
          // Display only: each platform's actual output size is unchanged.
          const _path = window.location.pathname.toLowerCase();
          if ((_path.endsWith('/') || _path.endsWith('/index.html')) &&
              ['amazon', 'flipkart', 'meesho', 'healthmug'].includes(p.id)) {
            sizeTag = '100 × 150 mm full';
          }

          let ruleTag = 'Smart Auto-Crop';
          if (p.cropMode === 'meesho-style') ruleTag = 'Tax Invoice Cut';
          else if (p.cropMode === 'flipkart-style') ruleTag = 'Tax Invoice Cut';
          else if (p.cropMode === 'amazon-style') ruleTag = 'Invoice Cut';
          else if (p.cropMode === 'auto-invoice') ruleTag = 'GST Invoice Cut';
          else if (p.cropMode === 'manual-crop') ruleTag = 'Custom Margins';
          else if (p.cropMode === 'keep-full') ruleTag = 'Full Page';

          let desc = p.description;
          if (!desc) {
            if (p.cropMode === 'meesho-style') desc = 'Preserves Customer Slip + Barcode + SKU Details. Automatically removes Tax Invoice below.';
            else if (p.cropMode === 'flipkart-style') desc = 'Isolates Ekart & 3PL thermal label. Automatically removes the retail invoice below.';
            else if (p.cropMode === 'amazon-style') desc = 'Amazon Easy Ship, ATS & Self-Ship shipping labels (4 × 6 inch standard thermal). Removes Invoice Label below.';
            else if (p.cropMode === 'auto-invoice') desc = 'Courier-aware crop (Amazon Shipping / DTDC). Removes GST invoice table below.';
            else desc = `Auto-cuts unnecessary invoice/whitespace and formats labels to ${sizeTag}.`;
          }

          const isActive = (p.id === this.selectedPlatformId);

          return `
            <div class="ecommerce-card ${isActive ? 'active' : ''} card-revealed" data-platform="${p.id}" id="card_${p.id}" role="button" tabindex="0" aria-label="Select ${p.name} and open label cropper">
              <div class="ecom-card-top">
                <div class="ecom-logo-badge ${badgeClass}" style="${badgeStyle}">${badgeContent}</div>
                <div class="ecom-top-badge-wrap">
                  <span class="ecom-status-tag">${sizeTag}</span>
                </div>
              </div>
              <div class="ecom-card-body">
                <h3 class="ecom-name">${p.name}</h3>
                <div class="ecom-rule-wrap">
                  <span class="ecom-rule-tag">${ruleTag}</span>
                </div>
                <p class="ecom-desc">${desc}</p>
              </div>
              <div class="ecom-card-footer">
                <span class="btn-ecom-action">
                  <span>${isActive ? 'Active Platform' : 'Select Platform'}</span>
                  <span class="ecom-action-arrow">${isActive ? '✓' : '→'}</span>
                </span>
              </div>
            </div>
          `;
        }).join('');

        // 2b. Append Multi-Platform Organizer Card (Phase 1: Meesho, Amazon, Flipkart, Healthmug)
        const isMultiAllowed = !this.lockedPlatformId && ShipCropApp.isMultiPlatformAllowedUser();
        const isAutoActive = (this.selectedPlatformId === 'auto' || this.selectedPlatformId === 'multi');
        if (isMultiAllowed) {
          cardsContainer.classList.add('has-multiplatform');
          cardsContainer.classList.remove('has-4-cards');
          const autoCardHtml = `
            <div class="ecommerce-card ${isAutoActive ? 'active' : ''} ecom-card-multiplatform card-revealed" data-platform="auto" id="card_auto" role="button" tabindex="0" aria-label="Select Multi-Platform Organizer">
              <div class="ecom-card-top">
                <div class="ecom-logo-badge ecom-multi" style="background: linear-gradient(135deg, #1E40AF 0%, #3B82F6 100%); color: #ffffff;">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="12" y1="18" x2="12" y2="12"></line>
                    <line x1="9" y1="15" x2="15" y2="15"></line>
                  </svg>
                </div>
                <div class="ecom-top-badge-wrap">
                  <span class="ecom-status-tag tag-multi-badge">Auto-Detect</span>
                </div>
              </div>
              <div class="ecom-card-body">
                <h3 class="ecom-name">Multi-Platform</h3>
                <div class="ecom-rule-wrap">
                  <span class="ecom-rule-tag" style="background: #EFF6FF; color: #1D4ED8; font-weight: 700;">All Platforms</span>
                </div>
                <p class="ecom-desc">Auto-sorts and crops mixed marketplace batches.</p>
              </div>
              <div class="ecom-card-footer">
                <span class="btn-ecom-action">
                  <span>${isAutoActive ? 'Active Mode' : 'Select Mode'}</span>
                  <span class="ecom-action-arrow">${isAutoActive ? '✓' : '→'}</span>
                </span>
              </div>
            </div>
          `;
          cardsContainer.innerHTML = cardsContainer.innerHTML + autoCardHtml;
        } else {
          cardsContainer.classList.remove('has-multiplatform');
          cardsContainer.classList.add('has-4-cards');
          const staticCard = document.getElementById('cardAuto');
          if (staticCard) staticCard.style.setProperty('display', 'none', 'important');
        }

        this.platformCards = cardsContainer.querySelectorAll('.ecommerce-card');
        this.platformCards.forEach(card => {
          const activate = () => {
            const platId = card.dataset.platform;
            this.selectPlatform(platId);
            const toolWorkspace = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
            if (toolWorkspace) {
              toolWorkspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          };
          card.addEventListener('click', (e) => {
            e.preventDefault();
            activate();
          });
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              activate();
            }
          });
        });
      }
    }

    // 3. Dynamically Populate Platform Quick Tabs if element exists
    const tabsContainer = document.getElementById('platformTabButtons');
    if (tabsContainer) {
      const isMultiAllowed = !this.lockedPlatformId && ShipCropApp.isMultiPlatformAllowedUser();
      const isAutoActive = (this.selectedPlatformId === 'auto' || this.selectedPlatformId === 'multi');
      const tabsHtml = activePlatforms.map(p => {
        let icon = '';

        let sizeTag = '';
        if (p.outputSize === 'auto' || (!p.customWidth && !p.customHeight)) {
          sizeTag = 'Auto-Fit';
        } else if (p.customWidth && p.customHeight) {
          sizeTag = `${p.customWidth}×${p.customHeight} ${p.unit || 'mm'}`;
        } else {
          sizeTag = p.outputSize || '4×6"';
        }
        const isActive = (p.id === this.selectedPlatformId);
        return `
          <button type="button" class="btn-plat-tab ${isActive ? 'active' : ''}" data-platform="${p.id}" id="tabPlat_${p.id}">
            <span class="plat-tag">${icon} ${p.name}</span>
            <span class="plat-desc">${sizeTag}</span>
          </button>
        `;
      }).join('');

      let autoTabHtml = '';
      if (isMultiAllowed) {
        autoTabHtml = `
          <button type="button" class="btn-plat-tab ${isAutoActive ? 'active' : ''}" data-platform="auto" id="tabPlat_auto">
            <span class="plat-tag">Multi-Platform</span>
            <span class="plat-desc">Auto-Detect &amp; Separate</span>
          </button>
        `;
      } else {
        const staticTab = document.getElementById('tabPlatAuto');
        if (staticTab) staticTab.style.setProperty('display', 'none', 'important');
      }
      tabsContainer.innerHTML = tabsHtml + autoTabHtml;

      this.platformTabs = tabsContainer.querySelectorAll('.btn-plat-tab');
      this.platformTabs.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const platId = btn.dataset.platform;
          this.selectPlatform(platId);
        });
      });
    }

    // Ensure selected platform is valid among active platforms
    const isMultiAllowed = !this.lockedPlatformId && ShipCropApp.isMultiPlatformAllowedUser();
    if (!this.selectedPlatformId || (this.selectedPlatformId !== 'auto' && this.selectedPlatformId !== 'multi' && activePlatforms.length > 0 && !activePlatforms.some(p => p.id === this.selectedPlatformId))) {
      this.selectedPlatformId = activePlatforms[0]?.id || 'flipkart';
    }
    if (!isMultiAllowed && (this.selectedPlatformId === 'auto' || this.selectedPlatformId === 'multi')) {
      this.selectedPlatformId = activePlatforms[0]?.id || 'flipkart';
    }
  }

  bindEvents() {
    this.initPasteSkuModal();
    const btnStripMulti = document.getElementById('btnStripSelectMulti');
    if (btnStripMulti) {
      if (!ShipCropApp.isMultiPlatformAllowedUser()) {
        btnStripMulti.style.display = 'none';
      }
      btnStripMulti.addEventListener('click', (e) => {
        e.preventDefault();
        if (!ShipCropApp.isMultiPlatformAllowedUser()) return;
        this.selectPlatform('auto');
        const toolWorkspace = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
        if (toolWorkspace) {
          toolWorkspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('shipcrop-auth-changed', () => {
        if (!ShipCropApp.isMultiPlatformAllowedUser() && (this.selectedPlatformId === 'auto' || this.selectedPlatformId === 'multi')) {
          this.selectedPlatformId = 'flipkart';
        }
        this.populatePlatforms();
        this.updateActivePlatformDisplay();
      });
      window.addEventListener('storage', (e) => {
        if (e.key === 'shipcrop_auth_user' || e.key === 'shipcrop_user_cache' || e.key === 'shipcrop_auth_token') {
          if (!ShipCropApp.isMultiPlatformAllowedUser() && (this.selectedPlatformId === 'auto' || this.selectedPlatformId === 'multi')) {
            this.selectedPlatformId = 'flipkart';
          }
          this.populatePlatforms();
          this.updateActivePlatformDisplay();
        }
      });
    }
    // Mobile navigation menu is managed centrally by js/mobile-nav.js
    if (typeof window.initShipCropMobileNav === 'function') {
      window.initShipCropMobileNav();
    }
    // E-Commerce Marketplace Cards Click
    // Initialize Navbar PDF Tools Dropdown Hover & Touch Controller
    if (typeof window.initShipCropNavbarDropdown === 'function') {
      window.initShipCropNavbarDropdown();
    }

    const btnToggleSettingsBar = document.getElementById('btnToggleSidePanelBar');
    if (btnToggleSettingsBar) {
      btnToggleSettingsBar.addEventListener('click', (e) => {
        e.preventDefault();
        const sp = window.sidePanel || window.ShipCropSidePanelInstance;
        if (sp && typeof sp.toggleCollapse === 'function') {
          sp.toggleCollapse();
        } else {
          const panel = document.getElementById('shipcropSidePanel');
          if (panel) panel.classList.toggle('is-collapsed');
        }
      });
    }

    if (this.platformCards) {
      this.platformCards.forEach(card => {
        const activate = () => {
          const platId = card.dataset.platform;
          this.selectPlatform(platId);
          const toolWorkspace = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
          if (toolWorkspace) {
            toolWorkspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        };
        card.addEventListener('click', (e) => {
          e.preventDefault();
          activate();
        });
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activate();
          }
        });
      });
    }

    // Courier Filter Chips Selection (Step 2)
    if (this.courierChips) {
      this.courierChips.forEach(chip => {
        chip.addEventListener('click', (e) => {
          e.preventDefault();
          const courierVal = chip.getAttribute('data-courier') || 'all';
          this.setCourierFilter(courierVal);
        });
      });
    }

    // Panel Courier Filter Dropdown
    if (this.panelSelectCourier) {
      this.panelSelectCourier.addEventListener('change', (e) => {
        this.setCourierFilter(e.target.value);
      });
    }

    // 1. Direct File Picker Triggering
    if (this.btnSelectPdf) {
      this.btnSelectPdf.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.fileInput) { this.fileInput.value = ''; this.fileInput.click(); }
      });
    }

    if (this.dropZone) {
      this.dropZone.addEventListener('click', (e) => {
        if (e.target !== this.fileInput && e.target !== this.btnSelectPdf && !this.btnSelectPdf?.contains(e.target)) {
          if (this.fileInput) { this.fileInput.value = ''; this.fileInput.click(); }
        }
      });

      // Drag and drop
      ['dragenter', 'dragover'].forEach(eventName => {
        this.dropZone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.dropZone.classList.add('drag-over');
        }, false);
      });

      ['dragleave', 'drop'].forEach(eventName => {
        this.dropZone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.dropZone.classList.remove('drag-over');
        }, false);
      });

      this.dropZone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const files = dt.files;
        if (files && files.length > 0) {
          this.handleMultipleFileUpload(Array.from(files));
        }
      });
    }

    if (this.fileInput) {
      this.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleMultipleFileUpload(Array.from(e.target.files));
        }
      });
    }

    // Prevent entire browser window from opening PDF when dropped outside dropZone
    window.addEventListener('dragover', (e) => e.preventDefault(), false);
    window.addEventListener('drop', (e) => {
      if (!this.dropZone || !this.dropZone.contains(e.target)) {
        e.preventDefault();
      }
    }, false);

    // Hero Section Upload CTA button
    const heroCtaBtn = document.getElementById('heroCtaBtn');
    if (heroCtaBtn) {
      heroCtaBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const dropzone = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
        if (dropzone) {
          dropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }

    // Step 1: Platform Selection Tabs
    if (this.platformTabs) {
      this.platformTabs.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const platId = btn.dataset.platform;
          this.selectPlatform(platId);
        });
      });
    }

    // 2. Sample Buttons
    this.samplePills.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const sampleUrl = btn.dataset.sample;
        const platformHint = btn.dataset.platform || 'flipkart';
        this.loadSamplePDF(sampleUrl, platformHint);
      });
    });

    // 3. Platform Dropdown Change
    if (this.platformSelect) {
      this.platformSelect.addEventListener('change', (e) => {
        this.selectedPlatformId = this.lockedPlatformId || e.target.value;
        if (this.pagesData.length > 0) {
          this.applyPlatformToAll(this.selectedPlatformId);
        }
      });
    }

    // 4. Uncertain Platform Choice Buttons
    this.platformChoices.forEach(btn => {
      btn.addEventListener('click', () => {
        const platId = this.lockedPlatformId || btn.dataset.platform;
        this.selectedPlatformId = platId;
        if (this.platformSelect) this.platformSelect.value = platId;
        this.applyPlatformToAll(platId);
        if (this.uncertainPlatformBar) {
          this.uncertainPlatformBar.classList.add('hidden');
        }
      });
    });

    // 5. Page Navigation
    if (this.prevPageBtn) this.prevPageBtn.addEventListener('click', () => this.switchPage(this.currentPageIndex - 1));
    if (this.nextPageBtn) this.nextPageBtn.addEventListener('click', () => this.switchPage(this.currentPageIndex + 1));

    // 6. View Tabs (Cropped Preview vs Adjust Mode)
    if (this.tabCropped) this.tabCropped.addEventListener('click', () => this.setMode('preview'));
    if (this.tabAdjust) this.tabAdjust.addEventListener('click', () => this.setMode('adjust'));

    // 7. Presets in Adjust Mode
    const setPreset = (platId) => {
      if (this.lockedPlatformId) platId = this.lockedPlatformId;
      const p = platformManager.get(platId);
      if (!p || !this.cropperUI) return;
      const cr = p.cropRatio || { top: 0.02, bottom: 0.50, left: 0.02, right: 0.02 };
      this.cropperUI.setBox({
        x: cr.left,
        y: cr.top,
        width: 1.0 - (cr.left + cr.right),
        height: 1.0 - (cr.top + cr.bottom)
      });
    };

    if (this.btnPresetFlipkart) this.btnPresetFlipkart.addEventListener('click', () => setPreset('flipkart'));
    if (this.btnPresetAmazon) this.btnPresetAmazon.addEventListener('click', () => setPreset('amazon'));
    if (this.btnPresetMeesho) this.btnPresetMeesho.addEventListener('click', () => setPreset('meesho'));
    if (this.btnPresetHealthmug) this.btnPresetHealthmug.addEventListener('click', () => setPreset('healthmug'));

    if (this.btnPresetRotate) {
      this.btnPresetRotate.addEventListener('click', () => {
        if (!this.cropperUI) return;
        this.cropperUI.rotate();
      });
    }

    if (this.btnApplyToAll) {
      this.btnApplyToAll.addEventListener('click', () => this.applyCurrentCropToAllPages());
    }

    // 8. Main Actions: Download, Print, New PDF
    if (this.btnDownload) this.btnDownload.addEventListener('click', () => this.downloadCroppedPDF());
    this.setupDoubleLabelsButton();
    if (this.btnDownloadInvoice) this.btnDownloadInvoice.addEventListener('click', () => this.downloadInvoicePDF());
    if (this.btnDownloadInvoiceRetention) this.btnDownloadInvoiceRetention.addEventListener('click', () => this.downloadInvoicePDF());
    if (this.btnPrint) this.btnPrint.addEventListener('click', () => this.printCroppedLabel());
    if (this.btnCropAgain) this.btnCropAgain.addEventListener('click', () => this.setMode('adjust'));
    // --- Mandatory Controls: ADD PDF, REPLACE, CLEAR ALL ---
    const btnHomeAdd = document.getElementById('btnHomeAddPdf');
    const btnHomeReplace = document.getElementById('btnHomeReplace');
    const btnHomeClear = document.getElementById('btnHomeClearAll');
    const homeAddInput = document.getElementById('homeAddMoreInput');
    const homeReplaceInput = document.getElementById('homeReplaceInput');

    if (btnHomeAdd && homeAddInput) {
      btnHomeAdd.addEventListener('click', () => {
        homeAddInput.value = '';
        homeAddInput.click();
      });
      homeAddInput.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await this.addMoreFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });
    }

    if (btnHomeReplace && homeReplaceInput) {
      btnHomeReplace.addEventListener('click', () => {
        if (confirm('Replacing will remove your current selection and load the newly selected file(s). Continue?')) {
          homeReplaceInput.value = '';
          homeReplaceInput.click();
        }
      });
      homeReplaceInput.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await this.handleMultipleFileUpload(Array.from(e.target.files));
          e.target.value = '';
        }
      });
    }

    if (btnHomeClear) {
      btnHomeClear.addEventListener('click', () => {
        if (confirm('Are you sure you want to clear all loaded shipping labels and reset the workspace?')) {
          this.resetApp();
        }
      });
    }

    if (this.btnClearSection) {
      this.btnClearSection.addEventListener('click', () => {
        this.resetApp();
        const dropzone = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
        if (dropzone) dropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    if (this.btnNewPdf) {
      this.btnNewPdf.addEventListener('click', () => {
        this.resetApp();
        const dropzone = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
        if (dropzone) dropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }

    if (this.btnCancelProcessing) {
      this.btnCancelProcessing.addEventListener('click', () => {
        this.cancelProcessing();
      });
    }
  }

  // A page counts as having content only if something is actually PAINTED on it
  // (text, an image, or a filled/stroked path). Some generated PDFs (e.g. Healthmug
  // combined slips from wkhtmltopdf) contain pages whose content stream holds only
  // graphics-state and clipping operators — those pages are truly blank and must
  // be skipped instead of producing a blank output page.
  static pageHasPaintedContent(ops) {
    if (!ops || !ops.fnArray || ops.fnArray.length === 0) return false;
    const OPS = (typeof window !== 'undefined' && window.pdfjsLib && window.pdfjsLib.OPS) || null;
    if (!OPS) return true;
    const paintCodes = new Set([
      OPS.showText, OPS.showSpacedText,
      OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintXObject,
      OPS.paintImageMaskXObject, OPS.paintSolidColorImageMask, OPS.shadingFill,
      OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke,
      OPS.stroke, OPS.closeStroke, OPS.closeFillStroke, OPS.closeEoFillStroke
    ].filter(c => typeof c === 'number'));
    if (paintCodes.size === 0) return true;
    const pathPaintCodes = new Set([
      OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke,
      OPS.stroke, OPS.closeStroke, OPS.closeFillStroke, OPS.closeEoFillStroke
    ].filter(c => typeof c === 'number'));
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      if (paintCodes.has(fn)) return true;
      // pdf.js folds path painting into a single constructPath op whose first
      // arg lists the sub-operations; the path only paints if a fill/stroke
      // sub-op is present (a clip/endPath-only path paints nothing).
      if (fn === OPS.constructPath) {
        const args = ops.argsArray ? ops.argsArray[i] : null;
        const subOps = args && Array.isArray(args[0]) ? args[0] : null;
        if (!subOps) return true;
        if (subOps.some(code => pathPaintCodes.has(code))) return true;
      }
    }
    return false;
  }

  showError(msg, title = null) {
    if (this.errorMessage) {
      const errorTitle = title || (String(msg).toLowerCase().includes('courier') ? 'Courier Filter Notice' : 'Platform Validation Notice');
      this.errorMessage.innerHTML = `
        <div style="display: flex; align-items: flex-start; gap: 12px;">
          <svg style="flex-shrink: 0; margin-top: 2px;" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <div style="flex: 1;">
            <div style="font-weight: 700; color: #991b1b; font-size: 14px; margin-bottom: 3px;">${errorTitle}</div>
            <div style="color: #b91c1c; font-size: 13.5px; line-height: 1.5;">${msg}</div>
          </div>
          <button type="button" class="btn-dismiss-err" style="background: none; border: none; font-size: 20px; color: #991b1b; cursor: pointer; padding: 0 4px; line-height: 1;" title="Dismiss">&times;</button>
        </div>
      `;
      const btnDismiss = this.errorMessage.querySelector('.btn-dismiss-err');
      if (btnDismiss) {
        btnDismiss.addEventListener('click', () => this.clearError());
      }
      this.errorMessage.classList.remove('hidden');
      this.errorMessage.style.display = 'block';
    }
    this.uploadSection.classList.remove('hidden');
    this.uploadSection.style.display = 'block';
    this.progressSection.classList.add('hidden');
    this.progressSection.style.display = 'none';
    this.previewSection.classList.add('hidden');
    this.previewSection.style.display = 'none';
  }

  clearError() {
    if (this.errorMessage) {
      this.errorMessage.innerHTML = '';
      this.errorMessage.classList.add('hidden');
      this.errorMessage.style.display = 'none';
    }
  }

  formatFileSize(bytes) {
    if (!bytes || bytes === 0) return '0 KB';
    const k = 1024;
    if (bytes < k * k) {
      return (bytes / k).toFixed(1) + ' KB';
    }
    return (bytes / (k * k)).toFixed(2) + ' MB';
  }

  startProcessingTimer() {
    this.stopProcessingTimer();
    this.processingStartTime = performance.now();
    if (this.progressTimer) this.progressTimer.textContent = '00:00.0';
    this.processingTimerInterval = setInterval(() => {
      if (!this.processingStartTime || !this.progressTimer) return;
      const elapsed = performance.now() - this.processingStartTime;
      const totalSec = Math.floor(elapsed / 1000);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      const tenths = Math.floor((elapsed % 1000) / 100);
      this.progressTimer.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
    }, 100);
  }

  stopProcessingTimer() {
    if (this.processingTimerInterval) {
      clearInterval(this.processingTimerInterval);
      this.processingTimerInterval = null;
    }
  }

  getElapsedSeconds() {
    if (!this.processingStartTime) return '0.0';
    return ((performance.now() - this.processingStartTime) / 1000).toFixed(1);
  }

  cancelProcessing() {
    this.processingAborted = true;
    this.cleanupProcessingState();
    this.showError('Label processing was cancelled.', 'warning');
  }

  cleanupProcessingState() {
    this.stopProcessingTimer();
    if (this.progressSection) {
      this.progressSection.classList.add('hidden');
      this.progressSection.style.display = 'none';
    }
    if (this.uploadSection) {
      this.uploadSection.classList.remove('hidden');
      this.uploadSection.style.display = 'block';
    }
    if (this.fileInput) this.fileInput.value = '';
    if (this.progressBar) this.progressBar.style.transform = 'scaleX(0)';
    if (this.progressPercentBadge) this.progressPercentBadge.textContent = '0%';
    if (this.progressTimer) this.progressTimer.textContent = '00:00.0';
  }

  async ensurePageCanvas(pageData) {
    if (!pageData) return null;
    if (pageData.canvas) return pageData.canvas;
    if (typeof pageData.canvasLoader === 'function') {
      try {
        pageData.canvas = await pageData.canvasLoader();
        // Large batch: keep at most 12 full-size canvases in memory
        // (each A4 canvas is ~6.5MB; 600 pages would be ~4GB and crash).
        const withCanvas = (this.pagesData || []).filter(pg => pg.canvas && pg !== pageData);
        while (withCanvas.length >= 12) {
          const old = withCanvas.shift();
          try { old.canvas.width = 0; old.canvas.height = 0; } catch (e) {}
          old.canvas = null;
        }
        return pageData.canvas;
      } catch (err) {
        console.warn('Canvas on-demand rendering notice:', err);
      }
    }
    return null;
  }

  scheduleBackgroundCanvasRendering() {
    if (this.bgRenderActive) return;
    this.bgRenderActive = true;
    // Large batch: background-render only the first 12 pages at full size;
    // the rest render on demand when opened (thumbnails are low-res).
    const pagesToRender = (this.pagesData || []).filter(p => !p.canvas && typeof p.canvasLoader === 'function').slice(0, 12);
    if (pagesToRender.length === 0) {
      this.bgRenderActive = false;
      return;
    }
    let idx = 0;
    const renderNext = async () => {
      if (this.processingAborted || idx >= pagesToRender.length) {
        this.bgRenderActive = false;
        return;
      }
      const target = pagesToRender[idx++];
      if (target && !target.canvas && target.canvasLoader) {
        try {
          target.canvas = await target.canvasLoader();
        } catch (e) {
          console.warn('Background canvas render notice:', e);
        }
      }
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(() => renderNext(), { timeout: 250 });
      } else {
        setTimeout(renderNext, 25);
      }
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      window.requestIdleCallback(() => renderNext(), { timeout: 250 });
    } else {
      setTimeout(renderNext, 25);
    }
  }

  updateProgress(step, percent, text, details = '') {
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    if (this.progressStatusText && text) this.progressStatusText.textContent = text;
    if (this.progressDetailText) this.progressDetailText.textContent = details || '';
    if (this.progressBar) {
      this.progressBar.style.transform = `scaleX(${p / 100})`;
      this.progressBar.style.width = '100%';
    }
    if (this.progressPercentBadge) {
      this.progressPercentBadge.textContent = `${p}%`;
    }
    const ring = document.getElementById('progressRing');
    if (ring) {
      ring.style.background = `conic-gradient(#0066FF 0 ${p}%, #e2e8f0 ${p}% 100%)`;
    }

    const steps = [
      this.stepUpload,
      this.stepExtract,
      this.stepDetect,
      this.stepMatch,
      this.stepCrop,
      this.stepReady
    ];
    steps.forEach((el, idx) => {
      if (!el) return;
      if (idx < step) {
        el.classList.add('completed');
        el.classList.remove('active');
      } else if (idx === step) {
        el.classList.add('active');
        el.classList.remove('completed');
      } else {
        el.classList.remove('active', 'completed');
      }
    });
  }

  // Login/logout (auth-changed) par chala jata hai: platform tabs/cards ki
  // active haalat ko current selection se dobara sync karo. Ye method pehle
  // exist hi nahi karta tha — har login par 'updateActivePlatformDisplay is
  // not a function' TypeError aata tha (Ship ki report, 2026-12-09).
  // NOTE: Ye sirf display sync hai — selection ya Settings & Activity ki
  // koi bhi setting isse BADLEGI NAHI.
  updateActivePlatformDisplay() {
    const platformId = this.selectedPlatformId;
    if (this.platformTabs) {
      this.platformTabs.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.platform === platformId);
      });
    }
    if (this.platformCards) {
      this.platformCards.forEach(card => {
        const isAct = (card.dataset.platform === platformId);
        card.classList.toggle('active', isAct);
        const actionSpan = card.querySelector('.btn-ecom-action');
        if (actionSpan) {
          const actionText = (card.dataset.platform === 'auto')
            ? (isAct ? 'Active Mode' : 'Select Mode')
            : (isAct ? 'Active Platform' : 'Select Platform');
          actionSpan.innerHTML = `<span>${actionText}</span><span class="ecom-action-arrow">${isAct ? '✓' : '→'}</span>`;
        }
      });
    }
    if (this.platformSelect) {
      this.platformSelect.value = platformId;
    }
  }

  selectPlatform(platformId, shouldReset = true) {
    if (this.lockedPlatformId) platformId = this.lockedPlatformId;
    if ((platformId === 'auto' || platformId === 'multi') && !ShipCropApp.isMultiPlatformAllowedUser()) {
      platformId = 'flipkart';
    }
    this.selectedPlatformId = platformId;
    if (!this.lockedPlatformId) localStorage.setItem('shipcrop_active_platform', platformId);

    // Track live platform selection in analytics
    if (shouldReset && platformId) {
      try {
        fetch('/api/telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tool: platformId, type: 'platform_click' }),
          keepalive: true
        }).catch(() => {});
      } catch (e) {}
    }
    if (this.platformTabs) {
      this.platformTabs.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.platform === platformId);
      });
    }
    if (this.platformCards) {
      this.platformCards.forEach(card => {
        const isAct = (card.dataset.platform === platformId);
        card.classList.toggle('active', isAct);
        const actionSpan = card.querySelector('.btn-ecom-action');
        if (actionSpan) {
          const actionText = (card.dataset.platform === 'auto')
            ? (isAct ? 'Active Mode' : 'Select Mode')
            : (isAct ? 'Active Platform' : 'Open Cropper');
          actionSpan.innerHTML = `<span>${actionText}</span><span class="ecom-action-arrow">${isAct ? '✓' : '→'}</span>`;
        }
      });
    }
    if (this.platformSelect) {
      this.platformSelect.value = platformId;
    }

    const plat = platformManager.get(platformId);
    const platformDefaults = {
      flipkart: { name: 'Flipkart', title: 'Flipkart Shipping Label Cropper', sub: 'Crops shipping label and removes retail invoice', icon: '' },
      amazon: { name: 'Amazon', title: 'Amazon Shipping Label Cropper', sub: 'Formats 4x6 inch thermal labels', icon: '' },
      meesho: { name: 'Meesho', title: 'Meesho Shipping Slip Cropper', sub: 'Keeps customer slip and SKU details while removing invoice', icon: '' },
      healthmug: { name: 'Healthmug', title: 'Healthmug Shipping Label Cropper', sub: 'Crops Amazon Shipping and DTDC labels', icon: '' },
      auto: { name: 'Multi-Platform', title: 'Multi-Platform Shipment Label Organizer', sub: 'Auto-detect Meesho, Amazon, Flipkart & Healthmug labels. Separate into individual PDFs & ZIP.', icon: '' }
    };
    const def = platformDefaults[platformId] || {};
    const name = plat?.name || def.name || (platformId ? platformId.toUpperCase() : 'Custom');
    const title = def.title || (plat?.name ? `${plat.name} Shipping Label Cropper` : `${name} Shipping Label Cropper`);
    const sizeText = (plat?.outputSize === 'auto' || (!plat?.customWidth && !plat?.customHeight))
      ? 'Auto-Fit (Complete Label)'
      : (plat?.customWidth ? `${plat.customWidth} × ${plat.customHeight} ${plat.unit || 'mm'}` : (plat?.outputSize || '4×6"'));
    const sub = def.sub || plat?.description || `Automatic label isolation & precision crop to ${sizeText}`;
    const icon = def.icon || '';

    if (this.activePlatformTitle) this.activePlatformTitle.textContent = title;
    if (this.activePlatformSubtitle) this.activePlatformSubtitle.textContent = sub;
    if (this.activePlatformIcon) this.activePlatformIcon.textContent = icon;

    const dropzoneTitle = document.getElementById('dropzoneTitle');
    if (dropzoneTitle) {
      if (platformId === 'auto' || platformId === 'multi') {
        dropzoneTitle.textContent = 'Upload Mixed Shipment PDFs (Meesho, Amazon, Flipkart, Healthmug)';
      } else {
        dropzoneTitle.textContent = `Upload ${name} Shipping PDF(s)`;
      }
    }

    const activeDisplay = document.getElementById('activePlatformDisplay');
    if (activeDisplay) {
      const platformLabels = {
        amazon: 'Amazon (100 × 150 mm Thermal • Easy Ship & ATS)',
        flipkart: 'Flipkart (75 × 125 mm • Ekart & 3PL)',
        meesho: 'Meesho (Customer Slip Preserved • Invoice Cut)',
        healthmug: 'Healthmug (Auto-Fit Complete Label • ATS & 3PL)',
        auto: 'Multi-Platform Organizer (Auto-Detect & Separate)'
      };
      activeDisplay.textContent = platformLabels[platformId] || `${name} (${sizeText})`;
    }

    // Reset workspace to clean empty upload state for the newly selected platform
    if (platformId !== 'auto' && platformId !== 'multi') {
      if (this.platformOrganizerWorkspace) {
        this.platformOrganizerWorkspace.style.display = 'none';
        this.platformOrganizerWorkspace.innerHTML = '';
      }
      this.platformOrganizer = null;
      this.platformOrganizerSummary = null;
      if (this.uploadSection) {
        this.uploadSection.classList.remove('hidden');
        this.uploadSection.style.display = 'block';
      }
    }

    if (shouldReset) {
      this.resetApp();
      this.setCourierFilter('all');
      const dropzone = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
      if (dropzone) {
        dropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  setCourierFilter(courierId) {
    this.selectedCourier = courierId || 'all';
    localStorage.setItem('shipcrop_selected_courier', this.selectedCourier);
    this.updateCourierFilterUI();

    // If pages are already processed, filter and re-sort dynamically
    if (this.allRawPagesData && this.allRawPagesData.length > 0) {
      const filtered = this.filterPagesByCourier(this.allRawPagesData, this.selectedCourier);
      if (filtered.length === 0) {
        const detectedCouriers = [...new Set(this.allRawPagesData.map(p => p.courier || 'Standard Courier'))];
        alert(`No labels found for selected courier in this file.\r\nDetected couriers in this file: ${detectedCouriers.join(', ')}`);
        return;
      }
      this.pagesData = filtered;
      this.pageCount = filtered.length;
      this.reSortPages();
    }
  }

  updateCourierFilterUI() {
    const cur = this.selectedCourier || 'all';
    if (this.courierChips) {
      this.courierChips.forEach(chip => {
        const val = chip.getAttribute('data-courier');
        chip.classList.toggle('active', val === cur);
      });
    }
    if (this.panelSelectCourier) {
      this.panelSelectCourier.value = cur;
    }
    if (this.badgeFilteredCourier) {
      if (cur !== 'all') {
        const friendly = {
          delhivery: 'Delhivery Only',
          shadowfax: 'Shadowfax Only',
          xpressbees: 'XpressBees Only',
          ekart: 'Ekart Logistics Only',
          amazon: 'Amazon Shipping Only',
          dtdc: 'DTDC Only',
          bluedart: 'Blue Dart Only',
          valmo: 'Valmo Only',
          ecom: 'Ecom Express Only'
        }[cur] || cur;
        this.badgeFilteredCourier.textContent = `Filtered: ${friendly}`;
        this.badgeFilteredCourier.classList.remove('hidden');
        this.badgeFilteredCourier.style.display = 'inline-flex';
      } else {
        this.badgeFilteredCourier.classList.add('hidden');
        this.badgeFilteredCourier.style.display = 'none';
      }
    }
  }

  matchesCourier(courierName, targetCourier) {
    if (!targetCourier || targetCourier === 'all') return true;
    if (!courierName) return false;
    const c = String(courierName).toLowerCase().replace(/[\s\-_]/g, '');
    const t = String(targetCourier).toLowerCase().replace(/[\s\-_]/g, '');

    if (t === 'delhivery') return c.includes('delhivery') || c.includes('dlvry');
    if (t === 'shadowfax') return c.includes('shadowfax') || c.includes('sfx');
    if (t === 'xpressbees') return c.includes('xpressbee') || c.includes('xpress') || c.includes('xb');
    if (t === 'ekart') return c.includes('ekart') || c.includes('instakart');
    if (t === 'amazon') return c.includes('amazon') || c.includes('ats');
    if (t === 'dtdc') return c.includes('dtdc') || c.includes('dotzot');
    if (t === 'bluedart') return c.includes('bluedart');
    if (t === 'valmo') return c.includes('valmo');
    if (t === 'ecom') return c.includes('ecom');
    if (t === 'smartr') return c.includes('smartr');
    if (t === 'post') return c.includes('post');
    return c.includes(t);
  }

  filterPagesByCourier(pages, targetCourier) {
    if (!targetCourier || targetCourier === 'all') return [...pages];
    return pages.filter(p => this.matchesCourier(p.courier, targetCourier));
  }

  async loadSamplePDF(url, platformHint) {
    try {
      this.clearError();
      if (platformHint) {
        this.selectPlatform(platformHint, false);
      }
      const fileName = url.split('/').pop();
      const response = await fetch(url);
      if (!response.ok) throw new Error('Could not load sample file.');
      const blob = await response.blob();
      const sampleFile = new File([blob], fileName, { type: 'application/pdf' });
      await this.handleMultipleFileUpload([sampleFile]);
    } catch (err) {
      this.showError('Unable to load sample PDF: ' + err.message);
    }
  }



  async addMoreFiles(newFiles) {
    const existing = this.loadedPdfFiles || (this.currentFile ? [this.currentFile] : []);
    const combined = [...existing, ...newFiles];
    await this.handleMultipleFileUpload(combined);
  }

  async handleMultipleFileUpload(files, isRestore = false) {
    platformManager.loadLiveConfig(); // Live Sync with Admin Panel
    if (!files || files.length === 0) return;
    this.clearError();
    this.processingAborted = false;

    if (this.autoDownloadSuccessBanner) {
      this.autoDownloadSuccessBanner.classList.add('hidden');
    }

    const pdfFiles = files.filter(f => {
      const name = (f.name || '').toLowerCase();
      const type = (f.type || '').toLowerCase();
      return name.endsWith('.pdf') ||
             type === 'application/pdf' ||
             type === 'application/x-pdf' ||
             type === 'application/acrobat' ||
             type === 'applications/vnd.pdf' ||
             type === 'text/pdf' ||
             (type === 'application/octet-stream' && (name.endsWith('.pdf') || !name.includes('.'))) ||
             (type === '' && (name.endsWith('.pdf') || !name.includes('.')));
    });
    if (pdfFiles.length === 0) {
      this.showError('Invalid file type. Please upload standard shipping PDF document(s) (.pdf).');
      if (this.fileInput) this.fileInput.value = '';
      return;
    }

    for (const f of pdfFiles) {
      if (f.size === 0) {
        this.showError(`The file "${f.name}" is empty (0 bytes). Please upload a valid shipping label PDF.`);
        if (this.fileInput) this.fileInput.value = '';
        return;
      }
      if (f.size > 150 * 1024 * 1024) {
        this.showError(`The file "${f.name}" exceeds the maximum allowed file size of 150MB.`);
        if (this.fileInput) this.fileInput.value = '';
        return;
      }
    }

    // Always process all uploaded PDF files - never discard files regardless of merge toggle!
    // The "Merge Multiple Files" option controls output merging, not input ingestion.
    const shouldMerge = this.optMergeFiles ? this.optMergeFiles.checked : (localStorage.getItem("shipcrop_opt_merge_files") !== "false");
    const targetFiles = pdfFiles;
    this.loadedPdfFiles = [...targetFiles];

    // Direct Multi-Platform Organizer Route:
    if ((this.selectedPlatformId === 'auto' || this.selectedPlatformId === 'multi') && ShipCropApp.isMultiPlatformAllowedUser()) {
      await this.runMultiPlatformOrganizer(targetFiles);
      return;
    }

    const totalBytes = targetFiles.reduce((sum, f) => sum + f.size, 0);
    if (this.selectedFileName) {
      this.selectedFileName.textContent = targetFiles.length === 1 
        ? targetFiles[0].name 
        : `${targetFiles.length} PDF Files (${targetFiles.map(f => f.name).slice(0, 2).join(', ')}${targetFiles.length > 2 ? '...' : ''})`;
    }
    if (this.selectedFileSize) {
      this.selectedFileSize.textContent = this.formatFileSize(totalBytes);
    }

    this.uploadSection.classList.add('hidden');
    this.uploadSection.style.display = 'none';
    this.progressSection.classList.remove('hidden');
    this.progressSection.style.display = 'block';

    if (this.progressFilesCount) this.progressFilesCount.textContent = `Files: 0 / ${targetFiles.length}`;
    if (this.progressPagesCount) this.progressPagesCount.textContent = 'Pages: 0 / -';
    this.startProcessingTimer();
    this.updateProgress(0, 5, `Validating ${targetFiles.length} shipping PDF file(s)...`, 'Checking file headers and structures');

    try {
      let allPagesData = [];
      let globalCounter = 0;
      let firstLabelRendered = false;
      const failedFiles = [];
      const validDocs = [];

      // Step 1: Rapid single-pass document loading and buffer cloning
      for (let fIdx = 0; fIdx < targetFiles.length; fIdx++) {
        if (this.processingAborted) { this.cleanupProcessingState(); return; }
        const file = targetFiles[fIdx];
        if (this.progressFilesCount) this.progressFilesCount.textContent = `Files: ${fIdx + 1} / ${targetFiles.length}`;

        try {
          const rawBuffer = await file.arrayBuffer(); // single copy; loadDocument clones only for the worker
          const docResult = await pdfEngine.loadDocument(rawBuffer);

          // Save file payload to IndexedDB for seamless refresh restoration (capped to protect quota on large batches)
          if (window.ShipCropIDB && targetFiles.length <= 100 && totalBytes <= 150 * 1024 * 1024) {
            try {
              const db = await window.ShipCropIDB.openDB();
              const tx = db.transaction(window.ShipCropIDB.storeName, 'readwrite');
              const store = tx.objectStore(window.ShipCropIDB.storeName);
              if (fIdx === 0) store.clear();
              store.put({
                id: 'file_' + fIdx,
                name: file.name,
                type: file.type || 'application/pdf',
                size: file.size,
                lastModified: file.lastModified,
                buffer: rawBuffer // IndexedDB structured-clones it
              });
            } catch (e) {
              console.warn('IDB store warning:', e);
            }
          }

          validDocs.push({
            file,
            fIdx,
            rawBuffer,
            docResult
          });
        } catch (fileErr) {
          console.warn('File processing error on', file.name, fileErr);
          failedFiles.push({ name: file.name, error: fileErr.message || 'File could not be parsed' });
        }
      }

      if (validDocs.length === 0) {
        const errMsg = failedFiles.length > 0 
          ? `Could not read uploaded file(s): ${failedFiles.map(f => f.name + ' (' + f.error + ')').join('; ')}`
          : 'No valid shipping PDF documents could be loaded.';
        this.showError(errMsg);
        this.cleanupProcessingState();
        return;
      }

      const totalPagesAll = validDocs.reduce((sum, d) => sum + d.docResult.pageCount, 0);
      if (this.progressPagesCount) this.progressPagesCount.textContent = `Pages: 0 / ${totalPagesAll}`;

      // Step 2 & 3: High-speed vector parsing with live continuous progress & zero duplicate scanning
      this.updateProgress(1, 12, `Analyzing ${totalPagesAll} page(s) across ${validDocs.length} file(s)...`, 'Extracting vector text and courier layouts');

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

      let processedPageCount = 0;

      // Invoice bookkeeping (Ship, 2026-12-09): is session ke pure invoice
      // pages yahan record honge — Invoice toggle ON ho to ye alag
      // "Download Invoice" PDF mein jaate hain (collectInvoiceEntries).
      this.sessionInvoicePages = [];

      for (let dIdx = 0; dIdx < validDocs.length; dIdx++) {
        if (this.processingAborted) { this.cleanupProcessingState(); return; }
        const { file, fIdx, rawBuffer, docResult } = validDocs[dIdx];
        const numPages = docResult.pageCount;
        const filePages = [];

        // Single-pass vector extraction with zero duplicate parsing
        const pageMetas = [];
        for (let p = 1; p <= numPages; p++) {
          if (this.processingAborted) { this.cleanupProcessingState(); return; }
          const pMeta = await pdfEngine.getPageMeta(docResult.pdfDoc, p);

          const items = pMeta.textContent?.items || [];
          const fullText = items.map(it => it.str || '').join(' ');
          const details = LabelDetector.extractAmazonOrderDetails(items, fullText);

          // Amazon index pageMetas pure hone ke baad banta hai
          // (buildAmazonOrderIndex) — invoice/label pairing sahi rahe.

          // Healthmug extraction & cross-page order indexing
          const hmItems = LabelDetector.extractAllHealthmugSKUs(items, pMeta.originalWidth, pMeta.originalHeight);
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
          if (p > 1 && isPureHealthmugInvoice && hmItems.length > 0) {
            const prevKey = `${fIdx}_${p - 1}`;
            const prevMeta = pageMetas[p - 2];
            const prevHasContent = Boolean(prevMeta && ((prevMeta.items && prevMeta.items.length > 0) || (prevMeta.fullText || '').trim().length > 0));
            if (prevHasContent && !healthmugOrderIndex.byFilePage.has(prevKey)) {
              healthmugOrderIndex.byFilePage.set(prevKey, hmItems);
            }
          }

          // Pure invoice page hai to record kar lo (label page nahi banta ye)
          try {
            let isPureInvPage = Boolean(details && details.isPureInvoicePage) || isPureHealthmugInvoice;
            if (!isPureInvPage && typeof ShipCropPlatformOrganizer !== 'undefined' && typeof ShipCropPlatformOrganizer.isPureInvoiceOrNonLabel === 'function') {
              const cls = ShipCropPlatformOrganizer.isPureInvoiceOrNonLabel(fullText, items);
              if (cls && cls.isInvoice) isPureInvPage = true;
            }
            if (isPureInvPage) {
              this.sessionInvoicePages.push({ rawBuffer, filePageNum: p, fileIndex: fIdx, fileName: file.name });
            }
          } catch (invRecErr) {}

          pageMetas.push({ pMeta, items, fullText, details });

          // Live progress update during reading
          const readPct = 12 + Math.floor(((dIdx * numPages + p) / totalPagesAll) * 38);
          this.updateProgress(1, readPct, `Reading file ${fIdx + 1}/${targetFiles.length}, Page ${p}/${numPages}...`, `Extracting ${file.name}`);
          if (p % 3 === 0) await new Promise(r => setTimeout(r, 0));
        }

        // Amazon SKU index is file ke saare pages se banao aur global mein milao
        {
          const fileIndex = LabelDetector.buildAmazonOrderIndex(pageMetas.map(pm => pm.details), fIdx);
          for (const [k, v] of fileIndex.byOrderId) amazonOrderIndex.byOrderId.set(k, v);
          for (const [k, v] of fileIndex.byAwb) amazonOrderIndex.byAwb.set(k, v);
          for (const [k, v] of fileIndex.byInvoiceNo) amazonOrderIndex.byInvoiceNo.set(k, v);
          for (const [k, v] of fileIndex.byFilePage) amazonOrderIndex.byFilePage.set(k, v);
        }

        // 1. Determine if entire document is a Meesho file
        const isDocMeesho = (
          this.selectedPlatformId === 'meesho' ||
          file.name.toLowerCase().includes('meesho') ||
          file.name.toLowerCase().includes('sub_order') ||
          file.name.toLowerCase().includes('suborder') ||
          file.name.toLowerCase().includes('sub-order') ||
          file.name.toLowerCase().includes('valmo') ||
          file.name.toLowerCase().includes('fashnear') ||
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
              (comp.includes('customeraddress') && (comp.includes('returncode') || comp.includes('retcode') || comp.includes('suppliercopy') || comp.includes('customerslip') || comp.includes('suborder'))) ||
              (comp.includes('productdetails') && (comp.includes('sku') || comp.includes('orderno') || comp.includes('size') || comp.includes('qty')) && (comp.includes('suppliercopy') || comp.includes('customerslip') || comp.includes('suborder') || comp.includes('checkthepayableamountontheapp') || comp.includes('donotcollectcash'))) ||
              (/\b\d{18,20}(?:_\d+)?\b/.test(txt) && (comp.includes('pickup') || comp.includes('destination') || comp.includes('dest') || comp.includes('return') || comp.includes('ret') || comp.includes('productdetails') || comp.includes('suppliercopy'))) ||
              comp.includes('checkthepayableamountontheapp') ||
              comp.includes('donotcollectcash') ||
              comp.includes('otherchargesarechargesthatareapplicabletoyourorder') ||
              comp.includes('chargesforlogisticsfee')
            );
          })
        );

        // 2. Determine if entire document is a Healthmug file (strictly guarded against Meesho)
        const isDocHealthmug = !isDocMeesho && (
          this.selectedPlatformId === 'healthmug' ||
          file.name.toLowerCase().includes('healthmug') ||
          file.name.toLowerCase().includes('health_mug') ||
          file.name.toLowerCase().includes('health-mug') ||
          file.name.toLowerCase().includes('combined_slip') ||
          file.name.toLowerCase().includes('combinedslip') ||
          file.name.toLowerCase().includes('combined-slip') ||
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

        // 3. Determine if entire document is a Flipkart file (strictly guarded against Healthmug)
        const isDocFlipkart = !isDocHealthmug && (
          this.selectedPlatformId === 'flipkart' ||
          file.name.toLowerCase().includes('flipkart') ||
          pageMetas.some(pm => {
            const txt = (pm.fullText || '').toLowerCase();
            const comp = txt.replace(/[\s\-_]/g, '');
            return comp.includes('flipkart') || comp.includes('ekart') || (!/\bod26\d{10,18}\b/i.test(txt) && /\bod[1345]\d{15,20}\b/i.test(txt)) || /fmp[a-z0-9]{5,}/i.test(comp);
          })
        );

        // 4. Determine if entire document is an Amazon file (strictly guarded against Healthmug & Meesho)
        const isDocAmazon = (
          this.selectedPlatformId === 'amazon' ||
          (!isDocHealthmug && !isDocMeesho && !isDocFlipkart && (
            file.name.toLowerCase().includes('amazon') ||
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
          ))
        );

        // Label detection and crop box calculations using cached parsed data (zero re-parse)
        for (let p = 1; p <= numPages; p++) {
          if (this.processingAborted) { this.cleanupProcessingState(); return; }
          processedPageCount++;
          if (this.progressPagesCount) this.progressPagesCount.textContent = `Pages: ${processedPageCount} / ${totalPagesAll}`;

          const cachedMeta = pageMetas[p - 1];
          const pageMeta = cachedMeta.pMeta;
          const textItems = cachedMeta.items;
          const pageFullText = cachedMeta.fullText;
          const onPageAmazon = cachedMeta.details;

          const pct = 50 + Math.floor((processedPageCount / totalPagesAll) * 35);
          this.updateProgress(2, pct, `Processing file ${fIdx + 1}/${targetFiles.length}, Page ${p}/${numPages}...`, `Detecting label and barcodes in ${file.name}`);

          // Check if page has visual content (images or vector paths) even if text is empty
          let hasVisualContent = textItems.length > 0 && pageFullText.trim().length > 0;
          if (!hasVisualContent) {
            try {
              const ops = await pageMeta.pdfPage.getOperatorList();
              hasVisualContent = ShipCropApp.pageHasPaintedContent(ops);
            } catch {
              hasVisualContent = true;
            }
          }
          if (!hasVisualContent) {
            continue;
          }

          const detectedPlatId = LabelDetector.identifyPDFPlatform(pageFullText, file.name);
          let pagePlatformPref = null;

          if (this.selectedPlatformId && this.selectedPlatformId !== 'auto' && this.selectedPlatformId !== 'multi') {
            pagePlatformPref = this.selectedPlatformId;
          } else if (detectedPlatId) {
            if (detectedPlatId === 'amazon' && isDocHealthmug) {
              pagePlatformPref = 'healthmug';
            } else if (detectedPlatId === 'amazon' && isDocMeesho) {
              pagePlatformPref = 'meesho';
            } else {
              pagePlatformPref = detectedPlatId;
            }
          } else if (isDocHealthmug) {
            pagePlatformPref = 'healthmug';
          } else if (isDocMeesho) {
            pagePlatformPref = 'meesho';
          } else if (isDocFlipkart) {
            pagePlatformPref = 'flipkart';
          } else if (isDocAmazon) {
            pagePlatformPref = 'amazon';
          }

          const isAmazonPage = (pagePlatformPref === 'amazon');


          // Amazon invoice exclusion: ONLY applies to multi-page Amazon documents where invoice pages are separate
          // Never discard single-page labels or non-Amazon marketplace labels!
          if (isAmazonPage && numPages > 1 && onPageAmazon && onPageAmazon.isPureInvoicePage) {
            continue;
          }

          const matchedAmazonItems = LabelDetector.matchAmazonItems(amazonOrderIndex, onPageAmazon, p - 1, fIdx);

          // isHealthmugPage: now uses document-level isDocHealthmug flag so ALL pages of a
          // bulk 50+ page Healthmug PDF are recognized, not just pages that individually contain "healthmug" text.
          const isHealthmugPage = isDocHealthmug || (detectedPlatId === 'healthmug') || (this.selectedPlatformId === 'healthmug');

          // isPureHmInv: strictly identifies invoice-only pages that should be excluded.
          // A page is a pure invoice ONLY when it:
          //  - contains invoice keywords AND
          //  - has NO awb/ship-to/barcode-style content (those indicate a combined label+invoice page) AND
          //  - has NO order-ID link to a matching Healthmug label page AND
          //  - is NOT the only page in the document
          const pgLower = pageFullText.toLowerCase();
          const pgComp  = pgLower.replace(/[\s\-_]/g, '');
          const hasInvoiceKeyword = (
            pgLower.includes('invoice/bill') ||
            pgLower.includes('tax invoice') ||
            pgLower.includes('gst/') ||
            pgComp.includes('taxinvoice')
          );
          const hasLabelSignal = (
            pgLower.includes('awb') ||
            pgLower.includes('ship to') ||
            pgLower.includes('delivery station') ||
            pgLower.includes('courier') ||
            pgLower.includes('order id') ||
            pgLower.includes('barcode') ||
            /\b(od\d{10,24})\b/i.test(pageFullText) ||
            /\b(37\d{10}|7D\d{9,13}|13\d{11,13})\b/.test(pageFullText)
          );
          const isPureHmInv = hasInvoiceKeyword && !hasLabelSignal;

          if (isHealthmugPage && numPages > 1 && isPureHmInv) {
            continue;
          }


          let matchedItemsForPlatform = matchedAmazonItems;
          if (isHealthmugPage) {
            let matchedHM = [];
            const mOrder = pageFullText.match(/\b(OD\d{10,24})\b/i);
            const foundOrderId = mOrder ? mOrder[1].toUpperCase() : null;

            // Priority 1: User pasted SKUs by Order ID
            if (foundOrderId && this.pastedHealthmugSKUsByOrderId && this.pastedHealthmugSKUsByOrderId.has(foundOrderId)) {
              matchedHM = this.pastedHealthmugSKUsByOrderId.get(foundOrderId);
            }
            // Priority 2: User pasted SKUs sequentially
            else if (this.pastedHealthmugSKUs && this.pastedHealthmugSKUs.length > globalCounter) {
              matchedHM = [this.pastedHealthmugSKUs[globalCounter]];
            }
            // Priority 3: Auto-extracted from invoice part of PDF
            else if (foundOrderId && healthmugOrderIndex.byOrderId.has(foundOrderId)) {
              matchedHM = healthmugOrderIndex.byOrderId.get(foundOrderId);
            } else if (healthmugOrderIndex.byFilePage.has(`${fIdx}_${p}`)) {
              matchedHM = healthmugOrderIndex.byFilePage.get(`${fIdx}_${p}`);
            } else if (healthmugOrderIndex.byOrderId.size === 1) {
              matchedHM = Array.from(healthmugOrderIndex.byOrderId.values())[0];
            }
            if (matchedHM && matchedHM.length > 0) matchedItemsForPlatform = matchedHM;
          }

          // Fast vector-based label detection (0 canvas rasterization overhead)
          const isUserExplicitSelection = Boolean(this.selectedPlatformId && this.selectedPlatformId !== 'auto' && this.selectedPlatformId !== 'multi');
          const detection = await LabelDetector.detect({
            textContent: cachedMeta.pMeta.textContent,
            viewport: cachedMeta.pMeta.viewport,
            originalWidth: cachedMeta.pMeta.originalWidth,
            originalHeight: cachedMeta.pMeta.originalHeight,
            view: cachedMeta.pMeta.view
          }, pagePlatformPref, isUserExplicitSelection, file.name, matchedItemsForPlatform);

          const meta = LabelDetector.extractPageMetadata(textItems, pageFullText, detection.platform?.id || pagePlatformPref, file.name, p);

          // Allocate canvas immediately for the first label only (instant preview load)
          let canvas = null;
          if (!firstLabelRendered) {
            canvas = await pdfEngine.renderPageCanvas(docResult.pdfDoc, p, 1.8);
            firstLabelRendered = true;
          }

          filePages.push({
            globalIndex: globalCounter++,
            pageNum: globalCounter,
            filePageNum: p,
            sourceFileName: file.name,
            fileIndex: fIdx,
            rawBuffer: rawBuffer,
            canvas: canvas,
            canvasLoader: async () => {
              return await pdfEngine.renderPageCanvas(docResult.pdfDoc, p, 1.8);
            },
            thumbLoader: async () => pdfEngine.renderPageCanvas(docResult.pdfDoc, p, 0.35),
            textContent: pageMeta.textContent,
            viewport: pageMeta.viewport,
            originalWidth: pageMeta.originalWidth,
            originalHeight: pageMeta.originalHeight,
            box: detection.box,
            rotation: 0,
            courier: (detection.platform?.id === 'amazon' && (!meta.courier || meta.courier === 'Standard Courier')) ? 'Amazon Shipping' : (meta.courier || detection.courier || 'Standard Courier'),
            sku: detection.box?.sku || detection.sku || (meta.sku !== '-' ? meta.sku : ''),
            orderId: (isAmazonPage && onPageAmazon && onPageAmazon.orderId && onPageAmazon.orderId !== '-') ? onPageAmazon.orderId : (isAmazonPage && amazonOrderIndex.byOrderId.size === 1 ? Array.from(amazonOrderIndex.byOrderId.keys())[0] : (meta.orderId || '-')),
            awb: (isAmazonPage && onPageAmazon && onPageAmazon.awb && onPageAmazon.awb !== '-') ? onPageAmazon.awb : (meta.awb || '-'),
            quantity: Math.max(
              meta.quantity || 1,
              (matchedAmazonItems && matchedAmazonItems.length > 0
                ? matchedAmazonItems.reduce((sum, e) => sum + (parseInt(e.qty, 10) || 1), 0)
                : 0),
              (detection.box?.overlayText?.qty ? parseInt(detection.box.overlayText.qty, 10) : 0),
              (detection.box && detection.box.overlayText && detection.box.overlayText.entries && detection.box.overlayText.entries.length > 0
                ? detection.box.overlayText.entries.reduce((sum, e) => sum + (parseInt(e.qty, 10) || 1), 0)
                : 0)
            ),
            platform: detection.platform,
            confidence: detection.confidence,
            reason: detection.reason,
            matchedItems: matchedItemsForPlatform
          });

          if (processedPageCount % 3 === 0) {
            await new Promise(r => setTimeout(r, 0));
          }
        }

        // Safety fallback: Never silently discard all pages of a file
        if (filePages.length === 0 && numPages > 0) {
          console.warn('[ShipCrop] Safety recovery: All pages were filtered out. Restoring pages as shipping labels.');
          for (let p = 1; p <= numPages; p++) {
            const cachedMeta = pageMetas[p - 1];
            const textItems = cachedMeta ? cachedMeta.items : [];
            const pageFullText = cachedMeta ? cachedMeta.fullText : '';
            const detection = await LabelDetector.detect({
              textContent: cachedMeta?.pMeta?.textContent,
              viewport: cachedMeta?.pMeta?.viewport,
              originalWidth: cachedMeta?.pMeta?.originalWidth,
              originalHeight: cachedMeta?.pMeta?.originalHeight,
              view: cachedMeta?.pMeta?.view
            }, isDocHealthmug ? 'healthmug' : (isDocAmazon ? 'amazon' : 'auto'), true, file.name);

            let canvas = null;
            if (!firstLabelRendered) {
              canvas = await pdfEngine.renderPageCanvas(docResult.pdfDoc, p, 1.8);
              firstLabelRendered = true;
            }

            filePages.push({
              globalIndex: globalCounter++,
              pageNum: globalCounter,
              filePageNum: p,
              sourceFileName: file.name,
              fileIndex: fIdx,
              rawBuffer: rawBuffer,
              canvas: canvas,
              canvasLoader: async () => pdfEngine.renderPageCanvas(docResult.pdfDoc, p, 1.8),
              thumbLoader: async () => pdfEngine.renderPageCanvas(docResult.pdfDoc, p, 0.35),
              textContent: cachedMeta?.pMeta?.textContent,
              viewport: cachedMeta?.pMeta?.viewport,
              originalWidth: cachedMeta?.pMeta?.originalWidth,
              originalHeight: cachedMeta?.pMeta?.originalHeight,
              box: detection.box,
              rotation: 0,
              courier: detection.courier || (isDocAmazon ? 'Amazon Shipping' : 'Standard Courier'),
              sku: detection.box?.sku || detection.sku || '',
              orderId: cachedMeta?.details?.orderId || '-',
              awb: cachedMeta?.details?.awb || '-',
              quantity: 1,
              platform: detection.platform || (isDocAmazon ? { id: 'amazon', name: 'Amazon' } : { id: 'generic_top', name: 'Shipping Label' }),
              confidence: 'high',
              reason: 'Recovered shipping label.'
            });
          }
        }

        // Batch Platform Consistency:
        if (filePages.length > 1) {
          const strongPlat = filePages.find(p => p.platform && p.platform.id && p.platform.id !== 'generic_top' && p.platform.id !== 'thermal_4x6')?.platform;
          if (strongPlat) {
            for (const pData of filePages) {
              if (!pData.platform || pData.platform.id === 'generic_top' || pData.platform.id === 'thermal_4x6') {
                const reDetect = await LabelDetector.detect({
                  textContent: pData.textContent,
                  originalWidth: pData.originalWidth,
                  originalHeight: pData.originalHeight,
                  viewport: pData.viewport
                }, strongPlat.id, true, file.name, pData.matchedItems || []);
                pData.box = reDetect.box;
                pData.platform = reDetect.platform;
                pData.reason = reDetect.reason;
                pData.confidence = 'high';
              }
            }
          }
        }
        allPagesData.push(...filePages);
        // Free PDF.js page caches for this file (large-batch memory)
        try { pageMetas.forEach(pm => { try { pm.pMeta?.pdfPage?.cleanup(); } catch (e) {} }); } catch (e) {}
      }

      if (allPagesData.length === 0) {
        this.showError('No valid shipping labels found in uploaded file(s).');
        this.cleanupProcessingState();
        return;
      }

      this.updateProgress(3, 85, 'Matching SKU, Product & Quantities...', 'Linking order items to label slots');
      await new Promise(r => setTimeout(r, 20));

      // Store complete raw pages for dynamic in-session courier switching
      this.allRawPagesData = [...allPagesData];

      // Strict Courier Selection: If user selected a specific courier before upload, process ONLY that courier!
      if (this.selectedCourier && this.selectedCourier !== 'all') {
        const matchingCourierPages = this.filterPagesByCourier(allPagesData, this.selectedCourier);
        if (matchingCourierPages.length === 0) {
          const detectedList = [...new Set(allPagesData.map(p => p.courier || 'Standard Courier'))];
          const friendlyNames = {
            delhivery: 'Delhivery',
            shadowfax: 'Shadowfax',
            xpressbees: 'XpressBees',
            ekart: 'Ekart Logistics',
            amazon: 'Amazon Shipping',
            dtdc: 'DTDC',
            bluedart: 'Blue Dart',
            valmo: 'Valmo',
            ecom: 'Ecom Express'
          };
          const targetName = friendlyNames[this.selectedCourier] || this.selectedCourier;

          const detectedButtonsHtml = detectedList.map(cName => {
            const lower = cName.toLowerCase();
            let cKey = 'all';
            if (lower.includes('dtdc')) cKey = 'dtdc';
            else if (lower.includes('amazon') || lower.includes('ats')) cKey = 'amazon';
            else if (lower.includes('delhivery')) cKey = 'delhivery';
            else if (lower.includes('shadowfax')) cKey = 'shadowfax';
            else if (lower.includes('xpress')) cKey = 'xpressbees';
            else if (lower.includes('ekart')) cKey = 'ekart';
            else if (lower.includes('valmo')) cKey = 'valmo';
            else if (lower.includes('bluedart')) cKey = 'bluedart';
            else if (lower.includes('ecom')) cKey = 'ecom';
            return `<button type="button" class="btn-quick-courier-action" data-courier="${cKey}" style="background:#2563eb; color:#fff; border:none; padding:6px 14px; border-radius:6px; font-size:12px; font-weight:600; cursor:pointer;">Process ${cName} Only</button>`;
          }).join(' ');

          const errorHtml = `
            Courier Mismatch: You selected "<strong>${targetName}</strong>", but the uploaded PDF does not contain any ${targetName} labels.<br>
            Detected couriers in this file: <strong>${detectedList.join(', ')}</strong>.
            <div style="margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center;">
              <button type="button" class="btn-quick-courier-action" data-courier="all" style="background:#16a34a; color:#fff; border:none; padding:6px 14px; border-radius:6px; font-size:12.5px; font-weight:700; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.15);">
                ✓ Switch to All Couriers & Process
              </button>
              ${detectedButtonsHtml}
            </div>
          `;

          this.showError(errorHtml, 'Courier Filter Notice');

          const actionBtns = this.errorMessage.querySelectorAll('.btn-quick-courier-action');
          actionBtns.forEach(btn => {
            btn.addEventListener('click', async (e) => {
              e.preventDefault();
              const cVal = btn.getAttribute('data-courier') || 'all';
              this.clearError();
              this.setCourierFilter(cVal);
              const nextPages = (cVal === 'all') ? allPagesData : this.filterPagesByCourier(allPagesData, cVal);
              await this.finalizeProcessedPages(nextPages, isRestore, failedFiles);
            });
          });

          this.cleanupProcessingState();
          return;
        }

        allPagesData = matchingCourierPages;
      }

      this.updateProgress(4, 92, `Preparing ${allPagesData.length} labels for lossless crop...`, 'Applying thermal 4x6 dimensions');
      await this.finalizeProcessedPages(allPagesData, isRestore, failedFiles);

    } catch (err) {
      this.showError(err.message || 'Error processing shipping PDF files.');
      this.cleanupProcessingState();
    }
  }

  async finalizeProcessedPages(allPagesData, isRestore = false, failedFiles = [], bypassMismatch = false) {
    try {
      // === STRICT PLATFORM DETECTION ===
      // If user selected a specific platform tab, block processing if the uploaded PDF
      // belongs to a different platform. Generic/thermal pages are excluded from this check.
      const PLAT_FRIENDLY = {
        flipkart:  'Flipkart',
        meesho:    'Meesho',
        amazon:    'Amazon',
        healthmug: 'Healthmug'
      };
      const GENERIC_IDS = new Set(['generic_top', 'thermal_4x6', 'generic', null, undefined]);

      // Multi-Platform Organizer Detection:
      // If user selected Multi-Platform / Auto, or if batch is genuinely mixed across multiple platforms
      const strongPages = allPagesData.filter(p => p.platform?.id && !GENERIC_IDS.has(p.platform.id));
      const detectedPlats = new Set(strongPages.map(p => p.platform.id));

      const isMultiMode = (this.selectedPlatformId === 'auto' || this.selectedPlatformId === 'multi');
      const selectedMismatchCount = (this.selectedPlatformId && !isMultiMode)
        ? strongPages.filter(p => p.platform.id !== this.selectedPlatformId).length
        : 0;
      // If user selected a specific platform, only divert to organizer if genuinely mixed across multiple platforms with significant count (> 2 mismatch pages and >= 25% of total)
      const shouldAutoOrganize = isMultiMode || (!this.selectedPlatformId && detectedPlats.size > 1) || (detectedPlats.size > 1 && selectedMismatchCount > 2 && selectedMismatchCount >= strongPages.length * 0.25);

      if (shouldAutoOrganize && ShipCropApp.isMultiPlatformAllowedUser()) {
        if (this.loadedPdfFiles && this.loadedPdfFiles.length > 0) {
          await this.runMultiPlatformOrganizer(this.loadedPdfFiles);
          return;
        }
      }

      if (!bypassMismatch && this.selectedPlatformId && this.selectedPlatformId !== 'auto' && this.selectedPlatformId !== 'multi') {
        if (strongPages.length > 0) {
          const mismatchPages = strongPages.filter(p => p.platform.id !== this.selectedPlatformId);
          if (mismatchPages.length === strongPages.length) {
            // ALL strongly-detected pages are a different platform
            const detectedPlatId = mismatchPages[0].platform.id;
            const detectedNames = [...new Set(mismatchPages.map(p => PLAT_FRIENDLY[p.platform.id] || p.platform.name || p.platform.id))];
            const expectedName = PLAT_FRIENDLY[this.selectedPlatformId] || this.selectedPlatformId;
            const detectedTitle = detectedNames.join(' / ');

            const cachedFiles = (this.loadedPdfFiles && this.loadedPdfFiles.length > 0) ? [...this.loadedPdfFiles] : null;

            this.showError(
              `<strong>Platform Mismatch:</strong> You selected <strong>${expectedName}</strong>, ` +
              `but this PDF appears to be a <strong>${detectedTitle}</strong> file.<br>` +
              (cachedFiles ? (
                `<div style="margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap;">` +
                `<button type="button" class="btn-mismatch-switch" style="background: #2563eb; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 600; font-size: 13px; cursor: pointer;">⚡ Switch to ${detectedTitle} & Crop</button>` +
                `<button type="button" class="btn-mismatch-force" style="background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; padding: 7px 14px; border-radius: 6px; font-weight: 600; font-size: 13px; cursor: pointer;">✂️ Crop as ${expectedName} Anyway</button>` +
                `</div>`
              ) : `Please switch to the correct platform tab before uploading, or upload the correct PDF.`)
            );

            if (cachedFiles && this.errorMessage) {
              const btnSwitch = this.errorMessage.querySelector('.btn-mismatch-switch');
              const btnForce = this.errorMessage.querySelector('.btn-mismatch-force');
              if (btnSwitch) {
                btnSwitch.addEventListener('click', () => {
                  this.clearError();
                  this.selectPlatform(detectedPlatId, true);
                  this.handleFileSelect(cachedFiles);
                });
              }
              if (btnForce) {
                btnForce.addEventListener('click', () => {
                  this.clearError();
                  // Re-run with user's selected platform enforced
                  this.finalizeProcessedPages(allPagesData.map(p => {
                    const forcedPlat = platformManager.get(this.selectedPlatformId) || p.platform;
                    return { ...p, platform: forcedPlat };
                  }), false, failedFiles, /* bypassMismatch */ true);
                });
              }
            }

            this.progressSection.classList.add('hidden');
            this.progressSection.style.display = 'none';
            this.uploadSection.classList.remove('hidden');
            this.uploadSection.style.display = 'block';
            this.allRawPagesData = [];
            this.cleanupProcessingState();
            return;
          }
          // Partial mismatch → filter to only matching pages, warn but continue
          if (mismatchPages.length > 0) {
            const detectedNames = [...new Set(mismatchPages.map(p => PLAT_FRIENDLY[p.platform.id] || p.platform.id))];
            const expectedName = PLAT_FRIENDLY[this.selectedPlatformId] || this.selectedPlatformId;
            const keptCount = strongPages.length - mismatchPages.length;
            this.showError(
              `<strong>Partial Platform Mismatch:</strong> ${mismatchPages.length} page(s) detected as ` +
              `<strong>${detectedNames.join(' / ')}</strong> were removed. ` +
              `Processing ${keptCount} matching <strong>${expectedName}</strong> page(s) only.`,
              'warning'
            );
            allPagesData = allPagesData.filter(p => !p.platform?.id || GENERIC_IDS.has(p.platform.id) || p.platform.id === this.selectedPlatformId);
          }
        }
      }

      // If all detected pages belong to a single platform, sync active tab UI highlight
      const allPlatIds = new Set(allPagesData.map(p => p.platform?.id).filter(Boolean));
      if (allPlatIds.size === 1) {
        const singlePlatId = [...allPlatIds][0];
        if (singlePlatId && singlePlatId !== 'thermal_4x6' && singlePlatId !== 'generic_top') {
          this.selectPlatform(singlePlatId, false);
        }
      }

      // Auto-Sorting (Courier & Product)
      const isSortCourier = this.optSortCourier ? this.optSortCourier.checked : (localStorage.getItem("shipcrop_opt_sort_courier") === "true");
      const isSortProduct = this.optSortProduct ? this.optSortProduct.checked : (localStorage.getItem("shipcrop_opt_sort_product") === "true");
      if (isSortCourier || isSortProduct) {
        allPagesData.sort((a, b) => {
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
          return (a.globalIndex || 0) - (b.globalIndex || 0);
        });
      }

      // Re-index page numbers
      allPagesData.forEach((page, idx) => {
        page.pageNum = idx + 1;
      });

      this.pagesData = allPagesData;
      this.pageCount = allPagesData.length;

      // Safe-space fallback check across batch
      const skippedCount = allPagesData.filter(p => p.box?.skuPlacementWarning || p.skuPlacementWarning).length;
      if (skippedCount > 0 && window.ShipCropAnimations && typeof window.ShipCropAnimations.showToast === 'function') {
        const toastMsg = skippedCount === 1 
          ? 'SKU not added – No safe blank space available.' 
          : `${skippedCount} labels: SKU not added – No safe blank space available.`;
        window.ShipCropAnimations.showToast(toastMsg, 'warning');
      }

      this.updateProgress(4, 96, `Cropping ${this.pageCount} shipping labels (${this.selectedPlatformId.toUpperCase()})...`, 'Formatting thermal vector output');
      await new Promise(r => setTimeout(r, 40));

      const elapsedSec = this.getElapsedSeconds();
      this.updateProgress(5, 100, `Ready! ${this.pageCount} labels processed in ${elapsedSec}s`, 'All labels validated and ready to print');
      this.stopProcessingTimer();
      await new Promise(r => setTimeout(r, 40));

      // Non-blocking real-time telemetry ping to Hostinger API
      try {
        const speedMs = Math.round(parseFloat(elapsedSec) * 1000) || 750;
        fetch('/api/telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tool: this.selectedPlatformId || 'shipping-cropper',
            count: this.pageCount || 1,
            speedMs: speedMs
          })
        }).catch(() => {});
      } catch (e) {}

      if (failedFiles && failedFiles.length > 0) {
        this.showError(
          `<strong>Batch Notice:</strong> ${this.pageCount} label(s) were successfully processed in ${elapsedSec}s.<br>` +
          `Note: ${failedFiles.length} file(s) were skipped due to formatting or password protection (${failedFiles.map(f => f.name).join(', ')}).`,
          'warning'
        );
      }

      if (this.uncertainPlatformBar) {
        this.uncertainPlatformBar.classList.add('hidden');
        this.uncertainPlatformBar.style.display = 'none';
      }

      // Show preview
      if (isRestore) {
        try {
          const stateStr = localStorage.getItem('shipcrop_layout_state');
          if (stateStr) {
             const state = JSON.parse(stateStr);
             this.pagesData.forEach((p, i) => {
                if (state[i]) {
                   p.box = state[i].box;
                   p.rotation = state[i].rotation;
                   if (state[i].platformId) {
                      const plat = platformManager.get(state[i].platformId);
                      if (plat) p.platform = plat;
                   }
                }
             });
          }
        } catch(e) {}
      } else {
        if (window.saveLayoutState) window.saveLayoutState(this.pagesData);
      }
      this.showPreview(isRestore);
      try { this.refreshInvoiceButton(); } catch (e) {}

      // Direct Download (Only if user explicitly checked the box)
      const isDirectDownload = Boolean(this.optDirectDownload && this.optDirectDownload.checked);
      if (isDirectDownload) {
        await this.downloadCroppedPDF();
        if (this.autoDownloadSuccessBanner) {
          this.autoDownloadSuccessBanner.classList.remove('hidden');
          if (this.autoDownloadText) {
            this.autoDownloadText.textContent = `${this.pageCount} shipping label(s) cropped and downloaded automatically!`;
          }
        }
      }

      // Anonymous aggregate telemetry
      this.sendAnonymousTelemetry();
    } catch (err) {
      this.showError(err.message || 'Error completing label processing.');
      this.cleanupProcessingState();
    }
  }

  showPreview(isRestore = false) {
    this.uploadSection.classList.add('hidden');
    this.uploadSection.style.display = 'none';
    this.progressSection.classList.add('hidden');
    this.progressSection.style.display = 'none';
    this.previewSection.classList.remove('hidden');
    this.previewSection.style.display = 'block';
    localStorage.setItem('shipcrop_active_section', 'preview');

    if (isRestore) {
      const savedPage = parseInt(localStorage.getItem("shipcrop_current_page_index"), 10);
      this.currentPageIndex = (!isNaN(savedPage) && savedPage >= 0 && savedPage < this.pageCount) ? savedPage : 0;
    } else {
      this.currentPageIndex = 0;
      localStorage.setItem("shipcrop_current_page_index", "0");
    }
    this.setupBatchThumbnails();

    // Initialize CropperUI
    if (!this.cropperUI) {
      this.cropperUI = new CropperUI(this.cropperMount, (newBox, newRotation) => {
        const cur = this.pagesData[this.currentPageIndex];
        if (cur) {
          cur.box = newBox;
          cur.rotation = newRotation;
          this.updateCroppedPreviewImage();
          this.updateDimensionsReadout();
            if (window.saveLayoutState) window.saveLayoutState(this.pagesData);
        }
      });
    }

    this.loadCurrentPageIntoUI();
    const activeTab = isRestore ? (localStorage.getItem('shipcrop_active_tab') || 'preview') : 'preview';
    this.setMode(activeTab);

    // Lazily background-render remaining page canvases without blocking UI
    this.scheduleBackgroundCanvasRendering();

    if (!isRestore) {
      setTimeout(() => {
        this.scrollToWorkspace();
      }, 60);
    }
  }

  scrollToWorkspace() {
    const target = this.previewSection || document.getElementById('cropperWorkspace');
    if (target) {
      const headerOffset = 90;
      const elementPosition = target.getBoundingClientRect().top + window.pageYOffset;
      const offsetPosition = Math.max(0, elementPosition - headerOffset);
      window.scrollTo({
        top: offsetPosition,
        behavior: 'smooth'
      });
    }
  }

  setupBatchThumbnails() {
    if (this.pageCount > 1) {
      this.batchNav.classList.remove('hidden');
      this.batchThumbnails.innerHTML = '';

      this.pagesData.forEach((page, idx) => {
        const thumbBtn = document.createElement('button');
        thumbBtn.className = `batch-thumb-item ${idx === 0 ? 'active' : ''}`;
        const courierRaw = (page.platform?.id === 'healthmug' && page.box?.courier)
          ? page.box.courier
          : (page.courier || (page.platform ? page.platform.name : 'Label'));
        const courierShort = (courierRaw === 'Amazon Shipping' || courierRaw === 'Amazon ATS')
          ? 'Amazon'
          : (courierRaw === 'Standard Courier' ? 'Standard' : courierRaw);
        thumbBtn.innerHTML = `
          <span class="thumb-img-wrap"><img class="thumb-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Page ${page.pageNum} label photo"></span>
          <span class="thumb-label">Page ${page.pageNum}</span>
          <span class="thumb-badge">${courierShort}</span>
        `;
        thumbBtn.addEventListener('click', () => this.switchPage(idx));
        this.batchThumbnails.appendChild(thumbBtn);
      });
      this.fillBatchThumbs();
    } else {
      this.batchNav.classList.add('hidden');
    }
  }

  // Har page ke thumbnail mein usi page ke label ki chhoti asli photo —
  // taaki ek nazar mein pehchana jaye kaunsi page kis courier ki hai.
  makeThumbDataUrl(page) {
    try {
      if (!page || !page.canvas || !page.box) return '';
      const src = pdfEngine.constructor.getCroppedCanvas(page.canvas, page.box, page.rotation, page.platform);
      if (!src || !src.width || !src.height) return '';
      const maxW = 168;
      const scale = Math.min(1, maxW / src.width);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(src.width * scale));
      c.height = Math.max(1, Math.round(src.height * scale));
      const x = c.getContext('2d');
      x.fillStyle = '#ffffff';
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(src, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.72);
    } catch (e) { return ''; }
  }

  fillBatchThumbs(retry) {
    if (!this.batchThumbnails || !this.pagesData) return;
    const imgs = this.batchThumbnails.querySelectorAll('.batch-thumb-item .thumb-img');
    if (!imgs.length) return;
    let idx = 0;
    const step = async () => {
      const end = Math.min(this.pagesData.length, idx + 4);
      for (; idx < end; idx++) {
        const page = this.pagesData[idx];
        const img = imgs[idx];
        if (!img || !page) continue;
        if (!page._thumbUrl && page.canvas) page._thumbUrl = this.makeThumbDataUrl(page);
        if (!page._thumbUrl && typeof page.thumbLoader === 'function') {
          // Low-res thumbnail render, canvas released right away —
          // full-size canvas is NOT kept for every page (large batch).
          try {
            const tc = await page.thumbLoader();
            const keep = page.canvas;
            page.canvas = tc;
            page._thumbUrl = this.makeThumbDataUrl(page);
            page.canvas = keep;
            try { tc.width = 0; tc.height = 0; } catch (e) {}
          } catch (e) {}
        }
        if (page._thumbUrl) img.src = page._thumbUrl;
      }
      if (idx < this.pagesData.length) setTimeout(step, 30);
    };
    setTimeout(step, 50);
  }

  reSortPages() {
    if (this.allRawPagesData && this.allRawPagesData.length > 0) {
      this.pagesData = this.filterPagesByCourier(this.allRawPagesData, this.selectedCourier);
      this.pageCount = this.pagesData.length;
    }
    if (!this.pagesData || this.pagesData.length === 0) return;
    const isSortCourier = this.optSortCourier ? this.optSortCourier.checked : (localStorage.getItem("shipcrop_opt_sort_courier") === "true");
    const isSortProduct = this.optSortProduct ? this.optSortProduct.checked : (localStorage.getItem("shipcrop_opt_sort_product") === "true");

    this.pagesData.sort((a, b) => {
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
      return (a.globalIndex || 0) - (b.globalIndex || 0);
    });

    this.pagesData.forEach((page, idx) => {
      page.pageNum = idx + 1;
    });

    this.currentPageIndex = 0;
    this.setupBatchThumbnails();
    this.loadCurrentPageIntoUI();
  }

  async loadCurrentPageIntoUI() {
    const cur = this.pagesData[this.currentPageIndex];
    if (!cur) return;

    if (!cur.canvas && typeof cur.canvasLoader === 'function') {
      await this.ensurePageCanvas(cur);
    }

    // Update Platform badge
    const platName = cur.platform ? cur.platform.name : 'Platform Unselected';
    this.badgePlatform.textContent = platName;

    // Update Courier badge
    if (this.badgeCourierSummary) {
      const isAmazon = (cur.platform?.id === 'amazon') || (cur.courier && cur.courier.toLowerCase().includes('amazon'));
      const effCourier = isAmazon ? 'Amazon Shipping' : (cur.courier || 'Standard Courier');
      cur.courier = effCourier;
      this.badgeCourierSummary.textContent = effCourier;
      this.badgeCourierSummary.className = 'badge-courier';
      const c = effCourier.toLowerCase();
      if (c.includes('ekart')) this.badgeCourierSummary.classList.add('badge-courier-ekart');
      else if (c.includes('amazon')) this.badgeCourierSummary.classList.add('badge-courier-amazon');
      else if (c.includes('delhivery')) this.badgeCourierSummary.classList.add('badge-courier-delhivery');
      else if (c.includes('shadowfax')) this.badgeCourierSummary.classList.add('badge-courier-shadowfax');
      else if (c.includes('xpressbees')) this.badgeCourierSummary.classList.add('badge-courier-xpressbees');
    }

    this.updateCourierFilterUI();

    // Update metadata readout strip
    const elMetaFile = document.getElementById('metaFileName');
    if (elMetaFile) elMetaFile.textContent = cur.sourceFileName || '-';

    const elMetaOrder = document.getElementById('metaOrderId');
    if (elMetaOrder) elMetaOrder.textContent = cur.orderId || '-';

    const elMetaAwb = document.getElementById('metaAwb');
    if (elMetaAwb) elMetaAwb.textContent = cur.awb || '-';

    const elMetaSku = document.getElementById('metaSku');
    let warningEl = document.getElementById('skuSafeSpaceWarning');
    if (!warningEl && this.croppedPreviewContainer) {
      warningEl = document.createElement('div');
      warningEl.id = 'skuSafeSpaceWarning';
      warningEl.className = 'sku-safe-space-warning hidden';
      warningEl.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg><span>SKU not added – No safe blank space available.</span>`;
      this.croppedPreviewContainer.parentNode.insertBefore(warningEl, this.croppedPreviewContainer);
    }

    if (cur.box?.skuPlacementWarning || cur.skuPlacementWarning) {
      const warnMsg = cur.box?.skuPlacementWarning || cur.skuPlacementWarning;
      if (warningEl) {
        const textSpan = warningEl.querySelector('span');
        if (textSpan) textSpan.textContent = warnMsg;
        warningEl.classList.remove('hidden');
        warningEl.style.display = 'inline-flex';
      }
      if (elMetaSku) {
        elMetaSku.innerHTML = `<span class="sku-warn-tag" title="${warnMsg}">⚠️ Skipped (No safe space)</span>`;
      }
    } else {
      if (warningEl) {
        warningEl.classList.add('hidden');
        warningEl.style.display = 'none';
      }
      if (elMetaSku) elMetaSku.textContent = cur.sku || '-';
    }

    const elMetaQty = document.getElementById('metaQty');
    if (elMetaQty) elMetaQty.textContent = cur.quantity || 1;

    const elMetaCourier = document.getElementById('metaCourier');
    if (elMetaCourier) elMetaCourier.textContent = cur.courier || '-';

    // Update page metadata
    if (this.previewPageCount) {
      this.previewPageCount.textContent = this.pageCount === 1 ? '1 Page' : `Page ${cur.pageNum} of ${this.pageCount}`;
    }

    // Update dimensions readout
    this.updateDimensionsReadout();

    // Update pagination controls
    this.pageIndicator.textContent = `Page ${cur.pageNum} of ${this.pageCount}`;
    this.prevPageBtn.disabled = this.currentPageIndex === 0;
    this.nextPageBtn.disabled = this.currentPageIndex === this.pageCount - 1;

    // Update thumbnail active state
    const thumbs = this.batchThumbnails.querySelectorAll('.batch-thumb-item');
    thumbs.forEach((th, idx) => {
      th.classList.toggle('active', idx === this.currentPageIndex);
    });

    // Load canvas into interactive cropper
    if (this.cropperUI) {
      this.cropperUI.loadPage(cur.canvas, cur.box, cur.rotation);
    }

    // Update clean cropped image
    this.updateCroppedPreviewImage();

    // SKU Editor (manual, optional) — refresh for the current page
    this.renderSkuEditor();
  }

    updateDimensionsReadout() {
    const cur = this.pagesData[this.currentPageIndex];
    if (!cur) return;

    const origW = cur.originalWidth || 595.28;
    const origH = cur.originalHeight || 841.89;
    const origWmm = Math.round((origW / 72) * 25.4);
    const origHmm = Math.round((origH / 72) * 25.4);

    if (this.previewOriginalSize) {
      this.previewOriginalSize.textContent = 'Original: ' + origWmm + ' × ' + origHmm + ' mm';
    }

    const cropWmm = Math.round(cur.box.width * origWmm);
    const cropHmm = Math.round(cur.box.height * origHmm);
    if (this.previewCroppedSize) {
      const isAuto = cur.platform?.outputSize === 'auto' || (!cur.platform?.customWidth && !cur.platform?.customHeight);
      if (isAuto) {
        const platName = cur.platform?.name || 'Auto-Fit';
        this.previewCroppedSize.textContent = `Cropped: ${cropWmm} × ${cropHmm} mm (${platName})`;
      } else if (cur.box?.forceAutoFit === true && cur.box?.targetSize) {
        // Small Cropped Label: upar asli chhota size hi dikhe, 115 × 163 nahi
        this.previewCroppedSize.textContent = `Cropped: ${cur.box.targetSize} (${cur.platform?.name || 'Healthmug'} Small)`;
      } else if (cur.platform?.customWidth && cur.platform?.customHeight) {
        const u = cur.platform.unit || 'mm';
        this.previewCroppedSize.textContent = `Cropped: ${cur.platform.customWidth} × ${cur.platform.customHeight} ${u} (${cur.platform.name || 'Custom'})`;
      } else {
        this.previewCroppedSize.textContent = `Cropped: ${cropWmm} × ${cropHmm} mm`;
      }
    }
  }

  updateCroppedPreviewImage() {
    const cur = this.pagesData[this.currentPageIndex];
    if (!cur) return;
    this.ensureStageArrows();

    const croppedCanvas = pdfEngine.constructor.getCroppedCanvas(cur.canvas, cur.box, cur.rotation, cur.platform);
    this.croppedPreviewImg.src = croppedCanvas.toDataURL('image/png', 1.0);

    // Isi page ka thumbnail bhi isi render se taza kar do (SKU Apply ke baad bhi photo sahi rahe)
    try {
      const tImg = this.batchThumbnails ? this.batchThumbnails.querySelectorAll('.batch-thumb-item .thumb-img')[this.currentPageIndex] : null;
      if (tImg && croppedCanvas.width) {
        const tScale = Math.min(1, 168 / croppedCanvas.width);
        const tc = document.createElement('canvas');
        tc.width = Math.max(1, Math.round(croppedCanvas.width * tScale));
        tc.height = Math.max(1, Math.round(croppedCanvas.height * tScale));
        const tx = tc.getContext('2d');
        tx.fillStyle = '#ffffff';
        tx.fillRect(0, 0, tc.width, tc.height);
        tx.drawImage(croppedCanvas, 0, 0, tc.width, tc.height);
        cur._thumbUrl = tc.toDataURL('image/jpeg', 0.72);
        tImg.src = cur._thumbUrl;
      }
    } catch (e) {}

    const isMeesho = (cur.platform?.id === 'meesho' || (cur.courier && cur.box?.targetSize === '210 × 120 mm'));
    const isHealthmug = (cur.platform?.id === 'healthmug');
    const isAmazon = (cur.platform?.id === 'amazon' || cur.box?.targetSize === '100 × 150 mm' || (cur.courier && cur.courier.toLowerCase().includes('amazon')));

    this.croppedPreviewImg.classList.remove('preview-mode-meesho', 'preview-mode-healthmug', 'preview-mode-amazon');
    this.croppedPreviewContainer.classList.remove('preview-mode-meesho', 'preview-mode-healthmug', 'preview-mode-amazon');

    if (isMeesho) {
      this.croppedPreviewImg.classList.add('preview-mode-meesho');
      this.croppedPreviewContainer.classList.add('preview-mode-meesho');
    } else if (isHealthmug) {
      this.croppedPreviewImg.classList.add('preview-mode-healthmug');
      this.croppedPreviewContainer.classList.add('preview-mode-healthmug');
    } else if (isAmazon) {
      this.croppedPreviewImg.classList.add('preview-mode-amazon');
      this.croppedPreviewContainer.classList.add('preview-mode-amazon');
    }
  }

  async switchPage(index) {
    if (index < 0 || index >= this.pageCount) return;
    this.currentPageIndex = index;
    localStorage.setItem("shipcrop_current_page_index", String(index));
    await this.loadCurrentPageIntoUI();
  }

  setMode(mode) {
    localStorage.setItem('shipcrop_active_tab', mode);
    if (mode === 'preview') {
      this.isAdjustMode = false;
      this.tabCropped.classList.add('active');
      this.tabAdjust.classList.remove('active');
      this.croppedPreviewContainer.classList.remove('hidden');
      this.croppedPreviewContainer.style.display = 'block';
      this.cropperMount.classList.add('hidden');
      this.cropperMount.style.display = 'none';
      this.adjustControls.classList.add('hidden');
      this.adjustControls.style.display = 'none';
    } else {
      this.isAdjustMode = true;
      this.tabCropped.classList.remove('active');
      this.tabAdjust.classList.add('active');
      this.croppedPreviewContainer.classList.add('hidden');
      this.croppedPreviewContainer.style.display = 'none';
      this.cropperMount.classList.remove('hidden');
      this.cropperMount.style.display = 'block';
      this.adjustControls.classList.remove('hidden');
      this.adjustControls.style.display = 'flex';
      this.cropperUI.renderOverlay();
    }
    this.refreshStageArrows();
  }

  async applyPlatformToAll(platformId) {
    const isAuto = (!platformId || platformId === 'auto');
    for (const page of this.pagesData) {
      const detectResult = await LabelDetector.detect({
        canvas: page.canvas,
        textContent: page.textContent,
        originalWidth: page.originalWidth,
        originalHeight: page.originalHeight,
        viewport: page.viewport
      }, isAuto ? 'auto' : platformId, !isAuto);
      page.box = detectResult.box;
      page.platform = detectResult.platform;
      page.courier = detectResult.courier || page.courier;
      page.sku = detectResult.sku || page.sku;
      page.reason = detectResult.reason;
      page.confidence = detectResult.confidence;
    }

    this.loadCurrentPageIntoUI();
    this.renderBatchThumbnails();
  }

  applyCurrentCropToAllPages() {
    const cur = this.pagesData[this.currentPageIndex];
    if (!cur) return;

    this.pagesData.forEach(page => {
      page.box = { ...cur.box };
      page.rotation = cur.rotation;
      page.platform = cur.platform;
    });

    const origText = this.btnApplyToAll.textContent;
    this.btnApplyToAll.textContent = `✓ Applied to all ${this.pageCount} pages!`;
    if (window.saveLayoutState) window.saveLayoutState(this.pagesData);
    setTimeout(() => {
      this.btnApplyToAll.textContent = origText;
    }, 2000);
  }

  // ===== SKU Editor (Manual, Optional) — added 2026-12-09 on Ship's request =====
  // Lets the seller manually fix the SKU name / quantity that ShipCrop
  // auto-fills on Healthmug + Amazon ATS labels, per page, before download.
  getPageSkuOverlay(page) {
    if (!page) return null;
    return (page.box && page.box.overlayText) || page.overlayText || null;
  }

  getPageSkuEntries(page) {
    const ov = this.getPageSkuOverlay(page);
    if (!ov) return null;
    const cleanSku = (sku, name) => {
      const s = (sku || '').toString().trim();
      // Amazon par purana data SKU mein poora naam rakh deta tha —
      // editor mein woh SKU nahi, naam hi hai, isliye SKU khali dikhao.
      if (ov.type === 'amazon_sku' && name && s.toLowerCase() === name.trim().toLowerCase()) return '';
      return s;
    };
    if (Array.isArray(ov.entries) && ov.entries.length > 0) {
      return ov.entries.map(e => ({
        sku: cleanSku(e.shortSku || e.sku || '', e.productName || ''),
        qty: (e.qty == null || e.qty === '') ? '1' : e.qty.toString(),
        productName: (e.productName || '').toString(),
        overlayType: ov.type || ''
      }));
    }
    if (ov.sku || ov.productName || (ov.entries && ov.entries.length > 0)) {
      return [{ sku: cleanSku(ov.sku || '', ov.productName || ''), qty: (ov.qty == null || ov.qty === '') ? '1' : ov.qty.toString(), productName: (ov.productName || '').toString(), overlayType: ov.type || '' }];
    }
    // Amazon par khali overlay ho to bhi ek khali editable row do —
    // seller ko Product Name/SKU type karne ka option turant dikhna
    // chahiye, sirf "+ Add SKU" button nahi.
    if (ov.type === 'amazon_sku') {
      return [{ sku: '', qty: '1', productName: '', overlayType: 'amazon_sku' }];
    }
    return [];
  }

  // Amazon page par overlay hi na ho (purana crop raasta / safe-space
  // skip) to editor ke liye standard slot par khali overlay banao —
  // carrier routing box ke upar wali khali patti (label ke neeche se
  // lagbhag 16% upar), preview aur download dono mein wahi jagah.
  createAmazonSkuOverlay(page) {
    const box = (page && page.box) || {};
    const pw = page.originalWidth || box.pageWidth || 595.28;
    const ph = page.originalHeight || box.pageHeight || 841.89;
    const bx = (typeof box.x === 'number' ? box.x : 0) * pw;
    const bw = (typeof box.width === 'number' && box.width > 0 ? box.width : 1) * pw;
    const boxTopPt = ph - (typeof box.y === 'number' ? box.y : 0) * ph;
    const boxBottomPt = ph - ((typeof box.y === 'number' ? box.y : 0) + (typeof box.height === 'number' && box.height > 0 ? box.height : 1)) * ph;
    const labelH = Math.max(60, boxTopPt - boxBottomPt);
    const boxH = 30.0;
    return {
      type: 'amazon_sku',
      x: bx + 15.0,
      y: Math.min(boxTopPt - boxH - 4.0, boxBottomPt + labelH * 0.16),
      boxW: Math.max(200.0, Math.min(520.0, bw - 30.0)),
      boxH,
      entries: [],
      sku: '',
      productName: '',
      qty: 1
    };
  }

  // Workspace side-rail layout (Ship, 2026-12-09): the label preview used
  // to sit in the middle of a wide grey box with blank space on both sides
  // and all the buttons far below. Now the workspace is two columns —
  // preview on the LEFT, a side rail on the RIGHT holding the SKU Editor
  // and all action buttons — compact and functional, on every page that
  // uses this workspace. On narrow screens the rail stacks below.
  buildWorkspaceRail() {
    if (document.getElementById('workspaceMainRow')) return;
    const stage = document.querySelector('.preview-stage-area');
    const section = document.getElementById('previewSection');
    if (!stage || !section || !stage.parentNode) return;
    if (!document.getElementById('workspaceRailStyles')) {
      const st = document.createElement('style');
      st.id = 'workspaceRailStyles';
      st.textContent = [
        '#workspaceMainRow{display:flex;gap:16px;align-items:flex-start;}',
        '#workspaceMainRow .preview-stage-area{flex:1 1 auto;min-width:0;margin-bottom:0;max-height:min(740px,calc(100vh - 150px));position:relative;}',
        '#workspaceMainRow .cropped-preview-img{max-height:min(690px,calc(100vh - 185px));max-width:min(100%,560px);}',
        '#workspaceRail{flex:0 0 320px;display:flex;flex-direction:column;gap:12px;min-width:0;}',
        '#workspaceRail .sku-ed-section{position:static;max-width:none;width:100%;margin:0;}',
        '#workspaceRail .preview-action-footer{display:flex !important;flex-direction:column !important;align-items:stretch !important;gap:10px;margin:0;padding:12px;background:#fff;border:1.5px solid #e2e8f0;border-radius:10px;position:static !important;}',
        '#workspaceRail .preview-action-footer .action-left,#workspaceRail .preview-action-footer .action-right{display:flex !important;flex-direction:column !important;gap:8px;align-items:stretch !important;}',
        '#workspaceRail .preview-action-footer button{width:100% !important;justify-content:center;}',
        '.stage-arrow{position:absolute;top:50%;transform:translateY(-50%);z-index:40;width:42px;height:42px;border-radius:50%;border:1.5px solid #cbd5e1;background:#fff;color:#1d4ed8;font-size:24px;font-weight:700;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(15,23,42,.18);padding:0;}',
        '.stage-arrow:hover{background:#eff6ff;}',
        '.stage-arrow-prev{left:10px;}',
        '.stage-arrow-next{right:10px;}',
        '.stage-arrow.disabled{opacity:.32;pointer-events:none;}',
        '@media (max-width:1024px){#workspaceMainRow{flex-direction:column;}#workspaceRail{flex:1 1 auto;width:100%;}#workspaceMainRow .preview-stage-area{width:100%;}}',
        '@media (max-width:768px){#workspaceMainRow .preview-stage-area{max-height:none !important;height:auto !important;min-height:0 !important;overflow:visible !important;}#workspaceMainRow .cropped-preview-box{height:auto !important;max-height:none !important;}#workspaceMainRow .cropped-preview-img{width:100% !important;height:auto !important;max-width:100% !important;max-height:none !important;}.stage-arrow{width:38px;height:38px;font-size:21px;}.stage-arrow-prev{left:6px;}.stage-arrow-next{right:6px;}}'
      ].join('\n');
      document.head.appendChild(st);
    }
    const row = document.createElement('div');
    row.id = 'workspaceMainRow';
    stage.parentNode.insertBefore(row, stage);
    row.appendChild(stage);
    const rail = document.createElement('div');
    rail.id = 'workspaceRail';
    row.appendChild(rail);
    const footer = section.querySelector('.preview-action-footer');
    if (footer) rail.appendChild(footer);
    this.ensureStageArrows();
  }

  // Preview ke dono side bade arrow button — bina scroll kiye page badlo
  // (Ship, 2026-12-09: laptop aur mobile dono par, preview ke side mein)
  ensureStageArrows() {
    const stage = document.querySelector('.preview-stage-area');
    if (!stage) return;
    if (!stage.querySelector('.stage-arrow-prev')) {
      const prev = document.createElement('button');
      prev.type = 'button';
      prev.className = 'stage-arrow stage-arrow-prev';
      prev.setAttribute('aria-label', 'Previous page');
      prev.title = 'Previous page';
      prev.textContent = '‹';
      prev.addEventListener('click', () => { if (this.currentPageIndex > 0) this.switchPage(this.currentPageIndex - 1); });
      stage.appendChild(prev);
    }
    if (!stage.querySelector('.stage-arrow-next')) {
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'stage-arrow stage-arrow-next';
      next.setAttribute('aria-label', 'Next page');
      next.title = 'Next page';
      next.textContent = '›';
      next.addEventListener('click', () => { if (this.currentPageIndex < this.pageCount - 1) this.switchPage(this.currentPageIndex + 1); });
      stage.appendChild(next);
    }
    this.refreshStageArrows();
  }

  refreshStageArrows() {
    const stage = document.querySelector('.preview-stage-area');
    if (!stage) return;
    const prev = stage.querySelector('.stage-arrow-prev');
    const next = stage.querySelector('.stage-arrow-next');
    if (!prev || !next) return;
    const multi = (this.pageCount || 1) > 1 && !this.isAdjustMode;
    prev.style.display = multi ? 'flex' : 'none';
    next.style.display = multi ? 'flex' : 'none';
    prev.classList.toggle('disabled', this.currentPageIndex <= 0);
    next.classList.toggle('disabled', this.currentPageIndex >= (this.pageCount || 1) - 1);
  }

  ensureSkuEditor() {
    let sec = document.getElementById('skuEditorSection');
    if (sec) return sec;
    const previewBox = document.getElementById('croppedPreviewContainer');
    if (!previewBox) return null;
    // Prefer the side rail (editor goes at the top of the rail); fall back
    // to a strip above the stage when the rail could not be built.
    this.buildWorkspaceRail();
    const rail = document.getElementById('workspaceRail');
    const anchor = rail || previewBox.closest('.preview-stage-area') || previewBox;
    if (!anchor.parentNode && !rail) return null;
    if (!document.getElementById('skuEditorStyles')) {
      const st = document.createElement('style');
      st.id = 'skuEditorStyles';
      st.textContent = [
        '.sku-ed-section{border:1.5px solid #bfdbfe;background:#eff6ff;border-radius:8px;padding:8px 10px;margin:8px auto;width:100%;max-width:720px;box-sizing:border-box;position:sticky;top:88px;z-index:60;box-shadow:0 4px 14px rgba(15,23,42,0.10);}',
        '.sku-ed-head{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;}',
        '.sku-ed-title{font-weight:800;color:#0f172a;font-size:.85rem;}',
        '.sku-ed-page{font-size:.72rem;color:#1d4ed8;font-weight:700;}',
        '.sku-ed-hint{font-size:.72rem;color:#475569;margin-top:2px;}',
        '.sku-ed-main{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px;}',
        '.sku-ed-prodrow{flex:1 1 100%;display:flex;flex-direction:column;gap:3px;align-items:stretch;margin-bottom:2px;}',
        '.sku-ed-prodname{padding:6px 9px;border:1px dashed #cbd5e1;border-radius:6px;background:#f1f5f9;color:#334155;font-size:.8rem;line-height:1.4;word-break:break-word;white-space:normal;}',
        '.sku-ed-prodinput{width:100% !important;box-sizing:border-box;align-self:stretch;min-height:44px;}',
        '.sku-ed-row{display:flex;gap:6px;align-items:center;flex:1 1 100%;min-width:0;}',
        '.sku-ed-row label{font-size:.72rem;font-weight:700;color:#334155;white-space:nowrap;}',
        '.sku-ed-name{flex:1 1 auto;min-width:0;padding:7px 9px;border:1.5px solid #cbd5e1;border-radius:7px;font-size:.8rem;line-height:1.35;background:#fff;resize:none;overflow:hidden;font-family:inherit;word-break:break-word;}.sku-ed-prodrow label{text-align:left !important;align-self:flex-start;}.sku-ed-prodname{width:100%;box-sizing:border-box;text-align:left;}',
        '.sku-ed-qty{width:54px;flex:0 0 54px;padding:7px 6px;border:1.5px solid #cbd5e1;border-radius:7px;font-size:.8rem;background:#fff;text-align:center;}',
        '.sku-ed-remove{background:#fff;border:1.5px solid #fca5a5;color:#dc2626;width:28px;height:28px;border-radius:7px;font-weight:800;cursor:pointer;line-height:1;flex:0 0 auto;}',
        '.sku-ed-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}',
        '.sku-ed-apply{background:#2563eb;color:#fff;border:none;padding:7px 18px;border-radius:7px;font-weight:700;font-size:.82rem;cursor:pointer;min-height:34px;}',
        '.sku-ed-apply:hover{background:#1d4ed8;}',
        '.sku-ed-add{background:#fff;border:1.5px solid #2563eb;color:#2563eb;padding:6px 12px;border-radius:7px;font-weight:700;font-size:.78rem;cursor:pointer;min-height:34px;}',
        '.sku-ed-download{background:#16a34a;color:#fff;border:none;padding:7px 16px;border-radius:7px;font-weight:700;font-size:.82rem;cursor:pointer;min-height:34px;}',
        '.sku-ed-download:hover{background:#15803d;}',
        '.sku-ed-note{font-size:.8rem;color:#475569;margin-top:6px;line-height:1.5;}',
        '.sku-ed-success{color:#15803d;font-weight:700;font-size:.8rem;}',
        '@media (max-width:768px){.sku-ed-section{padding:8px;}.sku-ed-prodname{font-size:.78rem;}.sku-ed-name{font-size:14px;padding:8px 9px;}.sku-ed-qty{width:50px;flex:0 0 50px;font-size:14px;padding:8px 4px;}.sku-ed-remove{width:34px;height:34px;}.sku-ed-actions{flex:1 1 100%;}.sku-ed-apply,.sku-ed-add{min-height:40px;flex:1;}.sku-ed-success{flex:1 1 100%;}}'
      ].join('\n');
      document.head.appendChild(st);
    }
    sec = document.createElement('div');
    sec.id = 'skuEditorSection';
    sec.className = 'sku-ed-section';
    sec.style.display = 'none';
    if (rail) {
      rail.insertBefore(sec, rail.firstChild);
    } else {
      anchor.parentNode.insertBefore(sec, anchor);
    }
    return sec;
  }

  renderSkuEditor(feedback) {
    const sec = this.ensureSkuEditor();
    if (!sec) return;
    const page = (this.pagesData && this.pagesData.length > 0) ? this.pagesData[this.currentPageIndex] : null;
    if (!page) {
      sec.style.display = 'none';
      sec.innerHTML = '';
      this._skuDraft = null;
      this._skuDraftPage = -1;
      return;
    }
    const esc = (s) => (s == null ? '' : s.toString()).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const pageLabel = 'Page ' + (page.pageNum || (this.currentPageIndex + 1)) + (page.platform && page.platform.name ? ' — ' + page.platform.name : '');
    const headHtml =
      '<div class="sku-ed-head"><span class="sku-ed-title">✏️ SKU Editor <span style="font-weight:600;color:#64748b;font-size:.8rem;">(Optional — Manual)</span></span>' +
      '<span class="sku-ed-page">' + esc(pageLabel) + '</span></div>';

    let entries = this.getPageSkuEntries(page);
    const isAmazonPage = (page.platform && page.platform.id === 'amazon') ||
      this.selectedPlatformId === 'amazon' ||
      ((page.courier || '') + '').toLowerCase().includes('amazon');
    if (!entries && isAmazonPage) {
      // Amazon ATS label par overlay na mile tab bhi editor band nahi
      // hoga — product name missing hai to seller khud type karke
      // label par laga sakega. "Cannot be changed" wala block Amazon
      // par nahi lagega.
      entries = [{ sku: '', qty: '1', productName: '', overlayType: 'amazon_sku' }];
    }
    if (!entries) {
      sec.style.display = 'block';
      sec.innerHTML = headHtml +
        '<div class="sku-ed-note">ShipCrop does not add the SKU line on this page — the SKU is already printed on this label, so it cannot be changed here. This editor only works on pages where ShipCrop fills in the SKU line automatically (Healthmug / Amazon).</div>';
      this._skuDraft = null;
      this._skuDraftPage = this.currentPageIndex;
      return;
    }
    // Amazon par product name hi label par print hota hai, isliye wahan
    // naam bhi edit hoga. Healthmug par sirf SKU code print hota hai,
    // naam wahan sirf jaankari ke liye hai (purana rule waisa hi).
    const isAmazon = isAmazonPage || (entries[0] && entries[0].overlayType === 'amazon_sku') ||
      ((this.getPageSkuOverlay(page) || {}).type === 'amazon_sku');

    if (this._skuDraftPage !== this.currentPageIndex || !Array.isArray(this._skuDraft)) {
      this._skuDraft = entries.map(e => ({ sku: e.sku, qty: e.qty, productName: e.productName || '' }));
      this._skuDraftPage = this.currentPageIndex;
    }
    if (isAmazon && this._skuDraft.length === 0) {
      this._skuDraft = [{ sku: '', qty: '1', productName: '' }];
    }
    const draft = this._skuDraft;

    let rowsHtml = '';
    draft.forEach((e, i) => {
      if (isAmazon) {
        rowsHtml += '<div class="sku-ed-row sku-ed-prodrow">' +
          '<label>Product Name (printed on label)</label>' +
          '<textarea class="sku-ed-name sku-ed-prodinput" data-idx="' + i + '" rows="2" placeholder="Type product name" autocomplete="off">' + esc(e.productName || '') + '</textarea>' +
          '</div>';
      } else if (e.productName && e.productName.trim() && e.productName.trim().toLowerCase() !== (e.sku || '').trim().toLowerCase()) {
        rowsHtml += '<div class="sku-ed-row sku-ed-prodrow">' +
          '<label>Product Name</label>' +
          '<div class="sku-ed-prodname" title="For your information only — this will not be printed on the label">' + esc(e.productName) + '</div>' +
          '</div>';
      }
      rowsHtml +=
        '<div class="sku-ed-row" data-idx="' + i + '">' +
        '<label>SKU</label>' +
        '<textarea class="sku-ed-name" data-idx="' + i + '" rows="1" placeholder="Enter SKU code" autocomplete="off" title="' + esc(e.sku) + '">' + esc(e.sku) + '</textarea>' +
        '<label>Qty</label>' +
        '<input type="number" class="sku-ed-qty" data-idx="' + i + '" value="' + esc(e.qty) + '" min="1" step="1">' +
        '<button type="button" class="sku-ed-remove" data-idx="' + i + '" title="Remove this SKU">×</button>' +
        '</div>';
    });

    sec.style.display = 'block';
    sec.innerHTML = headHtml +
      (isAmazon
        ? '<div class="sku-ed-hint">Edit the <strong>product name</strong>, SKU code or quantity for this label, then press <strong>Apply</strong>. The product name will be printed on the label. Both the preview and the downloaded PDF will be updated.</div>'
        : '<div class="sku-ed-hint">If the SKU code or quantity on this page is wrong, correct it here and press <strong>Apply</strong>. Only the SKU code and quantity will be printed on the label, not the product name. Both the preview and the downloaded PDF will be updated. You can add up to 7 SKUs on one page.</div>') +
      '<div class="sku-ed-main">' + rowsHtml +
      '<div class="sku-ed-actions">' +
      '<button type="button" class="sku-ed-apply" id="skuEdApplyBtn">Apply</button>' +
      (draft.length < 7 ? '<button type="button" class="sku-ed-add" id="skuEdAddBtn">+ Add SKU</button>' : '') +
      (feedback === 'applied' ? '<span class="sku-ed-success">✓ Applied — the new SKU and quantity will now appear in both the preview and the downloaded PDF.</span>' : '') +
      (feedback === 'removed' ? '<span class="sku-ed-success">✓ The SKU line has been removed from this page.</span>' : '') +
      '</div></div>';

    sec.querySelectorAll('.sku-ed-name').forEach(inp => {
      const grow = () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, inp.classList.contains('sku-ed-prodinput') ? 120 : 76) + 'px'; };
      grow();
      inp.addEventListener('input', () => {
        if (inp.value.includes('\n')) inp.value = inp.value.replace(/\s*\n\s*/g, ' ');
        grow();
        const i = parseInt(inp.getAttribute('data-idx'), 10);
        if (this._skuDraft && this._skuDraft[i]) {
          if (inp.classList.contains('sku-ed-prodinput')) this._skuDraft[i].productName = inp.value;
          else this._skuDraft[i].sku = inp.value;
        }
      });
      inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); } });
    });
    sec.querySelectorAll('.sku-ed-qty').forEach(inp => {
      inp.addEventListener('input', () => {
        const i = parseInt(inp.getAttribute('data-idx'), 10);
        if (this._skuDraft && this._skuDraft[i]) this._skuDraft[i].qty = inp.value;
      });
    });
    sec.querySelectorAll('.sku-ed-remove').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = parseInt(btn.getAttribute('data-idx'), 10);
        if (this._skuDraft) {
          this._skuDraft.splice(i, 1);
          this.renderSkuEditor();
        }
      });
    });
    const addBtn = document.getElementById('skuEdAddBtn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        if (this._skuDraft && this._skuDraft.length < 7) {
          this._skuDraft.push({ sku: '', qty: '1', productName: '' });
          this.renderSkuEditor();
        }
      });
    }
    const applyBtn = document.getElementById('skuEdApplyBtn');
    if (applyBtn) {
      applyBtn.addEventListener('click', () => this.applySkuEditor());
    }
  }

  // The editor strip is sticky (Ship, 2026-12-09: no scrolling down to
  // download) — its Download button triggers the main Download flow.
  bindSkuDownload(sec) {
    const dlBtn = sec ? sec.querySelector('#skuEdDownloadBtn') : null;
    if (dlBtn) {
      dlBtn.addEventListener('click', () => this.triggerMainDownload());
    }
  }

  triggerMainDownload() {
    if (this.btnDownload) {
      this.btnDownload.click();
    } else if (typeof this.downloadCroppedPDF === 'function') {
      this.downloadCroppedPDF();
    }
  }

  // TASK 2: Settings panel mein Healthmug Label Format / SKU toggle
  // badalne par khule hue Healthmug pages ke box nayi setting se dobara
  // banao — user ko file phir se upload nahi karni padti
  refreshHealthmugFormat() {
    if (!this.pagesData || this.pagesData.length === 0) return;
    let updated = 0;
    this.pagesData.forEach(page => {
      const isHM = page.platform?.id === 'healthmug' || this.selectedPlatformId === 'healthmug';
      if (!isHM) return;
      const textItems = page.textContent?.items || [];
      if (!textItems.length) return;
      const pw = page.originalWidth || 595.28;
      const ph = page.originalHeight || 841.89;
      const pv = page.view || [0, 0, pw, ph];
      // SKU Editor se badli hui entries hi dobara bhejo taaki user ki
      // edit kho na jaye; entries na hon to detector khud extract karega
      let matched = [];
      const cur = page.box?.overlayText?.entries;
      if (cur && cur.length > 0) {
        matched = cur.map(e => ({
          sku: e.sku || e.shortSku || '',
          shortSku: e.shortSku || e.sku || '',
          qty: e.qty || '1',
          productName: e.productName || ''
        }));
      }
      const newBox = LabelDetector.cropHealthmug(textItems, pw, ph, pv, matched);
      page.box = newBox;
      if (page.detection) page.detection.box = newBox;
      updated++;
    });
    if (updated > 0) {
      // Preview dobara render karo (renderCurrentPage naam ka method
      // exist hi nahi karta — asal raasta switchPage hai)
      if (typeof this.switchPage === 'function') {
        try { this.switchPage(this.currentPageIndex || 0); } catch (e) {}
      }
      if (typeof this.renderBatchThumbnails === 'function') this.renderBatchThumbnails();
      if (typeof this.refreshInvoiceButton === 'function') this.refreshInvoiceButton();
    }
  }

  applySkuEditor() {
    const page = (this.pagesData && this.pagesData.length > 0) ? this.pagesData[this.currentPageIndex] : null;
    if (!page || !Array.isArray(this._skuDraft)) return;
    const newEntries = this._skuDraft
      .map(e => ({ sku: (e.sku || '').trim(), qty: (e.qty == null || ('' + e.qty).trim() === '') ? '1' : ('' + e.qty).trim(), productName: (e.productName || '').trim() }))
      // Amazon par sirf product name bhi kaafi hai (SKU khali ho sakta hai)
      .filter(e => e.sku.length > 0 || e.productName.length > 0)
      .map(e => {
        const o = { sku: e.sku, shortSku: e.sku, qty: e.qty };
        if (e.productName) o.productName = e.productName;
        return o;
      });

    if (newEntries.length === 0) {
      if (page.box) page.box.overlayText = null;
      page.overlayText = null;
      page.sku = '';
      page.quantity = 1;
    } else {
      let ov = this.getPageSkuOverlay(page);
      if (!ov) {
        // Overlay hi nahi tha (ATS label wala blocked case) — standard
        // slot par naya overlay bana kar wahi naam/SKU attach karo.
        ov = this.createAmazonSkuOverlay(page);
      }
      ov.entries = newEntries;
      ov.sku = newEntries[0].sku;
      ov.productName = newEntries[0].productName || '';
      ov.qty = newEntries[0].qty;
      // Edit kiya hua lamba naam ho to label par 2-3 line ki jagah do
      if (ov.type === 'amazon_sku' && newEntries.length === 1) {
        const len = (newEntries[0].productName || newEntries[0].sku || '').length;
        const cpl = Math.max(28, Math.floor((ov.boxW || 340) / 5.4));
        const lines = Math.min(3, Math.max(1, Math.ceil((len + 10) / cpl)));
        ov.boxH = Math.max(ov.boxH || 16, lines * 13.0 + 4.0);
      }
      if (page.box) page.box.overlayText = ov;
      page.overlayText = ov;
      page.sku = newEntries.map(e => e.productName || e.sku).join(', ');
      page.quantity = newEntries[0].qty;
    }

    const elSku = document.getElementById('metaSku');
    if (elSku) elSku.textContent = page.sku || '-';
    const elQty = document.getElementById('metaQty');
    if (elQty) elQty.textContent = page.quantity || 1;

    // Redraw the on-screen cropped preview so the applied SKU/Qty shows
    // on the label right away (Ship's request, 2026-12-09). The preview
    // canvas renderer draws the same overlay entries as the PDF output.
    try { this.updateCroppedPreviewImage(); } catch (e) {}

    if (window.saveLayoutState) {
      try { window.saveLayoutState(this.pagesData); } catch (e) {}
    }
    this._skuDraft = newEntries.map(e => ({ sku: e.sku, qty: e.qty, productName: e.productName || '' }));
    this.renderSkuEditor(newEntries.length === 0 ? 'removed' : 'applied');
  }

  // Invoice — ALAG download (Ship, 2026-12-09, revised design): invoice
  // label PDF mein NAHI judta. Per-platform Invoice toggle ON ho to
  // workspace mein alag "Download Invoice" button dikhta hai, jisse sirf
  // invoice pages/hisson ki apni PDF (ShipCrop_Invoices.pdf) milti hai.
  invoiceToggleOn(platId) {
    if (!platId) return false;
    try { return localStorage.getItem('shipcrop_invoice_' + platId) === 'true'; } catch (e) { return false; }
  }

  // Is batch ke invoice entries ikattha karo:
  // (a) Pure invoice pages (processing ke time record hue) → poora page
  // (b) Healthmug same-page invoice → label ke neeche, dotted line ke
  //     neeche wala hissa (overlay.maskTopY = dotted line ki position,
  //     page ke bottom se points mein) — sirf region
  collectInvoiceEntries() {
    const entries = [];
    const seenByBuf = new Map();
    const already = (buf, idx, kind) => {
      if (!seenByBuf.has(buf)) seenByBuf.set(buf, new Set());
      const s = seenByBuf.get(buf);
      const k = idx + '|' + kind;
      if (s.has(k)) return true;
      s.add(k);
      return false;
    };
    try {
      const pages = this.pagesData || [];
      // Buffer → platform (usi file ke label pages se)
      const bufPlat = new Map();
      pages.forEach(p => {
        if (p && p.rawBuffer && p.platform && p.platform.id && !bufPlat.has(p.rawBuffer)) {
          bufPlat.set(p.rawBuffer, p.platform.id);
        }
      });
      const anyToggleOn = ['amazon', 'flipkart', 'healthmug', 'meesho'].some(id => this.invoiceToggleOn(id));
      const toggleFor = (buf) => {
        const platId = bufPlat.get(buf) || this.selectedPlatformId || '';
        return platId ? this.invoiceToggleOn(platId) : anyToggleOn;
      };

      // (a) Pure invoice pages — poora original page
      const recorded = this.sessionInvoicePages || [];
      recorded.forEach(r => {
        if (!r || !r.rawBuffer) return;
        if (!toggleFor(r.rawBuffer)) return;
        const idx = (r.filePageNum || 1) - 1;
        if (already(r.rawBuffer, idx, 'full')) return;
        entries.push({ rawBuffer: r.rawBuffer, pageIndex: idx, regionTopFromBottom: null });
      });

      // (b) Healthmug same-page invoice region
      pages.forEach(p => {
        if (!p || !p.rawBuffer) return;
        const platId = (p.platform && p.platform.id) || '';
        if (!this.invoiceToggleOn(platId)) return;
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
          // ATS: overlay par maskTopY nahi hota — invoice label image ke
          // neeche hota hai, to label box ke bottom edge ko hi boundary lo
          const pH = bx.pageHeight || 0;
          if (pH > 0 && typeof bx.y === 'number' && typeof bx.height === 'number') {
            topFromBottom = pH - (bx.y + bx.height) * pH;
          }
        }
        if (!topFromBottom || topFromBottom <= 0) return;
        const idx = ((p.filePageNum || p.pageNum) || 1) - 1;
        if (already(p.rawBuffer, idx, 'full')) return; // poora page pehle se hai
        if (already(p.rawBuffer, idx, 'region')) return;
        entries.push({ rawBuffer: p.rawBuffer, pageIndex: idx, regionTopFromBottom: topFromBottom });
      });

      // (c) Baaki platforms (Meesho / Flipkart / Amazon / generic): same-page
      // invoice ka hissa — page ke text mein 'Tax Invoice' header jahan se
      // shuru hota hai, wahan se page ke bottom tak ka region
      pages.forEach(p => {
        if (!p || !p.rawBuffer) return;
        const platId = (p.platform && p.platform.id) || '';
        if (!platId || platId === 'healthmug') return; // healthmug ka proven rasta upar (b) mein hai
        if (!this.invoiceToggleOn(platId)) return;
        const items = (p.textContent && p.textContent.items) || [];
        if (!items.length) return;
        const pageH = p.originalHeight || (p.box && p.box.pageHeight) || 0;
        let topY = null;
        try { topY = LabelDetector.findInvoiceRegionTopY(items, pageH); } catch (e) {}
        if (!topY || topY <= 0) return;
        const idx = ((p.filePageNum || p.pageNum) || 1) - 1;
        if (already(p.rawBuffer, idx, 'full')) return;
        if (already(p.rawBuffer, idx, 'region')) return;
        entries.push({ rawBuffer: p.rawBuffer, pageIndex: idx, regionTopFromBottom: topY });
      });
    } catch (e) {
      console.warn('collectInvoiceEntries failed:', e);
    }
    return entries;
  }

  // Invoice button ki visibility/count refresh karo (footer + retention dono)
  refreshInvoiceButton() {
    try {
      const entries = this.collectInvoiceEntries();
      this._invoiceEntries = entries;
      const n = entries.length;
      [this.btnDownloadInvoice, this.btnDownloadInvoiceRetention].forEach(btn => {
        if (!btn) return;
        btn.style.display = n > 0 ? '' : 'none';
        const lbl = btn.querySelector('.btn-invoice-label');
        if (lbl) lbl.textContent = n > 1 ? `Download Invoice (${n})` : 'Download Invoice';
      });
    } catch (e) {}
  }

  async downloadInvoicePDF() {
    const btns = [this.btnDownloadInvoice, this.btnDownloadInvoiceRetention].filter(Boolean);
    try {
      const entries = (this._invoiceEntries && this._invoiceEntries.length) ? this._invoiceEntries : this.collectInvoiceEntries();
      if (!entries.length) {
        alert('No invoice pages were found in this batch.');
        return;
      }
      btns.forEach(b => { b.disabled = true; });
      const bytes = await pdfEngine.buildInvoicePdfBytes(entries);
      if (!bytes) throw new Error('The invoice PDF could not be created.');
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ShipCrop_Invoices.pdf';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      if (window.ShipCropAnimations && typeof window.ShipCropAnimations.showDownloadSuccess === 'function') {
        window.ShipCropAnimations.showDownloadSuccess();
      }
    } catch (err) {
      alert('Error creating invoice PDF: ' + err.message);
    } finally {
      btns.forEach(b => { b.disabled = false; });
    }
  }


  // Double mode (Sayyan, 2027-01-01): ek page par upar ek label, neeche
  // ek label (2 per page). Click par direct download NAHI — pehle preview
  // modal mein check, confirm ke baad hi Download button se PDF milega.
  // Single (normal Download Cropped PDF) bilkul pehle jaisa hai.
  setupDoubleLabelsButton() {
    if (!this.btnDownload || document.getElementById('btnDoubleLabels')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btnDoubleLabels';
    btn.className = 'btn-double-action';
    btn.title = 'Preview two labels on one page (one above the other), then download';
    btn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="3" width="16" height="8" rx="1"></rect><rect x="4" y="13" width="16" height="8" rx="1"></rect></svg> Double (2 per page)';
    this.btnDownload.parentNode.insertBefore(btn, this.btnDownload);
    btn.addEventListener('click', () => this.openDoubleLabelsPreview(btn));

    if (!document.getElementById('doubleLabelsModal')) {
      const modal = document.createElement('div');
      modal.id = 'doubleLabelsModal';
      modal.className = 'double-modal hidden';
      modal.style.display = 'none';
      modal.innerHTML = `
        <div class="double-modal-backdrop"></div>
        <div class="double-modal-card" role="dialog" aria-modal="true" aria-label="Double labels preview">
          <div class="double-modal-head">
            <div>
              <strong>Double Preview</strong>
              <div id="doubleModalInfo" class="double-modal-info">Two labels on one page</div>
            </div>
            <button type="button" id="doubleModalClose" class="double-modal-close" aria-label="Close">&times;</button>
          </div>
          <div class="double-modal-body">
            <canvas id="doublePreviewCanvas"></canvas>
            <div id="doublePreviewLoading" class="double-preview-loading">Preparing preview...</div>
          </div>
          <div class="double-modal-nav">
            <button type="button" id="doublePrevPage" class="btn-secondary">&larr; Prev</button>
            <span id="doublePageIndicator">Page 1 of 1</span>
            <button type="button" id="doubleNextPage" class="btn-secondary">Next &rarr;</button>
          </div>
          <div class="double-modal-foot">
            <button type="button" id="doubleModalCancel" class="btn-secondary">Cancel</button>
            <button type="button" id="doubleModalDownload" class="btn-primary-action">Download Double PDF</button>
          </div>
        </div>`;
      document.body.appendChild(modal);
      const close = () => this.closeDoubleLabelsPreview();
      modal.querySelector('.double-modal-backdrop').addEventListener('click', close);
      modal.querySelector('#doubleModalClose').addEventListener('click', close);
      modal.querySelector('#doubleModalCancel').addEventListener('click', close);
      modal.querySelector('#doubleModalDownload').addEventListener('click', () => this.downloadDoubleLabelsPDF());
      modal.querySelector('#doublePrevPage').addEventListener('click', () => this.renderDoublePreviewPage((this._doublePreviewPage || 1) - 1));
      modal.querySelector('#doubleNextPage').addEventListener('click', () => this.renderDoublePreviewPage((this._doublePreviewPage || 1) + 1));
    }
  }

  async buildDoubleLabelsBytes(onProgress) {
    const singleBytes = await pdfEngine.cropAndMergeLossless(this.pagesData, onProgress);
    const { PDFDocument } = pdfEngine.getPDFLib();
    const srcDoc = await PDFDocument.load(singleBytes, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();
    const srcPages = srcDoc.getPages();
    for (let i = 0; i < srcPages.length; i += 2) {
      const pair = srcPages.slice(i, i + 2);
      const sizes = pair.map(pg => pg.getSize());
      const pageW = Math.max(...sizes.map(s => s.width));
      const heights = sizes.map(s => s.height * (pageW / s.width));
      // Print ke liye dono label ke beech mein gap (Sayyan, 2027-01-01):
      // first label ke neeche / second label ke upar lagbhag one inch
      // (25mm) safed space, upar-neeche comfortable proper.
      const gap = pair.length > 1 ? (25 / 25.4 * 72) : 0;
      const pageH = heights.reduce((a, b) => a + b, 0) + gap;
      const embedded = [];
      for (const pg of pair) {
        const mb = pg.getMediaBox();
        embedded.push(await outDoc.embedPage(pg, {
          left: mb.x, bottom: mb.y, right: mb.x + mb.width, top: mb.y + mb.height
        }));
      }
      const page = outDoc.addPage([pageW, pageH]);
      let y = pageH;
      embedded.forEach((emb, j) => {
        if (j > 0) y -= gap;
        y -= heights[j];
        page.drawPage(emb, { x: 0, y, width: pageW, height: heights[j] });
      });
      if (i % 100 === 0) await new Promise(r => setTimeout(r, 0));
    }
    return await outDoc.save();
  }

  async openDoubleLabelsPreview(btn) {
    if (!this.pagesData || this.pagesData.length === 0) {
      alert('Please upload your shipping label PDF first.');
      return;
    }
    const modal = document.getElementById('doubleLabelsModal');
    const loading = document.getElementById('doublePreviewLoading');
    const canvas = document.getElementById('doublePreviewCanvas');
    const info = document.getElementById('doubleModalInfo');
    modal.classList.remove('hidden');
    modal.style.display = 'block';
    document.body.style.overflow = 'hidden';
    if (loading) { loading.style.display = 'block'; loading.textContent = 'Preparing preview...'; }
    if (canvas) canvas.style.display = 'none';
    if (btn) btn.disabled = true;
    try {
      const bytes = await this.buildDoubleLabelsBytes((cur, total) => {
        if (loading) loading.textContent = `Preparing preview... ${cur}/${total}`;
      });
      this._doubleBytes = bytes;
      const curPlat = this.pagesData[0]?.platform?.name || 'Cropped';
      const cleanPlat = curPlat.replace(/[^a-zA-Z0-9]/g, '_');
      this._doubleFilename = `ShipCrop_${cleanPlat}_Double_Labels.pdf`;
      const pdfjs = pdfEngine.getPDFJS();
      this._doublePdfDoc = await pdfjs.getDocument({
        data: new Uint8Array(bytes.slice(0)),
        cMapUrl: new URL('vendor/cmaps/', window.location.href).href,
        cMapPacked: true,
        standardFontDataUrl: new URL('vendor/standard_fonts/', window.location.href).href,
        useSystemFonts: false,
        nativeImageDecoderSupport: 'none'
      }).promise;
      const totalPages = this._doublePdfDoc.numPages;
      const first = await this._doublePdfDoc.getPage(1);
      const vp = first.getViewport({ scale: 1 });
      const mm = pt => Math.round(pt * 25.4 / 72);
      if (info) info.textContent = `${this.pagesData.length} labels \u00b7 ${totalPages} pages \u00b7 ${mm(vp.width)} \u00d7 ${mm(vp.height)} mm per page`;
      await this.renderDoublePreviewPage(1);
    } catch (err) {
      console.error('Double preview error:', err);
      if (loading) loading.textContent = 'Could not prepare preview: ' + err.message;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async renderDoublePreviewPage(pageNum) {
    if (!this._doublePdfDoc) return;
    const total = this._doublePdfDoc.numPages;
    const n = Math.max(1, Math.min(total, pageNum));
    this._doublePreviewPage = n;
    const page = await this._doublePdfDoc.getPage(n);
    const canvas = document.getElementById('doublePreviewCanvas');
    const loading = document.getElementById('doublePreviewLoading');
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, 760 / base.width);
    const viewport = page.getViewport({ scale });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    canvas.style.display = 'block';
    if (loading) loading.style.display = 'none';
    const ind = document.getElementById('doublePageIndicator');
    if (ind) ind.textContent = `Page ${n} of ${total}`;
    const prev = document.getElementById('doublePrevPage');
    const next = document.getElementById('doubleNextPage');
    if (prev) prev.disabled = n <= 1;
    if (next) next.disabled = n >= total;
  }

  downloadDoubleLabelsPDF() {
    if (!this._doubleBytes) return;
    const blob = new Blob([this._doubleBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = this._doubleFilename || 'ShipCrop_Double_Labels.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    try {
      if (window.sidePanel && typeof window.sidePanel.addGeneratedFile === 'function') {
        window.sidePanel.addGeneratedFile({ name: a.download, size: blob.size, count: this.pagesData.length, blob, url });
      }
    } catch (e) {}
    if (window.ShipCropAnimations && typeof window.ShipCropAnimations.showDownloadSuccess === 'function') {
      window.ShipCropAnimations.showDownloadSuccess();
    }
    this.closeDoubleLabelsPreview();
  }

  closeDoubleLabelsPreview() {
    const modal = document.getElementById('doubleLabelsModal');
    if (modal) { modal.classList.add('hidden'); modal.style.display = 'none'; }
    document.body.style.overflow = '';
  }

  async downloadCroppedPDF() {
    try {
      this.btnDownload.disabled = true;
      this.btnDownload.innerHTML = `<span class="spinner-small"></span> Generating Cropped PDF...`;

      if (!this.pagesData || this.pagesData.length === 0) {
        throw new Error('No cropped pages available. Please upload your shipping label again.');
      }

      const progressCb = (cur, total) => {
        const pct = Math.round((cur / total) * 100);
        this.btnDownload.innerHTML = `<span class="spinner-small"></span> Cropping ${cur}/${total} (${pct}%)...`;
      };

      // Note (Ship, 2026-12-09): invoice ab label PDF mein NAHI judta —
      // uske liye alag "Download Invoice" button hai (downloadInvoicePDF).
      // Merge ON/OFF: setting seedha localStorage se padho (panel switch,
      // workspace checkbox aur chips — teeno wahi likhte hain; cached
      // element state par bharosa mat karo), aur pages ko fileIndex /
      // sourceFileName se group karo (rawBuffer identity par nahi —
      // wahi purani gadbad thi jis se Merge OFF par bhi merged PDF banta tha).
      let mergeOn = true;
      try { mergeOn = localStorage.getItem("shipcrop_opt_merge_files") !== "false"; } catch (e) {}
      const fileKeyOf = p => (p && p.fileIndex !== undefined && p.fileIndex !== null) ? 'fi:' + p.fileIndex : 'fn:' + ((p && p.sourceFileName) || '');
      const distinctFileKeys = [...new Set(this.pagesData.map(fileKeyOf))];

      // Determine proper filename
      const curPlat = this.pagesData[0]?.platform?.name || 'Cropped';
      const cleanPlat = curPlat.replace(/[^a-zA-Z0-9]/g, '_');
      const isMerged = this.pagesData.length > 1 && this.pagesData.some(p => p.sourceFileName !== this.pagesData[0].sourceFileName);
      let courierPart = '';
      if (this.selectedCourier && this.selectedCourier !== 'all') {
        const cClean = this.selectedCourier.charAt(0).toUpperCase() + this.selectedCourier.slice(1);
        courierPart = `_${cClean}`;
      }

      let croppedBytes = null;
      let outFilename = '';
      let isZipOutput = false;

      if (!mergeOn && distinctFileKeys.length > 1 && typeof JSZip !== 'undefined') {
        // Merge OFF: har source file ki ALAG cropped PDF — sab ek ZIP mein
        const zip = new JSZip();
        const usedNames = {};
        for (const fKey of distinctFileKeys) {
          const groupPages = this.pagesData.filter(p => fileKeyOf(p) === fKey);
          if (groupPages.length === 0) continue;
          const groupBytes = await pdfEngine.cropAndMergeLossless(groupPages, progressCb);
          let gName = ((groupPages[0].sourceFileName || 'Labels.pdf').replace(/\.pdf$/i, '')) + '_ShipCrop_Labels.pdf';
          if (usedNames[gName]) { usedNames[gName]++; gName = gName.replace(/\.pdf$/i, '') + '_' + usedNames[gName] + '.pdf'; }
          else usedNames[gName] = 1;
          zip.file(gName, groupBytes);
        }
        croppedBytes = await zip.generateAsync({ type: 'uint8array' });
        outFilename = 'ShipCrop_Separate_Labels.zip';
        isZipOutput = true;
      } else {
        // Lossless vector crop and merge with live progress callback
        croppedBytes = await pdfEngine.cropAndMergeLossless(this.pagesData, progressCb);
        outFilename = isMerged ? `ShipCrop_${cleanPlat}${courierPart}_Merged_Labels.pdf` : `ShipCrop_${cleanPlat}${courierPart}_Labels.pdf`;
      }

      // Trigger download
      const blob = new Blob([croppedBytes], { type: isZipOutput ? 'application/zip' : 'application/pdf' });
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = outFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (window.ShipCropAnimations && typeof window.ShipCropAnimations.showDownloadSuccess === 'function') {
        window.ShipCropAnimations.showDownloadSuccess();
      }

      // Activity panel mein generated file register karo (side-panel pehle
      // iske liye downloadCroppedPDF ko override karta tha — usi override
      // ne Merge OFF ko kabhi chalne nahi diya; ab registration yahin hai)
      try {
        if (window.sidePanel && typeof window.sidePanel.addGeneratedFile === 'function') {
          window.sidePanel.addGeneratedFile({
            name: outFilename,
            size: blob.size,
            count: this.pagesData.length,
            blob,
            url: downloadUrl
          });
        }
      } catch (panelErr) {}

      // Record to customer history if logged in
      try {
        if (window.shipCropMobileAuth && typeof window.shipCropMobileAuth.recordPdfHistory === 'function') {
          const origName = this.pagesData[0]?.sourceFileName || this.fileInput?.files?.[0]?.name || 'Shipping_Label.pdf';
          const pageCount = this.pagesData.length || 1;
          window.shipCropMobileAuth.recordPdfHistory({
            originalFileName: origName,
            processedFileName: outFilename,
            courier: curPlat,
            pageCount: pageCount,
            blob: blob
          });
        }
      } catch (authRecErr) {
        console.warn('Could not record customer PDF history:', authRecErr);
      }

      // Implement 15-Minute Retention Screen
      this.startRetentionScreen(downloadUrl, outFilename);

    } catch (err) {
      this.btnDownload.disabled = false;
      this.btnDownload.innerHTML = `Download Cropped PDF`;
      alert('Error creating cropped PDF: ' + err.message);
    }
  }

  startRetentionScreen(blobUrl, filename) {
    if (this.retentionTimerInterval) clearInterval(this.retentionTimerInterval);
    if (this.retentionBlobUrl) URL.revokeObjectURL(this.retentionBlobUrl);

    this.retentionBlobUrl = blobUrl;
    this.retentionFilename = filename;
    this.retentionTimeLeft = 15 * 60; // 15 minutes in seconds

    const previewSec = document.getElementById('previewSection');
    const retentionSec = document.getElementById('retentionSection');
    const timerDisplay = document.getElementById('retentionTimer');
    const btnDownloadAgain = document.getElementById('btnDownloadAgain');
    const btnNewPdfRetention = document.getElementById('btnNewPdfRetention');

    if (previewSec) previewSec.style.display = 'none';
    if (retentionSec) {
      retentionSec.classList.remove('hidden');
      retentionSec.style.display = 'block';
      retentionSec.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    // Clean up massive image buffers from memory now that we have the final PDF blob
    this.pagesData = [];
    this.rawPages = [];
    if (this.currentPreviewUrl) {
      URL.revokeObjectURL(this.currentPreviewUrl);
      this.currentPreviewUrl = null;
    }

    btnDownloadAgain.onclick = () => {
      const a = document.createElement('a');
      a.href = this.retentionBlobUrl;
      a.download = this.retentionFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (window.ShipCropAnimations && typeof window.ShipCropAnimations.showDownloadSuccess === 'function') {
        window.ShipCropAnimations.showDownloadSuccess();
      }
    };

    btnNewPdfRetention.onclick = () => {
      this.endRetentionScreen();
      this.resetApp();
      const dropzone = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
      if (dropzone) dropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };

    this.updateRetentionTimerDisplay(timerDisplay);
    this.retentionTimerInterval = setInterval(() => {
      this.retentionTimeLeft--;
      if (this.retentionTimeLeft <= 0) {
        this.endRetentionScreen();
        this.resetApp();
      } else {
        this.updateRetentionTimerDisplay(timerDisplay);
      }
    }, 1000);
  }

  updateRetentionTimerDisplay(el) {
    if (!el) return;
    const m = Math.floor(this.retentionTimeLeft / 60);
    const s = this.retentionTimeLeft % 60;
    el.textContent = `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }

  endRetentionScreen() {
    if (this.retentionTimerInterval) clearInterval(this.retentionTimerInterval);
    if (this.retentionBlobUrl) URL.revokeObjectURL(this.retentionBlobUrl);
    this.retentionBlobUrl = null;
    const retentionSec = document.getElementById('retentionSection');
    if (retentionSec) {
      retentionSec.style.display = 'none';
      retentionSec.classList.add('hidden');
    }
  }

  async printCroppedLabel() {
    try {
      this.btnPrint.disabled = true;
      this.btnPrint.innerHTML = `<span class="spinner-small"></span> Preparing Print...`;

      // Render high-res cropped images for print frame
      const imagesHtml = this.pagesData.map((page, idx) => {
        const croppedCanvas = pdfEngine.constructor.getCroppedCanvas(page.canvas, page.box, page.rotation, page.platform);
        const dataUrl = croppedCanvas.toDataURL('image/png', 1.0);
        return `<div class="print-page"><img src="${dataUrl}" alt="Shipping Label Page ${idx + 1}" /></div>`;
      }).join('\r\n');

      // Determine print page dimensions
      let pageSizeStyle = '4in 6in';
      const curPlat = this.pagesData[0]?.platform || platformManager.get(this.selectedPlatformId);
      if (curPlat && curPlat.customWidth && curPlat.customHeight) {
        const u = curPlat.unit || 'mm';
        pageSizeStyle = `${curPlat.customWidth}${u} ${curPlat.customHeight}${u}`;
      } else if (curPlat && curPlat.id === 'flipkart') {
        pageSizeStyle = '75mm 125mm';
      }

      let printFrame = document.getElementById('shipcrop-print-frame');
      if (!printFrame) {
        printFrame = document.createElement('iframe');
        printFrame.id = 'shipcrop-print-frame';
        printFrame.style.position = 'fixed';
        printFrame.style.right = '0';
        printFrame.style.bottom = '0';
        printFrame.style.width = '0';
        printFrame.style.height = '0';
        printFrame.style.border = '0';
        document.body.appendChild(printFrame);
      }

      const doc = printFrame.contentWindow.document;
      doc.open();
      doc.write(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>ShipCrop - Print Labels</title>
          <style>
            @page {
              size: ${pageSizeStyle};
              margin: 0;
            }
            body {
              margin: 0;
              padding: 0;
              background: #fff;
            }
            .print-page {
              width: 100vw;
              height: 100vh;
              display: flex;
              align-items: center;
              justify-content: center;
              page-break-after: always;
              overflow: hidden;
            }
            img {
              max-width: 100%;
              max-height: 100%;
              object-fit: contain;
              image-rendering: -webkit-optimize-contrast;
              image-rendering: crisp-edges;
            }
          </style>
        </head>
        <body>
          ${imagesHtml}
        </body>
        </html>
      `);
      doc.close();

      setTimeout(() => {
        printFrame.contentWindow.focus();
        printFrame.contentWindow.print();
        this.btnPrint.disabled = false;
        this.btnPrint.innerHTML = `
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
          Print Labels
        `;
      }, 500);
    } catch (err) {
      this.btnPrint.disabled = false;
      this.btnPrint.innerHTML = `Print Labels`;
      alert('Error printing label: ' + err.message);
    }
  }

  resetApp() {
    this.setCourierFilter('all');
    this.endRetentionScreen();
    localStorage.removeItem('shipcrop_active_section');
    if (window.clearFilesFromIDB) window.clearFilesFromIDB();
    this.currentFile = null;
    this.rawBuffer = null;
    this.pdfDoc = null;
    this.pageCount = 0;
    this.currentPageIndex = 0;
    this.pagesData = [];
    this.allRawPagesData = [];
    if (this.fileInput) this.fileInput.value = '';

    this.clearError();
    // Download button restore: downloadCroppedPDF success ke baad button
    // disabled + spinner text par reh jata tha (retention screen aa jati
    // hai), aur resetApp use wapas enable nahi karta tha — isliye "New PDF"
    // ke baad dusri file ka download kabhi hota hi nahi tha. Yahan button
    // ko uski original state mein wapas lao.
    if (this.btnDownload) {
      this.btnDownload.disabled = false;
      this.btnDownload.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
        Download Cropped PDF
      `;
    }
    if (this.autoDownloadSuccessBanner) {
      this.autoDownloadSuccessBanner.classList.add('hidden');
      this.autoDownloadSuccessBanner.style.display = 'none';
    }
    if (this.progressBar) { this.progressBar.style.transform = 'scaleX(0)'; this.progressBar.style.width = '100%'; }
    if (this.progressStatusText) this.progressStatusText.textContent = '';
    if (this.selectedFileName) this.selectedFileName.textContent = '';
    if (this.selectedFileSize) this.selectedFileSize.textContent = '';
    if (this.batchThumbnails) this.batchThumbnails.innerHTML = '';
    if (this.croppedPreviewImg) this.croppedPreviewImg.src = '';

    if (this.cropperUI) {
      try {
        this.cropperUI.destroy();
      } catch {}
      this.cropperUI = null;
    }
    if (this.cropperMount) {
      this.cropperMount.innerHTML = '';
      this.cropperMount.classList.add('hidden');
    }
    if (this.croppedPreviewContainer) {
      this.croppedPreviewContainer.classList.remove('hidden');
    }
    if (this.adjustControls) {
      this.adjustControls.classList.add('hidden');
    }
    if (this.tabCropped && this.tabAdjust) {
      this.tabCropped.classList.add('active');
      this.tabAdjust.classList.remove('active');
    }
    this.isAdjustMode = false;

    if (this.previewSection) {
      this.previewSection.classList.add('hidden');
      this.previewSection.style.display = 'none';
    }
    if (this.progressSection) {
      this.progressSection.classList.add('hidden');
      this.progressSection.style.display = 'none';
    }
    if (this.uploadSection) {
      this.uploadSection.classList.remove('hidden');
      this.uploadSection.style.display = 'block';
    }
    if (this.platformOrganizerWorkspace) {
      this.platformOrganizerWorkspace.style.display = 'none';
      this.platformOrganizerWorkspace.innerHTML = '';
    }
    this.platformOrganizer = null;
    this.platformOrganizerSummary = null;
  }

  
  /* ========================================================
   * HEALTHMUG COPY-PASTE SKU SYSTEM (Excel / Sheets / Text)
   * ======================================================== */
  initPasteSkuModal() {
    if (this.btnPasteSku) {
      this.btnPasteSku.addEventListener('click', () => this.openPasteSkuModal());
    }
    if (this.btnQuickPasteSku) {
      this.btnQuickPasteSku.addEventListener('click', () => this.openPasteSkuModal());
    }
    if (this.btnClosePasteSku) {
      this.btnClosePasteSku.addEventListener('click', () => this.closePasteSkuModal());
    }
    if (this.btnCancelPasteSku) {
      this.btnCancelPasteSku.addEventListener('click', () => this.closePasteSkuModal());
    }
    if (this.modalPasteSku) {
      this.modalPasteSku.addEventListener('click', (e) => {
        if (e.target === this.modalPasteSku) this.closePasteSkuModal();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.modalPasteSku && !this.modalPasteSku.classList.contains('hidden')) {
        this.closePasteSkuModal();
      }
    });
    if (this.txtPasteSku) {
      this.txtPasteSku.addEventListener('input', () => this.handlePasteSkuInput());
    }
    if (this.btnApplyPasteSku) {
      this.btnApplyPasteSku.addEventListener('click', () => this.applyPastedHealthmugSKUs());
    }
    if (this.btnClearPastedSku) {
      this.btnClearPastedSku.addEventListener('click', () => this.clearPastedHealthmugSKUs());
    }
  }

  openPasteSkuModal() {
    if (!this.modalPasteSku) return;
    this.modalPasteSku.classList.remove('hidden');
    this.modalPasteSku.style.display = 'flex';
    if (this.txtPasteSku) {
      this.txtPasteSku.focus();
      this.handlePasteSkuInput();
    }
  }

  closePasteSkuModal() {
    if (!this.modalPasteSku) return;
    this.modalPasteSku.classList.add('hidden');
    this.modalPasteSku.style.display = 'none';
  }

  handlePasteSkuInput() {
    if (!this.txtPasteSku) return;
    const val = this.txtPasteSku.value || '';
    const parsed = this.parsePastedSKUs(val);

    if (this.pasteCount) {
      this.pasteCount.textContent = parsed.length.toString();
    }

    if (parsed.length > 0) {
      if (this.pasteSkuSummary) {
        this.pasteSkuSummary.classList.remove('hidden');
        this.pasteSkuSummary.style.display = 'block';
      }
      if (this.pasteTableBody) {
        this.pasteTableBody.innerHTML = parsed.map((item, i) => `
          <tr>
            <td style="color:#64748b; font-weight:600;">${i + 1}</td>
            <td style="font-family:monospace; color:#0f172a; font-weight:500;">${item.orderId || '<span style="color:#94a3b8; font-style:italic;">By Sequence</span>'}</td>
            <td style="font-weight:600; color:#1e293b;">${item.sku}</td>
            <td style="text-align:center; font-weight:700; color:#2563eb;">${item.qty}</td>
          </tr>
        `).join('');
      }
    } else {
      if (this.pasteSkuSummary) {
        this.pasteSkuSummary.classList.add('hidden');
        this.pasteSkuSummary.style.display = 'none';
      }
      if (this.pasteTableBody) {
        this.pasteTableBody.innerHTML = '';
      }
    }
  }

  parsePastedSKUs(rawText) {
    if (!rawText || !rawText.trim()) return [];
    const lines = rawText.split(/\r?\r\n/).map(l => l.trim()).filter(Boolean);
    const results = [];
    const headerRegex = /^(order\s*id|sku|product|item|description|quantity|qty)\b/i;

    lines.forEach((line, idx) => {
      if (idx === 0 && headerRegex.test(line)) return;

      let parts = [];
      if (line.includes('\t')) {
        parts = line.split('\t').map(p => p.trim()).filter(Boolean);
      } else if (line.includes('|')) {
        parts = line.split('|').map(p => p.trim()).filter(Boolean);
      } else if (line.includes(',')) {
        parts = line.split(',').map(p => p.trim()).filter(Boolean);
      } else {
        parts = [line];
      }

      let orderId = '';
      let sku = '';
      let qty = '1';

      if (parts.length >= 3) {
        if (/OD\d{10,24}/i.test(parts[0])) {
          orderId = parts[0].match(/OD\d{10,24}/i)[0].toUpperCase();
          sku = parts[1];
          qty = parts[2].replace(/[^\d]/g, '') || '1';
        } else if (/OD\d{10,24}/i.test(parts[1])) {
          orderId = parts[1].match(/OD\d{10,24}/i)[0].toUpperCase();
          sku = parts[0];
          qty = parts[2].replace(/[^\d]/g, '') || '1';
        } else {
          const lastNum = /^\d+$/.test(parts[parts.length - 1]);
          if (lastNum) {
            qty = parts[parts.length - 1];
            sku = parts.slice(0, parts.length - 1).join(' - ');
          } else {
            sku = parts.join(' - ');
          }
        }
      } else if (parts.length === 2) {
        if (/OD\d{10,24}/i.test(parts[0])) {
          orderId = parts[0].match(/OD\d{10,24}/i)[0].toUpperCase();
          sku = parts[1];
        } else if (/OD\d{10,24}/i.test(parts[1])) {
          orderId = parts[1].match(/OD\d{10,24}/i)[0].toUpperCase();
          sku = parts[0];
        } else if (/^\d+$/.test(parts[1])) {
          sku = parts[0];
          qty = parts[1];
        } else {
          sku = `${parts[0]} ${parts[1]}`;
        }
      } else {
        const mOrder = line.match(/\b(OD\d{10,24})\b/i);
        if (mOrder) {
          orderId = mOrder[1].toUpperCase();
          let rem = line.replace(mOrder[0], '').trim();
          const mQty = rem.match(/\bqty\s*[:=-]?\s*(\d+)\b/i) || rem.match(/\s+(\d+)$/);
          if (mQty) {
            qty = mQty[1];
            rem = rem.replace(mQty[0], '').trim();
          }
          sku = rem;
        } else {
          const mQty = line.match(/\bqty\s*[:=-]?\s*(\d+)\b/i);
          if (mQty) {
            qty = mQty[1];
            sku = line.replace(mQty[0], '').trim();
          } else {
            sku = line;
          }
        }
      }

      sku = sku.replace(/^\d+[\s.)-]+/, '').trim();
      sku = sku.replace(/^SKU\s*[:=-]\s*/i, '').trim();

      if (sku) {
        // Remove Product Name if format was "Product Name (SKU: xxx)"
        const mSkuTag = sku.match(/\(SKU:\s*([^)]+)\)/i);
        if (mSkuTag) {
          sku = mSkuTag[1].trim();
        }
        sku = sku.replace(/^SKU\s*[:=-]\s*/i, '').trim();
        sku = sku.replace(/^\d+[\s.)-]+/, '').trim();
        results.push({
          orderId: orderId || null,
          sku: sku,
          shortSku: sku,
          qty: qty || '1'
        });
      }
    });

    return results;
  }

  applyPastedHealthmugSKUs() {
    const raw = this.txtPasteSku ? this.txtPasteSku.value : '';
    const parsed = this.parsePastedSKUs(raw);
    this.pastedHealthmugSKUs = parsed;
    this.pastedHealthmugSKUsByOrderId = new Map();
    parsed.forEach(it => {
      if (it.orderId) {
        const key = it.orderId.toUpperCase();
        if (!this.pastedHealthmugSKUsByOrderId.has(key)) {
          this.pastedHealthmugSKUsByOrderId.set(key, []);
        }
        this.pastedHealthmugSKUsByOrderId.get(key).push(it);
      }
    });

    const count = parsed.length;
    if (this.badgePasteCount) {
      if (count > 0) {
        this.badgePasteCount.textContent = `${count} Ready`;
        this.badgePasteCount.style.display = 'inline-block';
      } else {
        this.badgePasteCount.style.display = 'none';
      }
    }
    if (this.badgePasteCountUpload) {
      if (count > 0) {
        this.badgePasteCountUpload.textContent = `${count} Ready`;
        this.badgePasteCountUpload.style.display = 'inline-block';
      } else {
        this.badgePasteCountUpload.style.display = 'none';
      }
    }

    let updatedCount = 0;
    if (this.pagesData && this.pagesData.length > 0) {
      this.pagesData.forEach((page, pIdx) => {
        const isHM = page.platform?.id === 'healthmug' || this.selectedPlatformId === 'healthmug';
        if (!isHM) return;

        let matched = [];
        const fullText = (page.textContent?.items || []).map(it => it.str).join(' ');
        const mOrder = fullText.match(/\b(OD\d{10,24})\b/i);
        const orderId = mOrder ? mOrder[1].toUpperCase() : (page.meta?.orderId ? page.meta.orderId.toUpperCase() : null);

        if (orderId && this.pastedHealthmugSKUsByOrderId.has(orderId)) {
          matched = this.pastedHealthmugSKUsByOrderId.get(orderId);
        } else if (this.pagesData.length === 1 && parsed.length > 1) {
          matched = parsed.slice(0, 4);
        } else if (pIdx < parsed.length) {
          matched = [parsed[pIdx]];
        }

        if (matched && matched.length > 0) {
          const textItems = page.textContent?.items || [];
          const pw = page.originalWidth || 595.28;
          const ph = page.originalHeight || 841.89;
          const pv = page.view || [0, 0, pw, ph];
          const newBox = LabelDetector.cropHealthmug(textItems, pw, ph, pv, matched);
          page.box = newBox;
          if (page.detection) {
            page.detection.box = newBox;
          }
          updatedCount++;
        }
      });

      if (updatedCount > 0) {
        this.renderCurrentPage();
        if (typeof this.renderBatchThumbnails === 'function') {
          this.renderBatchThumbnails();
        }
      }
    }

    this.closePasteSkuModal();
    const msg = count > 0 ? `✓ ${count} Healthmug SKUs ready and applied!` : 'Pasted SKUs cleared.';
    if (window.ShipCropAnimations && typeof window.ShipCropAnimations.showToast === 'function') {
      window.ShipCropAnimations.showToast(msg, 'success');
    }
  }

  clearPastedHealthmugSKUs() {
    if (this.txtPasteSku) this.txtPasteSku.value = '';
    this.handlePasteSkuInput();
    this.pastedHealthmugSKUs = [];
    this.pastedHealthmugSKUsByOrderId = new Map();
    if (this.badgePasteCount) this.badgePasteCount.style.display = 'none';
    if (this.badgePasteCountUpload) this.badgePasteCountUpload.style.display = 'none';
  }


  /* ==========================================================================
     MULTI-PLATFORM SHIPMENT LABEL DETECTION & ORGANIZER
     Phase 1 Supported: Meesho, Amazon, Flipkart, Healthmug
     ========================================================================== */
  async runMultiPlatformOrganizer(files) {
    if (!ShipCropApp.isMultiPlatformAllowedUser()) {
      console.warn('[ShipCrop] Multi-Platform Organizer is restricted to authorized accounts.');
      return;
    }
    if (!files || files.length === 0) return;
    if (typeof ShipCropPlatformOrganizer === 'undefined') {
      console.warn('ShipCropPlatformOrganizer not available');
      return;
    }

    this.loadedPdfFiles = files;
    this.stopProcessingTimer();
    if (this.uploadSection) {
      this.uploadSection.classList.add('hidden');
      this.uploadSection.style.display = 'none';
    }
    if (this.previewSection) {
      this.previewSection.classList.add('hidden');
      this.previewSection.style.display = 'none';
    }
    if (this.adjustSection) {
      this.adjustSection.classList.add('hidden');
      this.adjustSection.style.display = 'none';
    }

    if (this.progressSection) {
      this.progressSection.classList.remove('hidden');
      this.progressSection.style.display = 'block';
    }
    this.startProcessingTimer();
    this.updateProgress(2, 20, `Scanning ${files.length} PDF file(s) for multiple platforms...`, 'Detecting Meesho, Amazon, Flipkart, Healthmug');

    const filePayloads = [];
    for (const f of files) {
      let rawSlice;
      if (f._cachedRawSlice instanceof ArrayBuffer) {
        rawSlice = f._cachedRawSlice.slice(0);
      } else {
        let buf;
        if (typeof f.arrayBuffer === 'function') {
          buf = await f.arrayBuffer();
        } else if (f.rawBuffer) {
          buf = f.rawBuffer;
        } else if (f.buffer) {
          buf = f.buffer;
        }
        rawSlice = (buf instanceof ArrayBuffer) 
          ? buf.slice(0) 
          : (buf && buf.buffer ? buf.buffer.slice(buf.byteOffset || 0, (buf.byteOffset || 0) + (buf.byteLength || buf.buffer.byteLength)) : new ArrayBuffer(0));
        f._cachedRawSlice = rawSlice;
      }
      filePayloads.push({
        name: f.name || 'document.pdf',
        buffer: rawSlice.slice(0)
      });
    }

    this.platformOrganizer = new ShipCropPlatformOrganizer();

    try {
      const summary = await this.platformOrganizer.processMultiplePdfs(
        filePayloads,
        (pct, msg, details) => {
          this.updateProgress(
            pct < 75 ? 2 : 4,
            pct,
            msg,
            details || 'Multi-platform separation'
          );
        },
        {
          pdfjsLib: window.pdfjsLib,
          PDFLib: window.PDFLib,
          JSZip: window.JSZip,
          LabelDetector: window.LabelDetector,
          pdfEngine: window.pdfEngine,
          pastedHealthmugSKUs: this.pastedHealthmugSKUs,
          isSortCourier: this.optSortCourier ? this.optSortCourier.checked : (localStorage.getItem("shipcrop_opt_sort_courier") !== "false"),
          isSortProduct: this.optSortProduct ? this.optSortProduct.checked : (localStorage.getItem("shipcrop_opt_sort_product") === "true"),
          forceBlob: true
        }
      );

      this.platformOrganizerSummary = summary;
      this.stopProcessingTimer();
      if (this.progressSection) {
        this.progressSection.classList.add('hidden');
        this.progressSection.style.display = 'none';
      }

      this.renderMultiPlatformOrganizer(summary);
    } catch (err) {
      console.error('Multi-platform organizing error:', err);
      this.showError('Error during platform organization: ' + (err.message || err));
      this.cleanupProcessingState();
    }
  }

  renderMultiPlatformOrganizer(summary) {
    if (!this.platformOrganizerWorkspace) {
      this.platformOrganizerWorkspace = document.getElementById('platformOrganizerWorkspace');
    }
    if (!this.platformOrganizerWorkspace) return;

    const { totalUploadedPdfs, totalLabelsDetected, counts, generatedPdfs, unidentifiedItems } = summary;

    let unidentifiedRows = '';
    if (unidentifiedItems && unidentifiedItems.length > 0) {
      unidentifiedRows = unidentifiedItems.map((item, idx) => `
        <tr>
          <td><strong>#${idx + 1}</strong></td>
          <td>
            <div style="font-weight: 700; color: #0f172a;">${item.fileName || 'Unknown File'}</div>
            <div style="font-size: 0.72rem; color: #64748b;">${item.originalWidth ? Math.round(item.originalWidth) + ' × ' + Math.round(item.originalHeight) + ' pt' : 'A4 Document'}</div>
          </td>
          <td style="text-align: center;">
            <span class="sc-po-page-badge">Page ${item.pageNumber || 1}</span>
          </td>
          <td>
            <div class="sc-po-doctype-badge ${item.isInvoice ? 'invoice' : 'unsupported'}">
              ${item.docType || (item.isInvoice ? 'Tax Invoice / Bill of Supply' : 'Unsupported Courier / Non-Label')}
            </div>
            <div class="sc-po-reason-text">${item.reason || ''}</div>
            ${item.previewText ? `<div class="sc-po-snippet" title="${item.previewText.replace(/"/g, '&quot;')}">${item.previewText.substring(0, 110)}...</div>` : ''}
          </td>
          <td style="text-align: center;">
            <button type="button" class="sc-po-btn-view-unidentified" data-index="${idx}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
              <span>View Page</span>
            </button>
          </td>
        </tr>
      `).join('');
    }

    const html = `
      <div class="sc-platform-organizer">
        <!-- Header -->
        <div class="sc-po-header">
          <div class="sc-po-title-block">
            <span class="sc-po-badge">Phase 1 Supported</span>
            <div>
              <h3 class="sc-po-title">Multi-Platform Shipment Label Organizer</h3>
              <p class="sc-po-subtitle">Automatic detection &amp; separation for Meesho, Amazon, Flipkart &amp; Healthmug</p>
            </div>
          </div>
          <div class="sc-po-actions-row">
            <button type="button" class="sc-po-btn-zip" id="btnPoHomeDownloadZip" ${summary.hasZip ? '' : 'disabled'}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              <span>Download All (ZIP)</span>
            </button>
            <button type="button" class="sc-po-btn-view-master" id="btnPoHomeViewMaster" ${summary.hasMasterPdf ? '' : 'disabled'}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
              <span>View Master PDF</span>
            </button>
            <button type="button" class="sc-po-btn-master" id="btnPoHomeDownloadMaster" ${summary.hasMasterPdf ? '' : 'disabled'}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
              <span>Download Master</span>
            </button>
            ${summary.hasInvoices ? `
            <button type="button" class="sc-po-btn-master" id="btnPoHomeDownloadInvoices">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
              <span>Download Invoices (${summary.invoicesCount})</span>
            </button>` : ''}
            <button type="button" class="sc-po-btn-master" id="btnPoHomeAddPdf">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
              <span>Add PDF</span>
            </button>
            <button type="button" class="sc-po-btn-clear" id="btnPoHomeReset">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
              <span>Upload New</span>
            </button>
            <input type="file" id="poHomeAddMoreInput" accept="application/pdf,.pdf" multiple style="display: none;" />
          </div>
        </div>

        <!-- Processing Summary Metrics Bar -->
        <div class="sc-po-metrics-bar">
          <div class="sc-po-metric-card">
            <span class="sc-po-metric-label">Total Uploaded PDFs</span>
            <span class="sc-po-metric-val">${totalUploadedPdfs}</span>
          </div>
          <div class="sc-po-metric-card">
            <span class="sc-po-metric-label">Total Labels Detected</span>
            <span class="sc-po-metric-val highlight">${totalLabelsDetected}</span>
          </div>
          <div class="sc-po-metric-card">
            <span class="sc-po-metric-label">Platforms Detected</span>
            <span class="sc-po-metric-val">${Object.keys(generatedPdfs).length} / 4</span>
          </div>
          <div class="sc-po-metric-card">
            <span class="sc-po-metric-label">Unidentified</span>
            <span class="sc-po-metric-val" style="color: ${counts.unidentified > 0 ? '#d97706' : '#16a34a'};">${counts.unidentified}</span>
          </div>
        </div>

        <!-- Sorting Applied Indicator -->
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 14px; margin: 10px 1.5rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
          <span style="font-size: 0.82rem; color: #475569; display: inline-flex; align-items: center; gap: 8px;">
            <strong style="color: #0f172a;">⚡ Sorting Preferences:</strong>
            <span style="color: #1d4ed8; background: #eff6ff; border: 1px solid #bfdbfe; padding: 2px 8px; border-radius: 6px; font-weight: 700;">✓ Courier-wise (${Object.keys(summary.courierCounts || {}).length} Couriers)</span>
            <span style="color: ${summary.isSortProduct ? '#1d4ed8' : '#64748b'}; background: ${summary.isSortProduct ? '#eff6ff' : '#f1f5f9'}; border: 1px solid ${summary.isSortProduct ? '#bfdbfe' : '#e2e8f0'}; padding: 2px 8px; border-radius: 6px; font-weight: 600;">${summary.isSortProduct ? '✓ Product SKU-wise' : 'SKU-wise: OFF'}</span>
          </span>
          <span style="font-size: 0.78rem; color: #2563eb; font-weight: 600;">Applied to all 4 platforms &amp; Master PDF</span>
        </div>

        <!-- 4 Platform Grid -->
        <div class="sc-po-platform-grid">
          <!-- Meesho Card -->
          <div class="sc-po-plat-card ${counts.meesho > 0 ? 'detected' : 'not-detected'}">
            <div class="sc-po-plat-top">
              <div class="sc-po-plat-icon-box meesho">M</div>
              <span class="sc-po-plat-status-pill ${counts.meesho > 0 ? 'found' : 'none'}">
                ${counts.meesho > 0 ? 'Detected' : 'None'}
              </span>
            </div>
            <div class="sc-po-plat-name">Meesho</div>
            <div class="sc-po-plat-desc">Customer Slip preserved, Tax Invoice cut</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.meesho}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <div class="sc-po-card-actions">
              <button type="button" class="sc-po-btn-view-plat" data-platform="meesho" ${counts.meesho > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                <span>View PDF</span>
              </button>
              <button type="button" class="sc-po-btn-download-plat" data-platform="meesho" ${counts.meesho > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                <span>Download</span>
              </button>
            </div>
          </div>

          <!-- Amazon Card -->
          <div class="sc-po-plat-card ${counts.amazon > 0 ? 'detected' : 'not-detected'}">
            <div class="sc-po-plat-top">
              <div class="sc-po-plat-icon-box amazon">A</div>
              <span class="sc-po-plat-status-pill ${counts.amazon > 0 ? 'found' : 'none'}">
                ${counts.amazon > 0 ? 'Detected' : 'None'}
              </span>
            </div>
            <div class="sc-po-plat-name">Amazon</div>
            <div class="sc-po-plat-desc">100 × 150 mm Thermal (Invoices removed)</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.amazon}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <div class="sc-po-card-actions">
              <button type="button" class="sc-po-btn-view-plat" data-platform="amazon" ${counts.amazon > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                <span>View PDF</span>
              </button>
              <button type="button" class="sc-po-btn-download-plat" data-platform="amazon" ${counts.amazon > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                <span>Download</span>
              </button>
            </div>
          </div>

          <!-- Flipkart Card -->
          <div class="sc-po-plat-card ${counts.flipkart > 0 ? 'detected' : 'not-detected'}">
            <div class="sc-po-plat-top">
              <div class="sc-po-plat-icon-box flipkart">FK</div>
              <span class="sc-po-plat-status-pill ${counts.flipkart > 0 ? 'found' : 'none'}">
                ${counts.flipkart > 0 ? 'Detected' : 'None'}
              </span>
            </div>
            <div class="sc-po-plat-name">Flipkart</div>
            <div class="sc-po-plat-desc">Ekart / 3PL (Retail Invoice excluded)</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.flipkart}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <div class="sc-po-card-actions">
              <button type="button" class="sc-po-btn-view-plat" data-platform="flipkart" ${counts.flipkart > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                <span>View PDF</span>
              </button>
              <button type="button" class="sc-po-btn-download-plat" data-platform="flipkart" ${counts.flipkart > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                <span>Download</span>
              </button>
            </div>
          </div>

          <!-- Healthmug Card -->
          <div class="sc-po-plat-card ${counts.healthmug > 0 ? 'detected' : 'not-detected'}">
            <div class="sc-po-plat-top">
              <div class="sc-po-plat-icon-box healthmug">HM</div>
              <span class="sc-po-plat-status-pill ${counts.healthmug > 0 ? 'found' : 'none'}">
                ${counts.healthmug > 0 ? 'Detected' : 'None'}
              </span>
            </div>
            <div class="sc-po-plat-name">Healthmug</div>
            <div class="sc-po-plat-desc">115 × 163 mm (ATS SKU &amp; Qty Auto-Fill)</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.healthmug}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <div class="sc-po-card-actions">
              <button type="button" class="sc-po-btn-view-plat" data-platform="healthmug" ${counts.healthmug > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                <span>View PDF</span>
              </button>
              <button type="button" class="sc-po-btn-download-plat" data-platform="healthmug" ${counts.healthmug > 0 ? '' : 'disabled'}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                <span>Download</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Courier-Wise Sorted Section -->
        ${(summary.courierCounts && Object.keys(summary.courierCounts).length > 0) ? `
        <div class="sc-po-courier-section" style="padding: 1.25rem 1.5rem; border-top: 1px solid #e2e8f0; background: #fafbfc;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.85rem; flex-wrap: wrap; gap: 8px;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
              <h4 style="margin: 0; font-size: 1rem; font-weight: 700; color: #0f172a;">Courier-Wise Output</h4>
              <span style="font-size: 0.75rem; background: #eff6ff; color: #1d4ed8; padding: 2px 8px; border-radius: 12px; font-weight: 700;">${Object.keys(summary.courierCounts).length} Couriers</span>
            </div>
            <span style="font-size: 0.78rem; color: #64748b;">Sorted &amp; ready for courier hub handover</span>
          </div>

          <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px;">
            ${Object.entries(summary.courierCounts).map(([cName, cCount]) => `
              <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: space-between; gap: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.02);">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <strong style="color: #0f172a; font-size: 0.88rem;">${cName}</strong>
                  <span style="background: #e0f2fe; color: #0369a1; font-weight: 700; font-size: 0.75rem; padding: 2px 7px; border-radius: 10px;">${cCount} label${cCount > 1 ? 's' : ''}</span>
                </div>
                <div style="display: flex; gap: 6px;">
                  <button type="button" class="sc-po-btn-view-courier" data-courier="${cName.replace(/"/g, '&quot;')}" style="flex: 1; min-height: 32px; padding: 4px 8px; font-size: 0.75rem; font-weight: 600; border-radius: 6px; border: 1px solid #cbd5e1; background: #fff; color: #334155; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px;">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                    <span>View</span>
                  </button>
                  <button type="button" class="sc-po-btn-dl-courier" data-courier="${cName.replace(/"/g, '&quot;')}" style="flex: 1; min-height: 32px; padding: 4px 8px; font-size: 0.75rem; font-weight: 600; border-radius: 6px; border: 1px solid #2563eb; background: #2563eb; color: #fff; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px;">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    <span>Download</span>
                  </button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
        ` : ''}

        <!-- Unidentified / Unsupported Review Section (Only shown if actual unsupported/corrupt files exist) -->
        ${counts.unidentified > 0 ? `
        <div class="sc-po-unidentified-section">
          <div class="sc-po-unidentified-header">
            <div class="sc-po-unidentified-title">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d97706" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
              <span>Unidentified or Unsupported Documents</span>
              <span class="sc-po-unidentified-tag">${counts.unidentified} pages</span>
            </div>
            <span style="font-size: 0.8rem; color: #64748b;">Preserved separately for manual verification</span>
          </div>
          <p class="sc-po-unidentified-desc">
            These documents were not classified as supported shipping labels (e.g. unsupported couriers or non-label pages). Click <strong>View Page</strong> to inspect any document.
          </p>

          <div class="sc-po-unidentified-table-wrap">
            <table class="sc-po-unidentified-table">
              <thead>
                <tr>
                  <th style="width: 40px;">#</th>
                  <th>Source PDF</th>
                  <th style="text-align: center; width: 85px;">Page</th>
                  <th>Document Classification &amp; Reason</th>
                  <th style="text-align: center; width: 110px;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${unidentifiedRows}
              </tbody>
            </table>
          </div>
        </div>
        ` : ''}
      </div>
    `;

    this.platformOrganizerWorkspace.innerHTML = html;
    this.platformOrganizerWorkspace.style.display = 'block';

    // Attach listeners
    const btnZip = this.platformOrganizerWorkspace.querySelector('#btnPoHomeDownloadZip');
    if (btnZip) {
      btnZip.addEventListener('click', () => {
        if (this.platformOrganizer?.zipBytes) {
          ShipCropPlatformOrganizer.downloadBytes(
            this.platformOrganizer.zipBytes,
            'ShipCrop_Organized_Shipment_Labels.zip',
            'application/zip'
          );
        }
      });
    }

    const btnViewMaster = this.platformOrganizerWorkspace.querySelector('#btnPoHomeViewMaster');
    if (btnViewMaster) {
      btnViewMaster.addEventListener('click', () => {
        if (this.platformOrganizer?.masterPdfBytes) {
          ShipCropPlatformOrganizer.showPreviewModal({
            pdfBytes: this.platformOrganizer.masterPdfBytes,
            title: `Combined Master PDF (${summary.totalLabelsDetected} Total Labels)`,
            badge: `All 4 Platforms Combined`,
            filename: 'ShipCrop_Master_Shipment_Labels.pdf',
            isDownloadable: true
          });
        }
      });
    }

    const btnMaster = this.platformOrganizerWorkspace.querySelector('#btnPoHomeDownloadMaster');
    if (btnMaster) {
      btnMaster.addEventListener('click', () => {
        if (this.platformOrganizer?.masterPdfBytes) {
          ShipCropPlatformOrganizer.downloadBytes(
            this.platformOrganizer.masterPdfBytes,
            'ShipCrop_Master_Shipment_Labels.pdf',
            'application/pdf'
          );
        }
      });
    }

    const btnInvoices = this.platformOrganizerWorkspace.querySelector('#btnPoHomeDownloadInvoices');
    if (btnInvoices) {
      btnInvoices.addEventListener('click', () => {
        if (this.platformOrganizer?.invoicesPdfBytes) {
          ShipCropPlatformOrganizer.downloadBytes(
            this.platformOrganizer.invoicesPdfBytes,
            'ShipCrop_Invoices.pdf',
            'application/pdf'
          );
        }
      });
    }

    const btnAddPdf = this.platformOrganizerWorkspace.querySelector('#btnPoHomeAddPdf');
    const inputAddPdf = this.platformOrganizerWorkspace.querySelector('#poHomeAddMoreInput');
    if (btnAddPdf && inputAddPdf) {
      btnAddPdf.addEventListener('click', () => {
        inputAddPdf.value = '';
        inputAddPdf.click();
      });
      inputAddPdf.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          const newFiles = Array.from(e.target.files).filter(f => {
            const name = (f.name || '').toLowerCase();
            const type = (f.type || '').toLowerCase();
            return name.endsWith('.pdf') ||
                   type === 'application/pdf' ||
                   type === 'application/x-pdf' ||
                   (type === '' && name.endsWith('.pdf'));
          });
          if (newFiles.length === 0) {
            alert('Please select valid PDF shipping document(s).');
            return;
          }
          const existing = this.loadedPdfFiles || [];
          const combined = [...existing, ...newFiles];
          this.loadedPdfFiles = combined;
          await this.runMultiPlatformOrganizer(combined);
        }
      });
    }

    const btnReset = this.platformOrganizerWorkspace.querySelector('#btnPoHomeReset');
    if (btnReset) {
      btnReset.addEventListener('click', () => {
        this.platformOrganizerWorkspace.style.display = 'none';
        this.platformOrganizerWorkspace.innerHTML = '';
        this.loadedPdfFiles = [];
        this.cleanupProcessingState();
      });
    }

    // Platform View PDF Buttons
    this.platformOrganizerWorkspace.querySelectorAll('.sc-po-btn-view-plat').forEach(btn => {
      btn.addEventListener('click', () => {
        const platId = btn.getAttribute('data-platform');
        const genObj = this.platformOrganizer?.generatedPdfs?.[platId];
        if (genObj && genObj.bytes) {
          const platInfo = this.platformOrganizer.platforms[platId];
          ShipCropPlatformOrganizer.showPreviewModal({
            pdfBytes: genObj.bytes,
            title: `${platInfo?.name || platId} Shipment Labels (${genObj.count} Labels)`,
            badge: `${platInfo?.name || platId} • Ready to Print`,
            filename: genObj.fileName,
            isDownloadable: true
          });
        }
      });
    });

    // Platform Download PDF Buttons
    this.platformOrganizerWorkspace.querySelectorAll('.sc-po-btn-download-plat').forEach(btn => {
      btn.addEventListener('click', () => {
        const platId = btn.getAttribute('data-platform');
        const genObj = this.platformOrganizer?.generatedPdfs?.[platId];
        if (genObj && genObj.bytes) {
          ShipCropPlatformOrganizer.downloadBytes(genObj.bytes, genObj.fileName, 'application/pdf');
          // Auto-remove the card once its PDF is downloaded (Ship's request, 2026-12-09)
          const card = btn.closest('.sc-po-plat-card');
          if (card) {
            card.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
            card.style.opacity = '0';
            card.style.transform = 'scale(0.96)';
            setTimeout(() => {
              const grid = card.parentElement;
              card.remove();
              if (grid && !grid.querySelector('.sc-po-plat-card')) {
                grid.style.display = 'none';
              }
            }, 320);
          }
        }
      });
    });

    // Courier View PDF Buttons
    this.platformOrganizerWorkspace.querySelectorAll('.sc-po-btn-view-courier').forEach(btn => {
      btn.addEventListener('click', () => {
        const cName = btn.getAttribute('data-courier');
        const cObj = this.platformOrganizer?.generatedCourierPdfs?.[cName];
        if (cObj && cObj.bytes) {
          ShipCropPlatformOrganizer.showPreviewModal({
            pdfBytes: cObj.bytes,
            title: `${cName} Shipment Labels (${cObj.count} Labels)`,
            badge: `${cName} • Courier-Wise Sorted`,
            filename: cObj.fileName,
            isDownloadable: true
          });
        }
      });
    });

    // Courier Download PDF Buttons
    this.platformOrganizerWorkspace.querySelectorAll('.sc-po-btn-dl-courier').forEach(btn => {
      btn.addEventListener('click', () => {
        const cName = btn.getAttribute('data-courier');
        const cObj = this.platformOrganizer?.generatedCourierPdfs?.[cName];
        if (cObj && cObj.bytes) {
          ShipCropPlatformOrganizer.downloadBytes(cObj.bytes, cObj.fileName, 'application/pdf');
          // Auto-remove the courier card once downloaded (same rule as platform cards, 2026-12-09)
          const actionsRow = btn.parentElement;
          const card = actionsRow ? actionsRow.parentElement : null;
          const section = btn.closest('.sc-po-courier-section');
          if (card) {
            card.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
            card.style.opacity = '0';
            card.style.transform = 'scale(0.96)';
            setTimeout(() => {
              card.remove();
              if (section && !section.querySelector('.sc-po-btn-dl-courier')) {
                section.style.display = 'none';
              }
            }, 320);
          }
        }
      });
    });

    // Unidentified View Page Buttons
    this.platformOrganizerWorkspace.querySelectorAll('.sc-po-btn-view-unidentified').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-index'), 10);
        const item = unidentifiedItems[idx];
        if (item && item.buffer) {
          ShipCropPlatformOrganizer.showPreviewModal({
            buffer: item.buffer,
            pageNum: item.pageNumber || 1,
            title: `Excluded: ${item.fileName || 'Document'} (Page ${item.pageNumber || 1})`,
            badge: item.docType || (item.isInvoice ? 'Tax Invoice' : 'Excluded Document'),
            reason: item.reason,
            isDownloadable: false
          });
        }
      });
    });
  }


  sendAnonymousTelemetry() {
    try {
      fetch('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: this.selectedPlatformId || 'shipping-cropper',
          type: 'crop',
          count: this.pageCount || 1,
          courier: this.selectedCourier || null
        }),
        keepalive: true
      }).catch(() => {});
    } catch (e) {}
  }
}

// Initialize on DOM load
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('DOMContentLoaded', () => {
    window.shipCropApp = new ShipCropApp();
  });
}

// Live synchronization for PDF tools availability
function syncLiveTools() {
  try {
    const raw = localStorage.getItem('shipcrop_tools');
    if (raw) {
      const tools = JSON.parse(raw);
      if (Array.isArray(tools)) {
        tools.forEach(t => {
          const links = document.querySelectorAll(`a.mega-item[href*="${t.route}"], a.tool-card[href*="${t.route}"]`);
          links.forEach(link => {
            if (t.status === 'disabled') {
              link.style.opacity = '0.35';
              link.style.pointerEvents = 'none';
              link.setAttribute('title', `${t.name} is temporarily disabled in Admin`);
            } else {
              link.style.opacity = '1';
              link.style.pointerEvents = 'auto';
              link.removeAttribute('title');
            }
          });
        });
      }
    }
  } catch (e) {}
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', syncLiveTools);
  window.addEventListener('DOMContentLoaded', syncLiveTools);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    LabelDetector: typeof LabelDetector !== 'undefined' ? LabelDetector : null,
    platformManager: typeof platformManager !== 'undefined' ? platformManager : null,
    ShipCropApp: typeof ShipCropApp !== 'undefined' ? ShipCropApp : null
  };
}














