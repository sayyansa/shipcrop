/**
 * OrderFlow PDF - Main Client-Side Controller
 * Pure Browser-Native JavaScript (HTML5 + WebAssembly + Canvas)
 * 
 * Key Capabilities:
 * 1. Automatic Clear After Download (Resets batch & storage, returns to initial screen)
 * 2. Simplified File Selection (No folders, multi-file selection, staging, deduplication, select all)
 * 3. Accurate Per-PDF Data Detection & Independent Fields (Order ID, AWB, Courier, Qty, SKU, Product)
 * 4. PDF-Specific Data Linking & Modal Correction (Inspect & edit extracted data directly)
 * 5. 100% Lossless Original PDF Preservation
 */

window.ShipCropIDB = class ShipCropIDB {
  static get dbName() { return 'ShipCropOrderFlowDB'; }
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
      const records = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const arrayBuffer = await file.arrayBuffer();
        records.push({
          id: 'file_' + i,
          name: file.name,
          type: file.type,
          size: file.size,
          lastModified: file.lastModified,
          buffer: arrayBuffer
        });
      }

      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      store.clear();
      for (const rec of records) {
        store.put(rec);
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
          const files = records.map(r => new File([r.buffer], r.name, {
              type: r.type,
              lastModified: r.lastModified
          }));
          resolve(files);
        };
        request.onerror = () => reject(request.error);
      });
    } catch(e) {
      console.error('ShipCropIDB load failed:', e);
      return [];
    }
  }

  static async clear() {
    try {
      const db = await this.openDB();
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).clear();
    } catch(e) {}
  }
};

class OrderFlowStorage {
  constructor() {
    this.dbName = 'OrderFlowDB';
    this.dbVersion = 1;
    this.db = null;
  }

  init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion);
      request.onerror = (e) => reject(e);
      request.onsuccess = (e) => {
        this.db = e.target.result;
        resolve();
      };
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('appState')) {
          db.createObjectStore('appState');
        }
        if (!db.objectStoreNames.contains('pdfFiles')) {
          db.createObjectStore('pdfFiles');
        }
      };
    });
  }

  async setItem(storeName, key, value) {
    if (!this.db) await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async getItem(storeName, key) {
    if (!this.db) await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async clearStore(storeName) {
    if (!this.db) await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async getAllKeys(storeName) {
    if (!this.db) await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }
}

class OrderFlowApp {
  constructor() {
    this.orders = []; // Flat list of all extracted orders
    this.filesMap = new Map(); // fileName -> ArrayBuffer (Original PDFs untouched)
    this.pdfDocsMap = new Map(); // fileName -> pdfjsLib document
    this.activeFilterCourier = 'ALL';
    this.searchQuery = '';
    this.activeTab = localStorage.getItem('shipcrop_orderflow_active_tab') || 'courier-wise';
    this.isProcessing = false;
    this.clearMode = localStorage.getItem('shipcrop_orderflow_clear_mode') || 'auto';

    this.storage = new OrderFlowStorage();

    this.initDOM();
    this.bindEvents();
    this._initPDFWorker();

    this.loadPersistedState();
  }

  async loadPersistedState() {
    try {
      const savedTab = localStorage.getItem('shipcrop_orderflow_active_tab') || await this.storage.getItem('appState', 'activeTab');
      if (savedTab) {
        this.activeTab = savedTab;
        this.updateTabUI();
      }

      const savedOrders = await this.storage.getItem('appState', 'orders');
      if (savedOrders && savedOrders.length > 0) {
        this.showProgress(true);
        this.updateProgress(50, 'Restoring previous session...');
        
        this.orders = savedOrders.map(o => {
          const sku = (o.sku || o.productName || '').trim();
          const productName = (o.productName || o.sku || '').trim();
          return {
            ...o,
            sku,
            productName,
            selected: o.selected !== false
          };
        });

        const keys = await this.storage.getAllKeys('pdfFiles');
        for (const key of keys) {
          const buffer = await this.storage.getItem('pdfFiles', key);
          this.filesMap.set(key, buffer);
          // Lazy-load PDF.js document on demand in viewOriginal() to optimize memory for 100+ files
        }
        
        this.updateStateView();
        this.render();
      }
    } catch (e) {
      console.warn("Could not load persisted state", e);
    } finally {
      this.showProgress(false);
    }
  }

  isPlatformOrganizerAllowed() {
    const allowed = ['imsayyan@gmail.com', 'imsayyansa@gmail.com', 'samaansa@gmail.com', 'sayyansa@yahoo.com'];
    try {
      if (typeof window !== 'undefined' && window.shipCropMobileAuth && window.shipCropMobileAuth.currentUser) {
        const email = (window.shipCropMobileAuth.currentUser.email || '').trim().toLowerCase();
        if (allowed.includes(email)) return true;
      }
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('shipcrop_auth_user') || localStorage.getItem('shipcrop_user_cache');
        if (stored) {
          const u = JSON.parse(stored);
          if (u && u.email && allowed.includes(u.email.trim().toLowerCase())) return true;
        }
      }
      if (typeof window !== 'undefined' && window.__SC_PRELOADED_USER && window.__SC_PRELOADED_USER.email) {
        const email = (window.__SC_PRELOADED_USER.email || '').trim().toLowerCase();
        if (allowed.includes(email)) return true;
      }
    } catch (e) {}
    return false;
  }

  updateTabUI() {
    if (!this.tabCourierWise || !this.tabProductWise) return;
    if (this.tabPlatformWise) {
      this.tabPlatformWise.style.display = this.isPlatformOrganizerAllowed() ? 'inline-block' : 'none';
    }
    const tabs = [
      { id: 'courier-wise', el: this.tabCourierWise },
      { id: 'product-wise', el: this.tabProductWise },
      { id: 'platform-wise', el: this.tabPlatformWise }
    ];

    tabs.forEach(t => {
      if (!t.el) return;
      const isActive = this.activeTab === t.id;
      t.el.classList.toggle('active', isActive);
      t.el.style.background = isActive ? '#fff' : 'transparent';
      t.el.style.color = isActive ? '#1e40af' : '#475569';
      t.el.style.boxShadow = isActive ? '0 1px 2px rgba(0,0,0,0.1)' : 'none';
    });
  }

  setActiveTab(tab) {
    if (tab === 'platform-wise' && !this.isPlatformOrganizerAllowed()) {
      tab = 'courier-wise';
    }
    this.activeTab = tab;
    try {
      localStorage.setItem('shipcrop_orderflow_active_tab', tab);
    } catch (e) {}
    this.updateTabUI();

    if (tab === 'platform-wise') {
      if (this.ordersContainer) this.ordersContainer.style.display = 'none';
      if (this.courierFilterBar) this.courierFilterBar.style.display = 'none';
      if (this.platformOrganizerContainer) this.platformOrganizerContainer.style.display = 'block';

      if (!this.platformOrganizerSummary && this.filesMap && this.filesMap.size > 0) {
        this.runPlatformOrganizer();
      } else {
        this.renderPlatformOrganizer();
      }
    } else {
      if (this.platformOrganizerContainer) this.platformOrganizerContainer.style.display = 'none';
      if (this.ordersContainer) this.ordersContainer.style.display = 'block';
      if (this.courierFilterBar) this.courierFilterBar.style.display = 'flex';
      this.render();
    }

    this.persistCurrentState();
  }

  async persistCurrentState() {
    try {
      await this.storage.setItem('appState', 'orders', this.orders);
      await this.storage.setItem('appState', 'activeTab', this.activeTab);
      try {
        localStorage.setItem('shipcrop_orderflow_active_tab', this.activeTab);
      } catch (e) {}
      
      await this.storage.clearStore('pdfFiles');
      for (const [fileName, buffer] of this.filesMap.entries()) {
        await this.storage.setItem('pdfFiles', fileName, buffer);
      }
    } catch (e) {
      console.warn("Could not persist state", e);
    }
  }

  _initPDFWorker() {
    if (window.pdfjsLib) {
      try {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', window.location.href).href;
      } catch (e) {
        console.warn('PDF.js worker initialization notice:', e);
      }
    }
  }

  initDOM() {
    // Dropzone & File inputs
    this.dropzone = document.getElementById('dropzone');
    this.fileInput = document.getElementById('fileInput');
    this.btnSelectFiles = document.getElementById('btnSelectFiles');

    // Progress elements
    this.progressSection = document.getElementById('progressSection');
    this.progressBar = document.getElementById('progressBar');
    this.progressText = document.getElementById('progressText');
    this.progressStatusBadge = document.getElementById('progressStatusBadge');
    this.progressPulseDot = document.getElementById('progressPulseDot');
    this.progressStageBadge = document.getElementById('progressStageBadge');
    this.progressElapsed = document.getElementById('progressElapsed');
    this.progressPercent = document.getElementById('progressPercent');
    this.progressFileName = document.getElementById('progressFileName');
    this.progressFileCount = document.getElementById('progressFileCount');
    this.progressPageCount = document.getElementById('progressPageCount');
    this.progressAlertBox = document.getElementById('progressAlertBox');
    this.stageStepUpload = document.getElementById('stageStepUpload');
    this.stageStepRead = document.getElementById('stageStepRead');
    this.stageStepDetect = document.getElementById('stageStepDetect');
    this.stageStepProcess = document.getElementById('stageStepProcess');
    this.stageStepGenerate = document.getElementById('stageStepGenerate');
    this.stageStepDone = document.getElementById('stageStepDone');

    // Main workspace
    this.emptyState = document.getElementById('emptyState');
    this.workspace = document.getElementById('workspace');

    // Metric Badges
    this.statTotalOrders = document.getElementById('statTotalOrders');
    this.statTotalProducts = document.getElementById('statTotalProducts');
    this.statTotalCouriers = document.getElementById('statTotalCouriers');
    this.statTotalUnits = document.getElementById('statTotalUnits');
    this.statTotalFiles = document.getElementById('statTotalFiles');

    // Controls
    this.searchInput = document.getElementById('searchInput');
    this.selectedOrdersBadge = document.getElementById('selectedOrdersBadge');
    this.courierFilterBar = document.getElementById('courierFilterBar');
    this.tabCourierWise = document.getElementById('tabCourierWise');
    this.tabProductWise = document.getElementById('tabProductWise');
    this.tabPlatformWise = document.getElementById('tabPlatformWise');
    this.platformOrganizerContainer = document.getElementById('platformOrganizerContainer');
    this.platformOrganizer = null;
    this.platformOrganizerSummary = null;

    // Clear Mode elements
    this.clearModeContainer = document.getElementById('clearModeContainer');
    this.btnModeAuto = document.getElementById('btnModeAuto');
    this.btnModeManual = document.getElementById('btnModeManual');

    // Action buttons
    this.btnDownloadProductWisePDF = document.getElementById('btnDownloadProductWisePDF');
    this.btnDownloadSummaryPDF = document.getElementById('btnDownloadSummaryPDF');
    this.btnExportCSV = document.getElementById('btnExportCSV');
    this.btnPrintSummary = document.getElementById('btnPrintSummary');
    this.btnClearAll = document.getElementById('btnClearAll');
    this.btnOpenSummaryModal = document.getElementById('btnOpenSummaryModal');

    // Content container
    this.ordersContainer = document.getElementById('ordersContainer');

    // Modal elements
    this.previewModal = document.getElementById('previewModal');
    this.previewModalCanvas = document.getElementById('previewModalCanvas');
    this.previewModalTitle = document.getElementById('previewModalTitle');
    this.previewModalClose = document.getElementById('previewModalClose');
    this.previewModalDownloadBtn = document.getElementById('previewModalDownloadBtn');
    this.previewDetailsPanel = document.getElementById('previewDetailsPanel');

    // Summary Modal elements
    this.summaryModal = document.getElementById('summaryModal');
    this.summaryModalBody = document.getElementById('summaryModalBody');
    this.summaryModalClose = document.getElementById('summaryModalClose');
    this.summaryModalDownloadPdf = document.getElementById('summaryModalDownloadPdf');
    this.summaryModalExportCsv = document.getElementById('summaryModalExportCsv');
    this.summaryModalPrint = document.getElementById('summaryModalPrint');

    this.currentModalOrder = null;
    this.updateTabUI();
  }

  bindEvents() {
    // Global click & keydown to close dropdown menus
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.order-menu-wrapper')) {
        this.closeAllOrderMenus();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeAllOrderMenus();
      }
    });

    // Drag & Drop
    if (this.dropzone) {
      this.dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        this.dropzone.classList.add('dragover');
      });
      this.dropzone.addEventListener('dragleave', () => {
        this.dropzone.classList.remove('dragover');
      });
      this.dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        this.dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          this.handleFiles(Array.from(e.dataTransfer.files));
        }
      });
      this.dropzone.addEventListener('click', (e) => {
        if (e.target !== this.btnSelectFiles && this.fileInput) {
          this.fileInput.click();
        }
      });
    }

    // --- Mandatory Controls: ADD PDF, REPLACE, CLEAR ALL ---
    const ofBtnAdd = document.getElementById('ofBtnAddPdf');
    const ofBtnReplace = document.getElementById('ofBtnReplace');
    const ofReplaceInput = document.getElementById('ofReplaceFileInput');

    if (ofBtnAdd) {
      ofBtnAdd.addEventListener('click', () => {
        if (this.fileInput) {
          this.fileInput.value = '';
          this.fileInput.click();
        }
      });
    }

    if (ofBtnReplace && ofReplaceInput) {
      ofBtnReplace.addEventListener('click', () => {
        if (confirm('Replacing will remove all current orders and load new file(s). Continue?')) {
          ofReplaceInput.value = '';
          ofReplaceInput.click();
        }
      });
      ofReplaceInput.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await this.resetBatch();
          await this.handleFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });
    }

    if (this.btnSelectFiles && this.fileInput) {
      this.btnSelectFiles.addEventListener('click', (e) => {
        e.stopPropagation();
        this.fileInput.click();
      });
    }

    if (this.fileInput) {
      this.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });
    }

    // Search input
    if (this.searchInput) {
      this.searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.toLowerCase().trim();
        this.render();
      });
    }

    // View tabs
    if (this.tabCourierWise) {
      this.tabCourierWise.addEventListener('click', () => {
        this.setActiveTab('courier-wise');
      });
    }
    
    if (this.tabProductWise) {
      this.tabProductWise.addEventListener('click', () => {
        this.setActiveTab('product-wise');
      });
    }

    if (this.tabPlatformWise) {
      this.tabPlatformWise.addEventListener('click', () => {
        if (!this.isPlatformOrganizerAllowed()) return;
        this.setActiveTab('platform-wise');
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('shipcrop-auth-changed', () => {
        if (!this.isPlatformOrganizerAllowed() && this.activeTab === 'platform-wise') {
          this.setActiveTab('courier-wise');
        } else {
          this.updateTabUI();
        }
      });
      window.addEventListener('storage', (e) => {
        if (e.key === 'shipcrop_auth_user' || e.key === 'shipcrop_user_cache' || e.key === 'shipcrop_auth_token') {
          if (!this.isPlatformOrganizerAllowed() && this.activeTab === 'platform-wise') {
            this.setActiveTab('courier-wise');
          } else {
            this.updateTabUI();
          }
        }
      });
    }

    // Header actions
    if (this.btnDownloadProductWisePDF) this.btnDownloadProductWisePDF.addEventListener('click', () => this.generateProductWisePDF());
    if (this.btnDownloadSummaryPDF) this.btnDownloadSummaryPDF.addEventListener('click', () => this.generateSummaryPDF());
    if (this.btnExportCSV) this.btnExportCSV.addEventListener('click', () => this.exportCSV());
    if (this.btnPrintSummary) this.btnPrintSummary.addEventListener('click', () => this.printManifest());
    if (this.btnOpenSummaryModal) this.btnOpenSummaryModal.addEventListener('click', () => this.openSummaryModal());
    if (this.btnClearAll) this.btnClearAll.addEventListener('click', () => this.clearAll());

    // Summary Modal actions
    if (this.summaryModalDownloadPdf) {
      this.summaryModalDownloadPdf.addEventListener('click', () => this.generateSummaryPDF());
    }
    if (this.summaryModalExportCsv) {
      this.summaryModalExportCsv.addEventListener('click', () => this.exportCSV());
    }
    if (this.summaryModalPrint) {
      this.summaryModalPrint.addEventListener('click', () => this.printManifest());
    }

    // Modal close events & scroll restoration
    const closeModal = (modal) => {
      if (modal) modal.classList.add('hidden');
      const isAnyModalOpen = (this.previewModal && !this.previewModal.classList.contains('hidden')) ||
                             (this.summaryModal && !this.summaryModal.classList.contains('hidden'));
      if (!isAnyModalOpen) {
        document.body.classList.remove('modal-open');
        document.documentElement.classList.remove('modal-open');
      }
    };

    if (this.previewModalClose) {
      this.previewModalClose.addEventListener('click', () => closeModal(this.previewModal));
    }
    if (this.previewModal) {
      this.previewModal.addEventListener('click', (e) => {
        if (e.target === this.previewModal) closeModal(this.previewModal);
      });
    }

    if (this.previewModalDownloadBtn) {
      this.previewModalDownloadBtn.addEventListener('click', () => {
        if (this.currentModalOrder) {
          this.downloadSingleOriginalPDF(this.currentModalOrder);
        }
      });
    }

    if (this.summaryModalClose) {
      this.summaryModalClose.addEventListener('click', () => closeModal(this.summaryModal));
    }
    if (this.summaryModal) {
      this.summaryModal.addEventListener('click', (e) => {
        if (e.target === this.summaryModal) closeModal(this.summaryModal);
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeModal(this.previewModal);
        closeModal(this.summaryModal);
      }
    });

    // Clear Mode switches
    if (this.btnModeAuto) {
      this.btnModeAuto.addEventListener('click', () => this.setClearMode('auto'));
    }
    if (this.btnModeManual) {
      this.btnModeManual.addEventListener('click', () => this.setClearMode('manual'));
    }
    this.updateClearModeUI();
  }

  setClearMode(mode) {
    this.clearMode = mode === 'manual' ? 'manual' : 'auto';
    try {
      localStorage.setItem('shipcrop_orderflow_clear_mode', this.clearMode);
    } catch (e) {}
    this.updateClearModeUI();
  }

  updateClearModeUI() {
    if (this.btnModeAuto && this.btnModeManual) {
      if (this.clearMode === 'manual') {
        this.btnModeManual.classList.add('active');
        this.btnModeAuto.classList.remove('active');
      } else {
        this.btnModeAuto.classList.add('active');
        this.btnModeManual.classList.remove('active');
      }
    }
  }

  /* ==========================================================================
     BATCH PROCESSING (MULTI-PDF SUPPORT & DEDUPLICATION)
     ========================================================================== */
  async handleFiles(incomingFiles) {
    const pdfFiles = incomingFiles.filter(f => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf');
    if (pdfFiles.length === 0) {
      alert('Please select valid PDF order files.');
      return;
    }

    // Skip duplicates that have already been loaded into this batch
    const uniqueFiles = [];
    let duplicateCount = 0;
    pdfFiles.forEach(file => {
      if (this.filesMap.has(file.name)) {
        duplicateCount++;
      } else {
        uniqueFiles.push(file);
      }
    });

    if (duplicateCount > 0) {
      console.log(`Skipped ${duplicateCount} duplicate PDF file(s).`);
    }

    if (uniqueFiles.length === 0) {
      alert('Selected PDF file(s) are already loaded in this batch.');
      return;
    }

    await this.processFiles(uniqueFiles);
  }

  async processFiles(pdfFiles) {
    if (!pdfFiles || pdfFiles.length === 0) return;
    if (this.isProcessing) return; // Prevent duplicate concurrent runs!

    this.isProcessing = true;
    this.processingStartTime = performance.now();
    this.showProgress(true);

    const totalFiles = pdfFiles.length;
    this.updateProgressDashboard({
      stage: 'uploading',
      percent: 2,
      fileName: pdfFiles[0].name,
      fileIdx: 1,
      totalFiles,
      message: `Reading ${totalFiles} PDF file(s)...`
    });

    const startTime = performance.now();
    const extractedBatch = [];

    try {
      // 1. Read file buffers
      const fileBuffers = [];
      for (let i = 0; i < totalFiles; i++) {
        const file = pdfFiles[i];
        this.updateProgressDashboard({
          stage: 'uploading',
          percent: Math.round(((i + 1) / totalFiles) * 8),
          fileName: file.name,
          fileIdx: i + 1,
          totalFiles,
          message: `Reading file ${i + 1} of ${totalFiles}: ${file.name}`
        });

        try {
          const arrayBuffer = await file.arrayBuffer();
          this.filesMap.set(file.name, arrayBuffer);
          fileBuffers.push({ file, arrayBuffer });
        } catch (bufErr) {
          console.error(`Failed to read buffer for ${file.name}:`, bufErr);
        }
      }

      if (fileBuffers.length === 0) {
        throw new Error('Unable to read selected PDF file(s).');
      }

      // Pre-scan total pages so progress is 100% linear and accurate
      const loadedDocs = [];
      let grandTotalPages = 0;

      for (let i = 0; i < fileBuffers.length; i++) {
        const { file, arrayBuffer } = fileBuffers[i];
        try {
          const pdfDoc = await pdfjsLib.getDocument({
            data: arrayBuffer.slice(0),
            disableFontFace: true,
            nativeImageDecoderSupport: 'none',
            verbosity: 0
          }).promise;
          const numPages = pdfDoc.numPages;
          grandTotalPages += numPages;
          loadedDocs.push({ file, arrayBuffer, pdfDoc, numPages });
        } catch (docErr) {
          console.error(`Failed to parse PDF document for ${file.name}:`, docErr);
        }
      }

      if (loadedDocs.length === 0 || grandTotalPages === 0) {
        throw new Error('No valid PDF pages found in uploaded file(s).');
      }

      let processedPagesCount = 0;

      // 2. Process each page with live progress updates
      for (let i = 0; i < loadedDocs.length; i++) {
        const { file, pdfDoc, numPages } = loadedDocs[i];

        this.updateProgressDashboard({
          stage: 'reading',
          percent: 10 + Math.round((processedPagesCount / grandTotalPages) * 85),
          fileName: file.name,
          fileIdx: i + 1,
          totalFiles,
          pageNum: 1,
          totalPages: numPages,
          message: `Reading ${file.name} (${numPages} pages)...`
        });

        const filePages = [];
        for (let pageNum = 1; pageNum <= numPages; pageNum++) {
          try {
            const page = await pdfDoc.getPage(pageNum);
            const textContent = await page.getTextContent();
            const viewport = page.getViewport({ scale: 1.0 });

            const orderData = OrderFlowExtractor.extractPageData(
              textContent.items,
              viewport.width,
              viewport.height,
              file.name,
              pageNum
            );

            filePages.push(orderData);

            if (page.cleanup) page.cleanup();
          } catch (pageErr) {
            console.error(`Error reading page ${pageNum} of ${file.name}:`, pageErr);
            filePages.push({
              id: `${file.name}_p${pageNum}_${Date.now()}`,
              fileName: file.name,
              pageNumber: pageNum,
              orderId: '',
              productName: '',
              sku: '',
              quantity: 1,
              courier: '',
              platform: '',
              awb: '',
              timestamp: Date.now()
            });
          }

          processedPagesCount++;
          const curPct = 10 + Math.round((processedPagesCount / grandTotalPages) * 85);

          this.updateProgressDashboard({
            stage: 'detecting',
            percent: curPct,
            fileName: file.name,
            fileIdx: i + 1,
            totalFiles,
            pageNum,
            totalPages: numPages,
            message: `Detecting Courier & Order Details (${processedPagesCount}/${grandTotalPages} pages)...`
          });

          // Cooperative yield so UI renders at 60fps
          await new Promise(r => setTimeout(r, 0));
        }

        // Link multi-page documents (merge pure invoice pages into shipping labels)
        const finalizedOrders = this._linkMultiPageOrders(filePages);
        for (const orderData of finalizedOrders) {
          orderData.uploadSeq = this.orders.length + extractedBatch.length + 1;
          orderData.selected = true;
          extractedBatch.push(orderData);
        }

        if (pdfDoc && pdfDoc.destroy) {
          try { pdfDoc.destroy(); } catch (dErr) {}
        }
      }

      this.updateProgressDashboard({
        stage: 'processing',
        percent: 98,
        fileName: 'Finalizing',
        fileIdx: totalFiles,
        totalFiles,
        pageNum: grandTotalPages,
        totalPages: grandTotalPages,
        message: 'Organizing orders by courier & grouping...'
      });

      this.orders.push(...extractedBatch);
      await new Promise(r => setTimeout(r, 60));

      const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
      this.updateProgressDashboard({
        stage: 'completed',
        percent: 100,
        fileName: `${extractedBatch.length} Orders Ready`,
        fileIdx: totalFiles,
        totalFiles,
        pageNum: grandTotalPages,
        totalPages: grandTotalPages,
        message: `Completed! Organized ${extractedBatch.length} orders across ${totalFiles} file(s) in ${elapsed}s.`
      });

      console.log(`Organized ${extractedBatch.length} orders across ${pdfFiles.length} files in ${elapsed}s.`);

      // Non-blocking real-time telemetry ping
      try {
        const topCourier = (this.orders && this.orders[0] && this.orders[0].courier) ? this.orders[0].courier : 'delhivery';
        fetch('/api/telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tool: 'orderflow',
            count: extractedBatch.length || 1,
            speedMs: Math.round(performance.now() - startTime) || 800,
            courier: topCourier
          })
        }).catch(() => {});
      } catch (e) {}

    } catch (err) {
      console.error('Batch processing error:', err);
      this.updateProgressDashboard({
        stage: 'failed',
        percent: 100,
        message: 'Batch processing failed.',
        error: err
      });
      alert(`Processing error: ${err.message || 'Check console for details.'}`);
    } finally {
      this.isProcessing = false;
      setTimeout(() => {
        this.showProgress(false);
        this.updateStateView();
        this.render();
        this.persistCurrentState();
      }, 700);
    }
  }

  _linkMultiPageOrders(filePages) {
    if (!filePages || filePages.length <= 1) return filePages || [];

    const invoicePages = [];
    const labelPages = [];

    filePages.forEach((p, idx) => {
      // A page is an invoice ONLY if explicitly detected as pure invoice, or having an invoice number without shipping label signals
      const isInv = Boolean(p.isPureInvoicePage || (p.invoiceNo && !p.awb && (p.sku || p.productName) && p.platform === 'Amazon'));
      if (isInv) {
        invoicePages.push({ order: p, index: idx });
      } else {
        labelPages.push({ order: p, index: idx });
      }
    });

    // If document is pure invoices only, do not discard anything
    if (labelPages.length === 0) return filePages;

    invoicePages.forEach(invObj => {
      const inv = invObj.order;
      let matchedLabel = null;

      // 1. Match by Order ID (3-7-7 or explicit ID)
      if (inv.orderId && inv.orderId !== '-') {
        matchedLabel = labelPages.find(l => l.order.orderId && l.order.orderId === inv.orderId);
      }

      // 2. Match by Invoice Number
      if (!matchedLabel && inv.invoiceNo) {
        matchedLabel = labelPages.find(l => l.order.invoiceNo && l.order.invoiceNo === inv.invoiceNo);
      }

      // 3. Adjacent preceding page pairing (e.g. Page 1 label, Page 2 invoice)
      if (!matchedLabel && invObj.index > 0) {
        matchedLabel = labelPages.find(l => l.index === invObj.index - 1);
      }

      // 4. Fallback 1:1 match if document has exactly 1 label and 1 invoice
      if (!matchedLabel && labelPages.length === 1 && invoicePages.length === 1) {
        matchedLabel = labelPages[0];
      }

      if (matchedLabel) {
        const lbl = matchedLabel.order;
        if (!lbl.sku || lbl.sku === '-' || lbl.sku.trim() === '') {
          lbl.sku = inv.sku;
        }
        if (!lbl.productName || lbl.productName === '-' || lbl.productName.trim() === '') {
          lbl.productName = inv.productName;
        }
        if (inv.quantity && inv.quantity >= 1) {
          lbl.quantity = inv.quantity;
        }
        if (inv.items && inv.items.length > 0) {
          lbl.items = inv.items;
        }
        if ((!lbl.orderId || lbl.orderId === '-') && inv.orderId) {
          lbl.orderId = inv.orderId;
        }
        if ((!lbl.courier || lbl.courier === 'Other' || lbl.courier.trim() === '') && (inv.courier || inv.platform === 'Amazon' || (inv.orderId && /\d{3}-\d{7}-\d{7}/.test(inv.orderId)))) {
          lbl.courier = inv.courier || 'Amazon Shipping (ATS)';
        }
        if (!lbl.platform && inv.platform) {
          lbl.platform = inv.platform;
        }
        inv._merged = true;
      }
    });

    const result = [];
    filePages.forEach(p => {
      if (!p._merged) result.push(p);
    });

    return result.length > 0 ? result : filePages;
  }

  showProgress(show) {
    if (this.progressSection) {
      this.progressSection.style.display = show ? 'block' : 'none';
    }
    if (show) {
      if (this.dropzone) this.dropzone.classList.add('is-busy');
      if (this.btnSelectFiles) this.btnSelectFiles.disabled = true;
      if (this.fileInput) this.fileInput.disabled = true;
      if (!this.processingStartTime) {
        this.processingStartTime = performance.now();
      }
      if (this.progressTimerInterval) clearInterval(this.progressTimerInterval);
      this.progressTimerInterval = setInterval(() => {
        if (this.progressElapsed && this.processingStartTime) {
          const sec = ((performance.now() - this.processingStartTime) / 1000).toFixed(1);
          this.progressElapsed.textContent = `⏱️ ${sec}s`;
        }
      }, 100);
    } else {
      if (this.dropzone) this.dropzone.classList.remove('is-busy');
      if (this.btnSelectFiles) this.btnSelectFiles.disabled = false;
      if (this.fileInput) this.fileInput.disabled = false;
      if (this.progressTimerInterval) {
        clearInterval(this.progressTimerInterval);
        this.progressTimerInterval = null;
      }
    }
  }

  updateProgress(percent, text) {
    this.updateProgressDashboard({
      percent,
      message: text
    });
  }

  updateProgressDashboard({
    stage = 'processing',
    percent = 0,
    fileName = '',
    fileIdx = 0,
    totalFiles = 0,
    pageNum = 0,
    totalPages = 0,
    message = '',
    error = null
  } = {}) {
    const p = Math.max(0, Math.min(100, Math.round(percent)));

    if (this.progressBar) {
      this.progressBar.style.width = `${p}%`;
    }
    if (this.progressPercent) {
      this.progressPercent.textContent = `${p}%`;
    }
    const ofRing = document.getElementById('ofProgressRing');
    if (ofRing) ofRing.style.background = `conic-gradient(#0066FF 0 ${p}%, #e2e8f0 ${p}% 100%)`;
    const ofRingPct = document.getElementById('ofProgressRingPct');
    if (ofRingPct) ofRingPct.textContent = `${p}%`;
    if (this.progressText && message) {
      this.progressText.textContent = message;
    }
    if (this.progressFileName && fileName) {
      this.progressFileName.textContent = fileName;
      this.progressFileName.title = fileName;
    }
    if (this.progressFileCount && totalFiles > 0) {
      this.progressFileCount.textContent = `File ${fileIdx}/${totalFiles}`;
    }
    if (this.progressPageCount && totalPages > 0) {
      this.progressPageCount.textContent = `Page ${pageNum}/${totalPages}`;
    }

    const stageMap = {
      'uploading': { label: 'Uploading', stepIdx: 1 },
      'reading': { label: 'Reading PDF', stepIdx: 2 },
      'detecting': { label: 'Detecting Labels', stepIdx: 3 },
      'processing': { label: 'Processing', stepIdx: 4 },
      'generating': { label: 'Generating PDF', stepIdx: 5 },
      'completed': { label: 'Completed', stepIdx: 6 },
      'failed': { label: 'Failed', stepIdx: -1 }
    };

    const curStage = stageMap[stage] || { label: stage, stepIdx: 4 };

    if (this.progressStageBadge) {
      this.progressStageBadge.textContent = curStage.label;
    }

    if (this.progressStatusBadge) {
      this.progressStatusBadge.classList.remove('status-completed', 'status-failed');
      if (stage === 'completed') {
        this.progressStatusBadge.classList.add('status-completed');
      } else if (stage === 'failed') {
        this.progressStatusBadge.classList.add('status-failed');
      }
    }

    const steps = [
      this.stageStepUpload,
      this.stageStepRead,
      this.stageStepDetect,
      this.stageStepProcess,
      this.stageStepGenerate,
      this.stageStepDone
    ];

    steps.forEach((stepEl, idx) => {
      if (!stepEl) return;
      const stepNum = idx + 1;
      if (curStage.stepIdx > stepNum) {
        stepEl.classList.add('completed');
        stepEl.classList.remove('active');
      } else if (curStage.stepIdx === stepNum) {
        stepEl.classList.add('active');
        stepEl.classList.remove('completed');
      } else {
        stepEl.classList.remove('active', 'completed');
      }
    });

    if (error && this.progressAlertBox) {
      this.progressAlertBox.textContent = `Error: ${error.message || error}`;
      this.progressAlertBox.style.display = 'block';
      this.progressAlertBox.classList.remove('hidden');
    } else if (this.progressAlertBox && stage !== 'failed') {
      this.progressAlertBox.style.display = 'none';
      this.progressAlertBox.classList.add('hidden');
    }
  }

  updateStateView() {
    const hasOrders = this.orders.length > 0;
    if (this.emptyState) this.emptyState.style.display = hasOrders ? 'none' : 'block';
    if (this.workspace) this.workspace.style.display = hasOrders ? 'block' : 'none';

    this.updateStats();
    this.updateFilterBars();
    this._updateDownloadButtonTag();
  }

  updateStats() {
    const totalOrders = this.orders.length;
    const uniqueCouriers = new Set(this.orders.map(o => (o.courier || 'UNKNOWN').toUpperCase())).size;
    const totalUnits = this.orders.reduce((sum, o) => sum + (o.quantity || 1), 0);
    const uniqueProducts = new Set(this.orders.map(o => (o.sku || o.productName || 'Unspecified').trim().toUpperCase())).size;
    const totalFiles = this.filesMap.size;

    if (this.statTotalOrders) this.statTotalOrders.textContent = totalOrders;
    if (this.statTotalProducts) this.statTotalProducts.textContent = uniqueProducts;
    if (this.statTotalCouriers) this.statTotalCouriers.textContent = uniqueCouriers;
    if (this.statTotalUnits) this.statTotalUnits.textContent = totalUnits;
    if (this.statTotalFiles) this.statTotalFiles.textContent = totalFiles;

    // Automatically update the separate summary panel if it is currently open
    if (this.summaryModal && !this.summaryModal.classList.contains('hidden')) {
      this.renderSummaryModalContent();
    }
  }


  // Download naam ka tag: courier chuna ho to courier naam (ExpressBees,
  // Blue Dart, Delhivery, Amazon Courier...), sirf ek platform (jaise
  // Meesho) ho to platform naam, warna All-Labels. Naam mein OrderFlow nahi.
  _downloadTag(raw) {
    const key = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const map = {
      'xpressbees': 'ExpressBees', 'expressbees': 'ExpressBees', 'xpress bees': 'ExpressBees',
      'blue dart': 'Blue_Dart', 'bluedart': 'Blue_Dart',
      'amazon shipping ats': 'Amazon_Courier', 'amazon shipping': 'Amazon_Courier',
      'amazon': 'Amazon', 'meesho': 'Meesho', 'flipkart': 'Flipkart', 'healthmug': 'Healthmug',
      'delhivery': 'Delhivery', 'shadowfax': 'Shadowfax', 'ekart logistics': 'Ekart',
      'ekart': 'Ekart', 'dtdc': 'DTDC', 'valmo': 'Valmo', 'ecom express': 'Ecom_Express'
    };
    if (map[key]) return map[key];
    const pretty = String(raw || '').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return pretty || 'Labels';
  }

  _downloadTagForOrders(orders, preferred) {
    if (preferred && preferred !== 'ALL' && preferred !== 'All') return this._downloadTag(preferred);
    const list = orders || [];
    const couriers = [...new Set(list.map(o => (o.courier || '').trim()).filter(c => c && c !== 'Other' && c !== 'Unassigned'))];
    const platforms = [...new Set(list.map(o => (o.platform || '').trim()).filter(Boolean))];
    if (couriers.length === 1) return this._downloadTag(couriers[0]);
    if (platforms.length === 1) return this._downloadTag(platforms[0]);
    return 'All';
  }

  _updateDownloadButtonTag() {
    if (!this.btnDownloadProductWisePDF) return;
    const selected = this.getFilteredOrders().filter(o => o.selected !== false);
    const tag = this._downloadTagForOrders(selected, this.activeFilterCourier);
    const label = tag === 'All' ? 'Download All Labels PDF' : `Download ${tag.replace(/_/g, ' ')} PDF`;
    const textNode = Array.from(this.btnDownloadProductWisePDF.childNodes).find(n => n.nodeType === 3 && n.textContent.trim());
    if (textNode) textNode.textContent = '\n            ' + label + '\n          ';
    this.btnDownloadProductWisePDF.title = label + ' (ShipCrop_' + tag + '_Labels.pdf)';
  }

  updateFilterBars() {
    if (!this.courierFilterBar) return;

    const courierCounts = new Map();
    this.orders.forEach(o => {
      const c = o.courier || 'Other';
      courierCounts.set(c, (courierCounts.get(c) || 0) + 1);
    });

    let html = `
      <button class="filter-chip ${this.activeFilterCourier === 'ALL' ? 'active' : ''}" data-courier="ALL">
        All Couriers <span class="chip-count">${this.orders.length}</span>
      </button>
    `;

    Array.from(courierCounts.keys()).sort().forEach(c => {
      const count = courierCounts.get(c);
      const isActive = this.activeFilterCourier === c;
      html += `
        <button class="filter-chip ${isActive ? 'active' : ''}" data-courier="${this.escapeHtml(c)}">
          ${this.escapeHtml(c)} <span class="chip-count">${count}</span>
        </button>
      `;
    });

    this.courierFilterBar.innerHTML = html;

    this.courierFilterBar.querySelectorAll('.filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const c = btn.getAttribute('data-courier');
        this.activeFilterCourier = c;
        this.updateFilterBars();
        this.render();
        this._updateDownloadButtonTag();
      });
    });
  }

  getFilteredOrders() {
    let result = [...this.orders];

    if (this.activeFilterCourier !== 'ALL') {
      result = result.filter(o => (o.courier || 'Other') === this.activeFilterCourier);
    }

    if (this.searchQuery) {
      const q = this.searchQuery;
      result = result.filter(o => {
        return (o.orderId && o.orderId.toLowerCase().includes(q)) ||
               (o.courier && o.courier.toLowerCase().includes(q)) ||
               (o.awb && o.awb.toLowerCase().includes(q)) ||
               (o.sku && o.sku.toLowerCase().includes(q)) ||
               (o.productName && o.productName.toLowerCase().includes(q)) ||
               (o.fileName && o.fileName.toLowerCase().includes(q));
      });
    }

    if (this.activeTab === 'courier-wise') {
      result.sort((a, b) => {
        const cA = (a.courier || 'ZZZ').trim().toLowerCase();
        const cB = (b.courier || 'ZZZ').trim().toLowerCase();
        if (cA < cB) return -1;
        if (cA > cB) return 1;
        const pA = (a.sku || a.productName || '').trim().toLowerCase();
        const pB = (b.sku || b.productName || '').trim().toLowerCase();
        if (pA && pB && pA !== pB) return pA.localeCompare(pB);
        return (a.uploadSeq || 0) - (b.uploadSeq || 0);
      });
    } else if (this.activeTab === 'product-wise') {
      result.sort((a, b) => {
        const pA = (a.sku || a.productName || 'ZZZ').trim().toLowerCase();
        const pB = (b.sku || b.productName || 'ZZZ').trim().toLowerCase();
        if (pA < pB) return -1;
        if (pA > pB) return 1;
        const cA = (a.courier || '').trim().toLowerCase();
        const cB = (b.courier || '').trim().toLowerCase();
        if (cA && cB && cA !== cB) return cA.localeCompare(cB);
        return (a.uploadSeq || 0) - (b.uploadSeq || 0);
      });
    }

    return result;
  }

  groupOrdersProductWise(filteredOrders) {
    const productMap = new Map();

    filteredOrders.forEach(order => {
      const productKey = (order.sku || order.productName || 'Unspecified').trim().toUpperCase();

      if (!productMap.has(productKey)) {
        productMap.set(productKey, {
          productName: order.sku || order.productName || 'Unspecified',
          orders: []
        });
      }

      productMap.get(productKey).orders.push(order);
    });

    const result = Array.from(productMap.values());
    result.sort((a, b) => a.productName.localeCompare(b.productName));

    result.forEach(pGrp => {
      pGrp.orders.sort((a, b) => (a.uploadSeq || 0) - (b.uploadSeq || 0));
    });

    return result;
  }

  /* ==========================================================================
     TABLE RENDERING WITH INDIVIDUAL SELECTION & REMOVAL (REQUIREMENT 2 & 3)
     ========================================================================== */
  render() {
    if (!this.ordersContainer) return;

    const filtered = this.getFilteredOrders();

    if (filtered.length === 0) {
      if (this.selectedOrdersBadge) this.selectedOrdersBadge.textContent = 'Selected: 0 / 0';
      this.ordersContainer.innerHTML = `
        <div class="no-results-card">
          <div class="no-results-icon"></div>
          <h3>No matching orders found</h3>
          <p>Try resetting your courier filter or search query.</p>
        </div>
      `;
      return;
    }

    const selectedCount = filtered.filter(o => o.selected !== false).length;
    const totalCount = filtered.length;
    if (this.selectedOrdersBadge) {
      this.selectedOrdersBadge.textContent = `Selected: ${selectedCount} / ${totalCount} orders`;
    }

    const allChecked = selectedCount === totalCount && totalCount > 0;

    let html = `
      <div class="courier-block-card">
        <div class="courier-orders-table-wrapper">
          <table class="courier-orders-table">
            <thead>
              <tr>
                <th style="width: 44px; text-align: center;">
                  <input type="checkbox" id="selectAllOrders" ${allChecked ? 'checked' : ''} title="Select/Deselect All">
                </th>
                <th>ORDER ID</th>
                <th>COURIER</th>
                <th style="width: 60px; text-align: center;">QTY</th>
                <th>AWB / TRACKING</th>
                <th>SKU / PRODUCT NAME</th>
                <th style="text-align: center; width: 140px;">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
    `;

    filtered.forEach((o) => {
      const isSelected = o.selected !== false;
      const displayOrderId = o.orderId || '—';
      const displayCourier = o.courier || '—';
      const displayAwb = o.awb || '—';
      
      let skuHtml = '';
      if (o.sku) {
        skuHtml += `<code>${this.escapeHtml(o.sku)}</code>`;
      }
      if (o.productName && o.productName !== o.sku) {
        skuHtml += `<div style="font-size: 0.8rem; color: var(--gray-600); margin-top: 2px;">${this.escapeHtml(o.productName)}</div>`;
      }
      if (!skuHtml) {
        skuHtml = '<span style="color: var(--gray-400);">—</span>';
      }

      html += `
        <tr class="courier-order-row ${isSelected ? '' : 'row-deselected'}" id="row_${o.id}">
          <td style="text-align: center;" class="order-select-cell">
            <input type="checkbox" class="order-select-checkbox" data-id="${this.escapeHtml(o.id)}" ${isSelected ? 'checked' : ''}>
          </td>
          <td class="order-id-cell">
            <div class="order-id-wrapper">
              <span class="order-id-badge">${this.escapeHtml(displayOrderId)}</span>
            </div>
          </td>
          <td class="order-courier-cell">
            <div class="order-product-title" style="font-weight: 600;">${this.escapeHtml(displayCourier)}</div>
          </td>
          <td style="text-align: center;" class="order-qty-cell">
            <span class="qty-pill">${o.quantity || 1}</span>
          </td>
          <td class="awb-text-cell">
            ${o.awb ? `<span style="font-family: monospace; font-weight: 600;">${this.escapeHtml(displayAwb)}</span>` : '<span style="color: var(--gray-400);">—</span>'}
          </td>
          <td class="order-sku-cell">
            ${skuHtml}
          </td>
          <td style="text-align: center;" class="pdf-views-cell">
            <div class="order-actions-wrapper">
              <button type="button" class="btn-action-view" data-id="${this.escapeHtml(o.id)}" title="Preview Original PDF & Details">
                View PDF
              </button>
              <div class="order-menu-wrapper">
                <button type="button" class="btn-order-dots" data-id="${this.escapeHtml(o.id)}" aria-label="More actions" title="More options">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <circle cx="12" cy="12" r="1.5"></circle>
                    <circle cx="6" cy="12" r="1.5"></circle>
                    <circle cx="18" cy="12" r="1.5"></circle>
                  </svg>
                </button>
                <div class="order-dropdown-menu" id="orderMenu_${this.escapeHtml(o.id)}">
                  <button type="button" class="order-menu-item btn-order-menu-view" data-id="${this.escapeHtml(o.id)}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                    <span>View Details &amp; Preview</span>
                  </button>
                  <button type="button" class="order-menu-item text-danger btn-order-menu-remove" data-id="${this.escapeHtml(o.id)}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                    <span>Remove Order</span>
                  </button>
                </div>
              </div>
            </div>
          </td>
        </tr>
      `;
    });

    html += `
            </tbody>
          </table>
        </div>
      </div>
    `;

    this.ordersContainer.innerHTML = html;

    // Table Header Select All Checkbox
    const selectAllOrdersCheckbox = this.ordersContainer.querySelector('#selectAllOrders');
    if (selectAllOrdersCheckbox) {
      selectAllOrdersCheckbox.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        filtered.forEach(o => { o.selected = isChecked; });
        this.render();
        this.persistCurrentState();
      });
    }

    // Individual Row Checkboxes
    this.ordersContainer.querySelectorAll('.order-select-checkbox').forEach(cb => {
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-id');
        const order = this.orders.find(o => o.id === id);
        if (order) {
          order.selected = cb.checked;
          const tr = document.getElementById(`row_${id}`);
          if (tr) {
            tr.classList.toggle('row-deselected', !order.selected);
          }
          this.updateSelectionBadge();
          this.persistCurrentState();
        }
      });
    });

    // View PDF buttons
    this.ordersContainer.querySelectorAll('.btn-action-view').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        if (id) this.viewOriginal(id);
      });
    });

    // Three-dot buttons in table with viewport-aware positioning
    this.ordersContainer.querySelectorAll('.btn-order-dots').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        const menu = document.getElementById(`orderMenu_${id}`);
        const isShown = menu && menu.classList.contains('is-open');
        this.closeAllOrderMenus();
        if (menu && !isShown) {
          menu.classList.add('is-open');
          menu.style.display = 'block';

          // Elevate current row above adjacent rows
          const row = btn.closest('tr') || btn.closest('.courier-order-row');
          if (row) {
            row.style.zIndex = '1050';
            row.classList.add('menu-active-row');
          }

          // Smart vertical alignment: open upwards if close to bottom of screen
          const rect = btn.getBoundingClientRect();
          const spaceBelow = window.innerHeight - rect.bottom;
          if (spaceBelow < 190 && rect.top > 190) {
            menu.style.top = 'auto';
            menu.style.bottom = 'calc(100% + 4px)';
          } else {
            menu.style.top = 'calc(100% + 4px)';
            menu.style.bottom = 'auto';
          }
        }
      });
    });

    // Three-dot View Details & Preview action
    this.ordersContainer.querySelectorAll('.btn-order-menu-view').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        this.closeAllOrderMenus();
        if (id) this.viewOriginal(id);
      });
    });

    // Three-dot Remove Order action
    this.ordersContainer.querySelectorAll('.btn-order-menu-remove').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        this.closeAllOrderMenus();
        if (id) this.removeOrder(id);
      });
    });
  }

  
  closeAllOrderMenus() {
    if (!this.ordersContainer) return;
    this.ordersContainer.querySelectorAll('.order-dropdown-menu').forEach(m => {
      m.classList.remove('is-open');
      m.style.display = 'none';
      const row = m.closest('tr') || m.closest('.courier-order-row');
      if (row) {
        row.style.zIndex = '';
        row.classList.remove('menu-active-row');
      }
    });
  }

  updateSelectionBadge() {
    const filtered = this.getFilteredOrders();
    const selectedCount = filtered.filter(o => o.selected !== false).length;
    const totalCount = filtered.length;

    if (this.selectedOrdersBadge) {
      this.selectedOrdersBadge.textContent = `Selected: ${selectedCount} / ${totalCount} orders`;
    }
    const selectAllCb = this.ordersContainer.querySelector('#selectAllOrders');
    if (selectAllCb) {
      selectAllCb.checked = (selectedCount === totalCount && totalCount > 0);
    }
  }

  removeOrder(orderIdKey) {
    this.orders = this.orders.filter(o => o.id !== orderIdKey);
    this.updateStateView();
    this.render();
    this.persistCurrentState();
  }

  /* ==========================================================================
     ORIGINAL PDF PREVIEW & DATA ACCURACY PANEL (REQUIREMENT 4 & 5)
     ========================================================================== */
  async viewOriginal(orderIdKey) {
    const order = this.orders.find(o => o.id === orderIdKey);
    if (!order) return;

    this.currentModalOrder = order;

    let pdfDoc = this.pdfDocsMap.get(order.fileName);
    if (!pdfDoc && this.filesMap.has(order.fileName) && window.pdfjsLib) {
      try {
        const buffer = this.filesMap.get(order.fileName);
        pdfDoc = await window.pdfjsLib.getDocument({ data: buffer.slice(0) }).promise;
        this.pdfDocsMap.set(order.fileName, pdfDoc);
      } catch (err) {
        console.warn("Could not reload pdfDoc:", err);
      }
    }

    if (!pdfDoc) {
      alert(`Original PDF "${order.fileName}" not found in memory.`);
      return;
    }

    if (!this.previewModal || !this.previewModalCanvas) return;

    this.previewModalTitle.textContent = `${order.courier || 'Order'} • ${order.orderId || order.fileName} (Page ${order.pageNumber})`;
    this.previewModal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    document.documentElement.classList.add('modal-open');

    // Populate Side Panel with Editable Data
    if (this.previewDetailsPanel) {
      const isComplete = Boolean(order.orderId && order.courier);
      this.previewDetailsPanel.innerHTML = `
        <div class="details-panel-header">
          <span class="details-panel-title">Extracted Details</span>
          <span class="details-status-badge ${isComplete ? 'status-ok' : 'status-warn'}">
            ${isComplete ? '✓ Detected' : '⚠️ Missing Data'}
          </span>
        </div>

        <div class="details-form-group">
          <label>Order ID</label>
          <input type="text" id="modalInputOrderId" value="${this.escapeHtml(order.orderId)}" placeholder="Enter Order ID">
        </div>

        <div class="details-form-group">
          <label>Courier Name</label>
          <input type="text" id="modalInputCourier" value="${this.escapeHtml(order.courier)}" placeholder="e.g. Delhivery, Ekart, DTDC">
        </div>

        <div class="details-form-group">
          <label>AWB / Tracking Number</label>
          <input type="text" id="modalInputAwb" value="${this.escapeHtml(order.awb)}" placeholder="Enter AWB">
        </div>

        <div class="details-form-group">
          <label>Quantity</label>
          <input type="number" min="1" id="modalInputQty" value="${order.quantity || 1}">
        </div>

        <div class="details-form-group">
          <label>SKU</label>
          <input type="text" id="modalInputSku" value="${this.escapeHtml(order.sku)}" placeholder="SKU code">
        </div>

        <div class="details-form-group">
          <label>Product Name</label>
          <input type="text" id="modalInputProduct" value="${this.escapeHtml(order.productName)}" placeholder="Product title">
        </div>

        <div class="details-form-group">
          <label>Source File & Page</label>
          <input type="text" readonly value="${this.escapeHtml(order.fileName)} (Page ${order.pageNumber})">
        </div>

        <button type="button" class="btn-save-order-details" id="btnSaveOrderDetails">Save & Update Details</button>
      `;

      const saveBtn = document.getElementById('btnSaveOrderDetails');
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          order.orderId = (document.getElementById('modalInputOrderId').value || '').trim();
          order.courier = (document.getElementById('modalInputCourier').value || '').trim();
          order.awb = (document.getElementById('modalInputAwb').value || '').trim();
          order.quantity = Math.max(1, parseInt(document.getElementById('modalInputQty').value, 10) || 1);
          order.sku = (document.getElementById('modalInputSku').value || '').trim();
          order.productName = (document.getElementById('modalInputProduct').value || '').trim();

          this.updateStats();
          this.updateFilterBars();
          this.render();
          this.persistCurrentState();

          saveBtn.textContent = '✓ Saved Successfully!';
          setTimeout(() => { saveBtn.textContent = 'Save & Update Details'; }, 1500);
        });
      }
    }

    // Render Canvas
    try {
      const page = await pdfDoc.getPage(order.pageNumber);
      const scale = 1.5;
      const viewport = page.getViewport({ scale });
      const canvas = this.previewModalCanvas;
      const ctx = canvas.getContext('2d');

      canvas.width = viewport.width;
      
      if (order.cropY) {
        canvas.height = Math.max(100, viewport.height - (order.cropY * scale));
      } else {
        canvas.height = viewport.height;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
    } catch (err) {
      console.error('Error rendering original PDF page:', err);
    }
  }

  async downloadSingleOriginalPDF(order) {
    const rawBytes = this.filesMap.get(order.fileName);
    if (!rawBytes) {
      alert(`Original file data for ${order.fileName} not found.`);
      return;
    }

    const safeOrderId = (order.orderId || 'Order').replace(/[^A-Za-z0-9_-]/g, '_');
    const safeCourier = (order.courier || 'Courier').replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `ShipCrop_${this._downloadTag(order.courier || order.platform || 'Courier')}_${safeOrderId}.pdf`;

    try {
      if (!window.PDFLib) {
        this._triggerBlobDownload(new Blob([rawBytes], { type: 'application/pdf' }), filename);
        return;
      }

      const { PDFDocument } = window.PDFLib;
      const srcDoc = await PDFDocument.load(rawBytes);

      if (srcDoc.getPageCount() === 1 && !order.cropY) {
        this._triggerBlobDownload(new Blob([rawBytes], { type: 'application/pdf' }), filename);
        return;
      }

      const singleDoc = await PDFDocument.create();
      const [copiedPage] = await singleDoc.copyPages(srcDoc, [order.pageNumber - 1]);
      
      if (order.cropY) {
        const { width, height } = copiedPage.getSize();
        const cropHeight = Math.max(0, height - order.cropY);
        copiedPage.setCropBox(0, order.cropY, width, cropHeight);
        copiedPage.setMediaBox(0, order.cropY, width, cropHeight);
      }

      singleDoc.addPage(copiedPage);

      const singlePdfBytes = await singleDoc.save();
      this._triggerBlobDownload(new Blob([singlePdfBytes], { type: 'application/pdf' }), filename);

    } catch (err) {
      console.error('Failed to extract single original page:', err);
      this._triggerBlobDownload(new Blob([rawBytes], { type: 'application/pdf' }), order.fileName);
    }
  }

  _triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /* ==========================================================================
     SUMMARY & MANIFEST (VIEW SUMMARY & DOWNLOAD SUMMARY AS PDF)
     ========================================================================== */
  // SKU / product name se pack size pehchano: "Pack of 2", "Pack Of Two", "2 Pack", "Combo of 3", "Set of 2"
  detectPackSize(text) {
    const t = String(text || '').toLowerCase();
    const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    let m = t.match(/(?:pack|combo|set)\s*(?:of)?\s*[-:]?\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
    if (!m) m = t.match(/\b(\d{1,2})\s*[- ]?pack\b/);
    if (!m) return 1;
    const n = words[m[1]] || parseInt(m[1], 10);
    return (n >= 2 && n <= 50) ? n : 1;
  }

  getSummaryData(ordersList = null) {
    const list = ordersList || this.getFilteredOrders().filter(o => o.selected !== false);
    const totalOrders = list.length;
    let totalItems = 0;

    const courierMap = new Map();
    const productMap = new Map();

    list.forEach(order => {
      const ordQty = Math.max(1, parseInt(order.quantity, 10) || 1);
      totalItems += ordQty;

      // Courier breakdown
      const courierName = (order.courier || 'Unassigned').trim();
      if (!courierMap.has(courierName)) {
        courierMap.set(courierName, {
          name: courierName,
          ordersCount: 0,
          totalQty: 0,
          orderIds: []
        });
      }
      const cEntry = courierMap.get(courierName);
      cEntry.ordersCount += 1;
      cEntry.totalQty += ordQty;
      if (order.orderId && !cEntry.orderIds.includes(order.orderId)) {
        cEntry.orderIds.push(order.orderId);
      }

      // Product breakdown: proper product name + SKU alag-alag, pack size ke saath
      const addProduct = (itemSku, itemName, qty) => {
        const sku = (itemSku || '').trim();
        let name = (itemName || '').trim();
        // Invoice wala pura product name SKU se lamba ho to wahi proper naam hai
        // (sirf tab jab order mein ek hi product ho, warna naam galat item par lag jayega)
        const distinctSkus = new Set((order.items || []).map(i => (i.sku || '').trim().toUpperCase()).filter(Boolean));
        const orderName = distinctSkus.size <= 1 ? (order.productName || '').trim() : '';
        if (orderName && orderName.length > name.length && orderName.toUpperCase() !== sku.toUpperCase()) {
          name = orderName;
        }
        name = name.replace(/&amp;/gi, '&').replace(/\s*\(\d{1,2}\)\s*$/, '').trim();
        if (!name) name = sku || 'Unspecified';
        const key = (sku || name).toUpperCase();
        const packSize = Math.max(this.detectPackSize(sku), this.detectPackSize(name));
        if (!productMap.has(key)) {
          productMap.set(key, {
            key,
            displayName: name,
            sku,
            name,
            packSize,
            packLabel: packSize > 1 ? `Pack of ${packSize}` : (/combo/i.test(sku + ' ' + name) ? 'Combo' : 'Single'),
            totalQty: 0,
            ordersCount: 0,
            orderIds: []
          });
        }
        const pEntry = productMap.get(key);
        if (name.length > (pEntry.name || '').length) {
          pEntry.name = name;
          pEntry.displayName = name;
        }
        if (packSize > pEntry.packSize) {
          pEntry.packSize = packSize;
          pEntry.packLabel = `Pack of ${packSize}`;
        }
        pEntry.totalQty += qty;
        pEntry.ordersCount += 1;
        if (order.orderId && !pEntry.orderIds.includes(order.orderId)) {
          pEntry.orderIds.push(order.orderId);
        }
      };

      if (order.items && Array.isArray(order.items) && order.items.length > 0) {
        order.items.forEach(it => {
          addProduct(it.sku || order.sku || '', it.name || '', Math.max(1, parseInt(it.qty, 10) || 1));
        });
      } else {
        addProduct(order.sku || '', order.productName || '', ordQty);
      }
    });

    // Line-wise quantity order: sabse zyada quantity sabse upar (courier + product dono)
    const products = Array.from(productMap.values()).sort((a, b) => b.totalQty - a.totalQty || b.ordersCount - a.ordersCount || a.displayName.localeCompare(b.displayName));
    const couriers = Array.from(courierMap.values()).sort((a, b) => b.totalQty - a.totalQty || b.ordersCount - a.ordersCount || a.name.localeCompare(b.name));

    return {
      totalOrders,
      uniqueProducts: products.length,
      totalItems,
      couriers,
      products,
      generatedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
    };
  }

  openSummaryModal() {
    if (!this.summaryModal || !this.summaryModalBody) return;

    const filtered = this.getFilteredOrders().filter(o => o.selected !== false);
    if (filtered.length === 0) {
      alert("No selected orders to summarize. Please load or select at least one order.");
      return;
    }

    this.summaryCourierFilter = 'All';
    this.renderSummaryModalContent();
    this.summaryModal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    document.documentElement.classList.add('modal-open');
  }

  // Summary ke liye orders: selected + courier button filter
  getSummaryOrders() {
    const list = this.getFilteredOrders().filter(o => o.selected !== false);
    const f = this.summaryCourierFilter || 'All';
    if (f === 'All') return list;
    return list.filter(o => (o.courier || 'Unassigned').trim() === f);
  }

  renderSummaryModalContent() {
    if (!this.summaryModalBody) return;

    const allSummary = this.getSummaryData();
    const summary = this.getSummaryData(this.getSummaryOrders());
    const activeCourier = this.summaryCourierFilter || 'All';
    const chipStyle = (active) => active
      ? 'background: #0066FF; color: #ffffff; border: 1px solid #0066FF;'
      : 'background: #ffffff; color: #334155; border: 1px solid #cbd5e1;';
    let courierChipsHtml = `<button type="button" class="summary-courier-chip" data-courier="All" style="${chipStyle(activeCourier === 'All')} border-radius: 999px; padding: 6px 14px; font-size: 0.82rem; font-weight: 700; cursor: pointer;">All Couriers (${allSummary.totalOrders})</button>`;
    allSummary.couriers.forEach(c => {
      courierChipsHtml += `<button type="button" class="summary-courier-chip" data-courier="${this.escapeHtml(c.name)}" style="${chipStyle(activeCourier === c.name)} border-radius: 999px; padding: 6px 14px; font-size: 0.82rem; font-weight: 700; cursor: pointer;">${this.escapeHtml(c.name)} (${c.ordersCount})</button>`;
    });
    if (summary.totalOrders === 0) {
      this.summaryModalBody.innerHTML = `
        <div style="text-align: center; padding: 2rem; color: #64748b;">
          <p>No active orders selected to display in summary.</p>
        </div>
      `;
      return;
    }

    let courierRowsHtml = '';
    summary.couriers.forEach(c => {
      const sharePct = summary.totalOrders > 0 ? ((c.ordersCount / summary.totalOrders) * 100).toFixed(1) + '%' : '0%';
      courierRowsHtml += `
        <tr>
          <td><strong style="color: #0f172a;">${this.escapeHtml(c.name)}</strong></td>
          <td style="text-align: center;"><span class="summary-orders-pill">${c.ordersCount}</span></td>
          <td style="text-align: center;"><span class="summary-qty-pill">${c.totalQty} Units</span></td>
          <td style="text-align: center; color: #64748b; font-weight: 600;">${sharePct}</td>
        </tr>
      `;
    });

    let productRowsHtml = '';
    summary.products.forEach((p, idx) => {
      const packBadge = (p.packSize > 1 || p.packLabel === 'Combo')
        ? `<span style="display: inline-block; background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; border-radius: 999px; padding: 2px 10px; font-size: 0.78rem; font-weight: 700; white-space: nowrap;">${this.escapeHtml(p.packLabel)}</span>`
        : `<span style="display: inline-block; background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; border-radius: 999px; padding: 2px 10px; font-size: 0.78rem; font-weight: 600; white-space: nowrap;">Single</span>`;
      productRowsHtml += `
        <tr>
          <td style="text-align: center; color: #94a3b8; font-weight: 600;">${idx + 1}</td>
          <td><div class="summary-product-name">${this.escapeHtml(p.name || p.displayName)}</div></td>
          <td><span style="display: inline-block; font-family: ui-monospace, monospace; font-size: 0.82rem; font-weight: 700; color: #1d4ed8; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 2px 8px; word-break: break-word;">${this.escapeHtml(p.sku || '-')}</span></td>
          <td style="text-align: center;">${packBadge}</td>
          <td style="text-align: center;"><span class="summary-orders-pill">${p.ordersCount}</span></td>
          <td style="text-align: center;"><span class="summary-qty-pill">${p.totalQty} Units</span></td>
        </tr>
      `;
    });

    this.summaryModalBody.innerHTML = `
      <div class="summary-modal-content" style="background: #ffffff;">
        <!-- Courier Filter Buttons -->
        <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px;">
          ${courierChipsHtml}
        </div>
        <!-- KPI Metrics Grid -->
        <div class="summary-kpi-grid">
          <div class="summary-kpi-card">
            <div class="summary-kpi-label">Total Orders</div>
            <div class="summary-kpi-value">${summary.totalOrders}</div>
            <div class="summary-kpi-sub">Verified Shipping Labels</div>
          </div>
          <div class="summary-kpi-card">
            <div class="summary-kpi-label">Distinct Products</div>
            <div class="summary-kpi-value">${summary.uniqueProducts}</div>
            <div class="summary-kpi-sub">Unique SKUs &amp; Titles</div>
          </div>
          <div class="summary-kpi-card">
            <div class="summary-kpi-label">Total Items (Qty Sum)</div>
            <div class="summary-kpi-value">${summary.totalItems}</div>
            <div class="summary-kpi-sub">Exact Summed Quantities</div>
          </div>
          <div class="summary-kpi-card">
            <div class="summary-kpi-label">Couriers Detected</div>
            <div class="summary-kpi-value">${summary.couriers.length}</div>
            <div class="summary-kpi-sub">Logistics Partners</div>
          </div>
        </div>

        <!-- Section 1: Courier Distribution -->
        <div class="summary-section-heading">
          <h4>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0066FF" stroke-width="2.5"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
            Courier Summary Breakdown
          </h4>
          <span class="summary-section-count">${summary.couriers.length} Courier Partner(s)</span>
        </div>
        <div class="summary-table-wrapper">
          <table class="summary-table">
            <thead>
              <tr>
                <th>Courier Name</th>
                <th style="text-align: center;">Orders</th>
                <th style="text-align: center;">Total Items</th>
                <th style="text-align: center;">Share %</th>
              </tr>
            </thead>
            <tbody>
              ${courierRowsHtml}
            </tbody>
          </table>
        </div>

        <!-- Section 2: Product Breakdown with Exact Summed Quantities -->
        <div class="summary-section-heading">
          <h4>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0066FF" stroke-width="2.5"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path><line x1="3" y1="6" x2="21" y2="6"></line><path d="M16 10a4 4 0 0 1-8 0"></path></svg>
            Product Manifest &amp; Exact Total Quantities
          </h4>
          <span class="summary-section-count">${summary.products.length} Products | ${summary.totalItems} Total Units</span>
        </div>
        <div class="summary-table-wrapper">
          <table class="summary-table">
            <thead>
              <tr>
                <th style="width: 36px; text-align: center;">#</th>
                <th style="width: 42%;">Product Name</th>
                <th style="width: 22%;">SKU</th>
                <th style="width: 100px; text-align: center;">Pack</th>
                <th style="width: 76px; text-align: center;">Orders</th>
                <th style="width: 110px; text-align: center;">Total Quantity (Sum)</th>
              </tr>
            </thead>
            <tbody>
              ${productRowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    `;

    this.summaryModalBody.querySelectorAll('.summary-courier-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        this.summaryCourierFilter = chip.getAttribute('data-courier') || 'All';
        this.renderSummaryModalContent();
      });
    });
  }

  async generateSummaryPDF() {
    const summary = this.getSummaryData(this.getSummaryOrders());
    if (summary.totalOrders === 0) {
      alert("No selected orders to download summary for. Please load or select at least one order.");
      return;
    }

    if (!window.PDFLib) {
      alert("PDF library not loaded. Please refresh the page and try again.");
      return;
    }

    try {
      const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
      const pdfDoc = await PDFDocument.create();
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

      // ShipCrop logo (na mile to bina logo ke bhi PDF ban jaye)
      let logoImg = null;
      try {
        const logoBytes = await fetch('assets/shipcrop-icon.png').then(r => r.ok ? r.arrayBuffer() : null);
        if (logoBytes) logoImg = await pdfDoc.embedPng(logoBytes);
      } catch (e) { /* logo optional */ }

      const PAGE_WIDTH = 595.28;
      const PAGE_HEIGHT = 841.89;
      const MARGIN = 40;
      const CONTENT_WIDTH = PAGE_WIDTH - (MARGIN * 2);
      const BLUE = rgb(0 / 255, 102 / 255, 255 / 255);
      const DARK = rgb(15 / 255, 23 / 255, 42 / 255);
      const GREY = rgb(100 / 255, 116 / 255, 139 / 255);
      const LIGHT = rgb(248 / 255, 250 / 255, 252 / 255);
      const BORDER = rgb(226 / 255, 232 / 255, 240 / 255);
      const courierFilter = this.summaryCourierFilter || 'All';

      const pagesList = [];
      let currentPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      pagesList.push(currentPage);
      let y = PAGE_HEIGHT - MARGIN;

      const clean = (t) => String(t || '').replace(/[^\x20-\x7E]/g, '').trim();
      const fit = (t, max) => { t = clean(t); return t.length > max ? t.slice(0, max - 3) + '...' : t; };

      // ===== Header: logo + ShipCrop pehchan =====
      if (logoImg) {
        currentPage.drawImage(logoImg, { x: MARGIN, y: y - 40, width: 40, height: 40 });
      }
      const titleX = MARGIN + (logoImg ? 50 : 0);
      currentPage.drawText('ShipCrop', { x: titleX, y: y - 18, size: 19, font: fontBold, color: DARK });
      currentPage.drawText('Courier & Order Summary', { x: titleX, y: y - 33, size: 9.5, font: fontRegular, color: GREY });

      const dateText = summary.generatedAt;
      const dateW = fontRegular.widthOfTextAtSize(dateText, 8.5);
      currentPage.drawText(dateText, { x: PAGE_WIDTH - MARGIN - dateW, y: y - 18, size: 8.5, font: fontRegular, color: GREY });
      const siteText = 'shipcrop.com';
      const siteW = fontBold.widthOfTextAtSize(siteText, 9);
      currentPage.drawText(siteText, { x: PAGE_WIDTH - MARGIN - siteW, y: y - 33, size: 9, font: fontBold, color: BLUE });

      y -= 52;
      currentPage.drawRectangle({ x: MARGIN, y: y - 2.5, width: CONTENT_WIDTH, height: 2.5, color: BLUE });
      y -= 16;

      if (courierFilter !== 'All') {
        currentPage.drawText(`Courier: ${clean(courierFilter)} only`, { x: MARGIN, y, size: 10, font: fontBold, color: BLUE });
        y -= 16;
      }

      // ===== KPI cards =====
      const cardWidth = (CONTENT_WIDTH - 24) / 4;
      const cardHeight = 46;
      const statsList = [
        { label: 'TOTAL ORDERS', val: String(summary.totalOrders) },
        { label: 'PRODUCTS', val: String(summary.uniqueProducts) },
        { label: 'TOTAL ITEMS', val: String(summary.totalItems) },
        { label: 'COURIERS', val: String(summary.couriers.length) }
      ];
      statsList.forEach((st, idx) => {
        const cx = MARGIN + idx * (cardWidth + 8);
        currentPage.drawRectangle({
          x: cx, y: y - cardHeight, width: cardWidth, height: cardHeight,
          color: LIGHT, borderColor: BORDER, borderWidth: 1
        });
        currentPage.drawRectangle({ x: cx, y: y - 3, width: cardWidth, height: 3, color: BLUE });
        currentPage.drawText(st.label, { x: cx + 10, y: y - 16, size: 7, font: fontBold, color: GREY });
        currentPage.drawText(st.val, { x: cx + 10, y: y - 37, size: 16, font: fontBold, color: DARK });
      });
      y -= (cardHeight + 22);

      const sectionTitle = (text) => {
        currentPage.drawText(text, { x: MARGIN, y, size: 11, font: fontBold, color: DARK });
        y -= 8;
        currentPage.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.7, color: BORDER });
        y -= 6;
      };

      const tableHeader = (cols) => {
        currentPage.drawRectangle({ x: MARGIN, y: y - 18, width: CONTENT_WIDTH, height: 18, color: rgb(239 / 255, 246 / 255, 255 / 255) });
        cols.forEach(c => {
          currentPage.drawText(c.label, { x: MARGIN + c.x, y: y - 13, size: 7.5, font: fontBold, color: rgb(30 / 255, 64 / 255, 175 / 255) });
        });
        y -= 18;
      };

      const newPageIfNeeded = (need) => {
        if (y < MARGIN + need) {
          currentPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
          pagesList.push(currentPage);
          y = PAGE_HEIGHT - MARGIN;
          if (logoImg) currentPage.drawImage(logoImg, { x: MARGIN, y: y - 24, width: 24, height: 24 });
          currentPage.drawText('ShipCrop - Summary (Continued)', {
            x: MARGIN + (logoImg ? 32 : 0), y: y - 16, size: 10, font: fontBold, color: DARK
          });
          y -= 38;
          return true;
        }
        return false;
      };

      // ===== Section 1: Courier Summary (Order ID nahi) =====
      sectionTitle('Courier Summary');
      const courierCols = [
        { label: 'COURIER', x: 10 },
        { label: 'ORDERS', x: 240 },
        { label: 'TOTAL ITEMS', x: 320 },
        { label: 'SHARE', x: 430 }
      ];
      tableHeader(courierCols);
      summary.couriers.forEach((c, idx) => {
        if (newPageIfNeeded(30)) tableHeader(courierCols);
        const share = summary.totalOrders > 0 ? ((c.ordersCount / summary.totalOrders) * 100).toFixed(1) + '%' : '0%';
        currentPage.drawRectangle({
          x: MARGIN, y: y - 21, width: CONTENT_WIDTH, height: 21,
          color: idx % 2 === 0 ? rgb(1, 1, 1) : LIGHT, borderColor: BORDER, borderWidth: 0.5
        });
        currentPage.drawText(fit(c.name, 34), { x: MARGIN + 10, y: y - 14.5, size: 9, font: fontBold, color: DARK });
        currentPage.drawText(String(c.ordersCount), { x: MARGIN + 240, y: y - 14.5, size: 9, font: fontRegular, color: DARK });
        currentPage.drawText(`${c.totalQty} Units`, { x: MARGIN + 320, y: y - 14.5, size: 9, font: fontBold, color: BLUE });
        currentPage.drawText(share, { x: MARGIN + 430, y: y - 14.5, size: 9, font: fontRegular, color: GREY });
        y -= 21;
      });

      y -= 20;

      // ===== Section 2: Product Manifest (Order ID nahi) =====
      newPageIfNeeded(80);
      sectionTitle(`Product Manifest  (${summary.products.length} Products | ${summary.totalItems} Total Units)`);
      const prodCols = [
        { label: '#', x: 8 },
        { label: 'PRODUCT NAME', x: 30 },
        { label: 'SKU', x: 262 },
        { label: 'PACK', x: 352 },
        { label: 'ORDERS', x: 412 },
        { label: 'TOTAL QTY', x: 462 }
      ];
      tableHeader(prodCols);
      summary.products.forEach((p, idx) => {
        if (newPageIfNeeded(30)) tableHeader(prodCols);
        currentPage.drawRectangle({
          x: MARGIN, y: y - 21, width: CONTENT_WIDTH, height: 21,
          color: idx % 2 === 0 ? rgb(1, 1, 1) : LIGHT, borderColor: BORDER, borderWidth: 0.5
        });
        currentPage.drawText(String(idx + 1), { x: MARGIN + 8, y: y - 14.5, size: 8, font: fontRegular, color: GREY });
        currentPage.drawText(fit(p.name || p.displayName, 40), { x: MARGIN + 30, y: y - 14.5, size: 8.5, font: fontBold, color: DARK });
        currentPage.drawText(fit(p.sku || '-', 16), { x: MARGIN + 262, y: y - 14.5, size: 8, font: fontBold, color: rgb(29 / 255, 78 / 255, 216 / 255) });
        const isPack = p.packSize > 1 || p.packLabel === 'Combo';
        currentPage.drawText(clean(p.packLabel || 'Single'), {
          x: MARGIN + 352, y: y - 14.5, size: 8,
          font: isPack ? fontBold : fontRegular,
          color: isPack ? rgb(146 / 255, 64 / 255, 14 / 255) : GREY
        });
        currentPage.drawText(String(p.ordersCount), { x: MARGIN + 412, y: y - 14.5, size: 8.5, font: fontRegular, color: DARK });
        currentPage.drawText(`${p.totalQty} Units`, { x: MARGIN + 462, y: y - 14.5, size: 8.5, font: fontBold, color: BLUE });
        y -= 21;
      });

      // ===== Footer har page par =====
      const totalPages = pagesList.length;
      pagesList.forEach((p, idx) => {
        p.drawLine({ start: { x: MARGIN, y: MARGIN - 6 }, end: { x: PAGE_WIDTH - MARGIN, y: MARGIN - 6 }, thickness: 0.7, color: BORDER });
        p.drawText('ShipCrop.com', {
          x: MARGIN, y: MARGIN - 18, size: 7.5, font: fontRegular, color: GREY
        });
        const pageText = `Page ${idx + 1} of ${totalPages}`;
        const pw = fontRegular.widthOfTextAtSize(pageText, 7.5);
        p.drawText(pageText, { x: PAGE_WIDTH - MARGIN - pw, y: MARGIN - 18, size: 7.5, font: fontRegular, color: GREY });
      });

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const tag = this._downloadTagForOrders(this.getSummaryOrders(), courierFilter);
      this._triggerBlobDownload(blob, `ShipCrop_${tag}_Summary.pdf`);

    } catch (err) {
      console.error('Failed to generate Summary PDF:', err);
      alert('Failed to generate Summary PDF: ' + err.message);
    }
  }

  exportCSV() {
    const summary = this.getSummaryData(this.getSummaryOrders());
    if (summary.totalOrders === 0 || summary.products.length === 0) {
      alert("No active orders or products to export. Please load or select orders first.");
      return;
    }

    const escapeCsvField = (val) => {
      if (val === null || val === undefined) return '""';
      const str = String(val);
      if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return `"${str}"`;
    };

    // Header: accurate product names, occurrence counts, total quantities, and order ID lists
    const headers = [
      'Product Name',
      'SKU',
      'Pack',
      'Orders',
      'Total Quantity',
      'Order ID List'
    ];

    const rows = [headers.map(escapeCsvField).join(',')];

    summary.products.forEach(p => {
      const prodName = (p.name && p.name !== 'Unspecified') ? p.name : (p.displayName || 'Unspecified');
      const occurrenceCount = p.ordersCount;
      const totalQuantity = p.totalQty;
      const orderIds = p.orderIds.join(', ');

      const row = [
        escapeCsvField(prodName),
        escapeCsvField(p.sku || ''),
        escapeCsvField(p.packLabel || 'Single'),
        escapeCsvField(occurrenceCount),
        escapeCsvField(totalQuantity),
        escapeCsvField(orderIds)
      ];
      rows.push(row.join(','));
    });

    const csvContent = '\uFEFF' + rows.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const filename = `ShipCrop_${this._downloadTagForOrders(this.getSummaryOrders(), this.summaryCourierFilter)}_Summary.csv`;
    this._triggerBlobDownload(blob, filename);
  }

  copySummaryText() {
    const summary = this.getSummaryData(this.getSummaryOrders());
    if (summary.totalOrders === 0) return;

    let text = `SHIP CROP COURIER & PRODUCT SUMMARY\n`;
    text += `Generated: ${summary.generatedAt}\n`;
    text += `Total Orders: ${summary.totalOrders} | Distinct Products: ${summary.uniqueProducts} | Total Units: ${summary.totalItems}\n`;
    text += `=================================================================\n\n`;

    text += `1. COURIER BREAKDOWN:\n`;
    summary.couriers.forEach(c => {
      const share = ((c.ordersCount / summary.totalOrders) * 100).toFixed(1) + '%';
      text += `   - ${c.name}: ${c.ordersCount} Orders | ${c.totalQty} Units (${share})\n`;
    });
    text += `\n`;

    text += `2. PRODUCT BREAKDOWN (EXACT TOTAL QUANTITIES SUMMED):\n`;
    summary.products.forEach((p, idx) => {
      text += `   ${idx + 1}. ${p.name || p.displayName} [SKU: ${p.sku || '-'} | ${p.packLabel || 'Single'}] => Total Qty: ${p.totalQty} Units across ${p.ordersCount} order(s)\n`;
    });

    navigator.clipboard.writeText(text).then(() => {
      alert('Courier & Product Summary copied to clipboard!');
    }).catch(() => {
      alert('Could not copy to clipboard.');
    });
  }

  printManifest() {
    window.print();
  }

  /* ==========================================================================
     CLEAR & BATCH RESET (REQUIREMENT 1)
     ========================================================================== */
  clearAll() {
    if (!confirm('Are you sure you want to clear all loaded orders?')) return;
    this.resetBatch();
  }

  /**
   * Automatically clears completed batch after successful download.
   * Resets table, counters, filters, selections, and temporary storage.
   * Returns to the initial upload screen.
   * NEVER deletes local user files.
   */
  async resetBatch() {
    this.orders = [];
    this.filesMap.clear();
    this.pdfDocsMap.clear();
    this.searchQuery = '';
    this.activeFilterCourier = 'ALL';
    if (this.searchInput) this.searchInput.value = '';

    await this.storage.clearStore('appState');
    await this.storage.clearStore('pdfFiles');
    try {
      await this.storage.setItem('appState', 'activeTab', this.activeTab);
      localStorage.setItem('shipcrop_orderflow_active_tab', this.activeTab);
    } catch (e) {}

    this.updateTabUI();
    this.updateStateView();
    this.render();
  }

  /* ==========================================================================
     ORGANIZED MASTER PDF GENERATION (REQUIREMENT 1 & 6)
     ========================================================================== */
  async generateProductWisePDF() {
    const selectedOrders = this.getFilteredOrders().filter(o => o.selected !== false);

    if (selectedOrders.length === 0) {
      alert("Please select at least one order to organize.");
      return;
    }

    if (!window.PDFLib) {
      alert("PDF library is not loaded. Please wait or reload.");
      return;
    }

    if (this.isProcessing) return;
    this.isProcessing = true;
    this.processingStartTime = performance.now();
    this.showProgress(true);

    this.updateProgressDashboard({
      stage: 'processing',
      percent: 10,
      fileName: 'Organizing Batch',
      totalFiles: 1,
      fileIdx: 1,
      message: 'Grouping and sorting selected orders by courier...'
    });

    try {
      const { PDFDocument } = window.PDFLib;
      
      this.updateProgressDashboard({
        stage: 'generating',
        percent: 25,
        fileName: 'Master Document',
        totalFiles: 1,
        fileIdx: 1,
        message: 'Creating Organized Master PDF...'
      });

      const masterDoc = await PDFDocument.create();
      let processed = 0;
      const totalPages = selectedOrders.length;
      
      const pdfLibDocCache = new Map();
      const srcDocEntries = new Map();
      for (let oIdx = 0; oIdx < selectedOrders.length; oIdx++) {
        const order = selectedOrders[oIdx];
        const rawBytes = this.filesMap.get(order.fileName);
        if (!rawBytes) continue;

        let srcDoc = pdfLibDocCache.get(order.fileName);
        if (!srcDoc) {
          srcDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
          pdfLibDocCache.set(order.fileName, srcDoc);
        }

        if (!srcDocEntries.has(srcDoc)) {
          srcDocEntries.set(srcDoc, []);
        }
        srcDocEntries.get(srcDoc).push({ pIdx: order.pageNumber - 1, listIndex: oIdx, order });
      }

      const copiedPagesByIndex = new Array(selectedOrders.length);
      for (const [srcDoc, entries] of srcDocEntries.entries()) {
        const pageIndices = entries.map(e => e.pIdx);
        const copiedList = await masterDoc.copyPages(srcDoc, pageIndices);
        entries.forEach((entry, i) => {
          copiedPagesByIndex[entry.listIndex] = {
            page: copiedList[i],
            order: entry.order
          };
        });
      }

      for (let oIdx = 0; oIdx < selectedOrders.length; oIdx++) {
        const item = copiedPagesByIndex[oIdx];
        if (!item || !item.page) continue;
        const copiedPage = item.page;
        const order = item.order;

        if (order.cropY) {
          const { width, height } = copiedPage.getSize();
          const cropHeight = Math.max(0, height - order.cropY);
          copiedPage.setCropBox(0, order.cropY, width, cropHeight);
          copiedPage.setMediaBox(0, order.cropY, width, cropHeight);
        }

        masterDoc.addPage(copiedPage);
        processed++;
        const percent = 30 + Math.round((processed / Math.max(1, totalPages)) * 60);

        this.updateProgressDashboard({
          stage: 'generating',
          percent,
          fileName: order.fileName || 'Master Document',
          pageNum: processed,
          totalPages,
          message: `Arranging & merging page ${processed} of ${totalPages}...`
        });

        if (oIdx % 3 === 0) {
          await new Promise(r => setTimeout(r, 0));
        }
      }
      
      this.updateProgressDashboard({
        stage: 'generating',
        percent: 94,
        fileName: 'Master Document',
        pageNum: totalPages,
        totalPages,
        message: 'Saving finalized Organized PDF...'
      });

      const masterPdfBytes = await masterDoc.save({ useObjectStreams: true });

      // Output Verification
      if (!masterPdfBytes || masterPdfBytes.byteLength < 500) {
        throw new Error('Organized PDF output is corrupt or empty.');
      }
      const verifyDoc = await PDFDocument.load(masterPdfBytes, { ignoreEncryption: true });
      if (verifyDoc.getPageCount() !== totalPages) {
        throw new Error(`Output verification failed: expected ${totalPages} pages, got ${verifyDoc.getPageCount()}`);
      }
      
      pdfLibDocCache.clear();

      const blob = new Blob([masterPdfBytes], { type: 'application/pdf' });
      const downloadFilename = `ShipCrop_${this._downloadTagForOrders(selectedOrders, this.activeFilterCourier)}_Labels.pdf`;
      this._triggerBlobDownload(blob, downloadFilename);

      const genElapsed = ((performance.now() - this.processingStartTime) / 1000).toFixed(1);
      this.updateProgressDashboard({
        stage: 'completed',
        percent: 100,
        fileName: downloadFilename,
        pageNum: totalPages,
        totalPages,
        message: `Completed! Generated ${totalPages} pages in ${genElapsed}s. Download started.`
      });

      // Clear Mode handling
      if (this.clearMode === 'auto') {
        const downloadedIds = new Set(selectedOrders.map(o => o.id));
        this.orders = this.orders.filter(o => !downloadedIds.has(o.id));

        const remainingFileNames = new Set(this.orders.map(o => o.fileName));
        for (const fName of Array.from(this.filesMap.keys())) {
          if (!remainingFileNames.has(fName)) {
            this.filesMap.delete(fName);
            this.pdfDocsMap.delete(fName);
          }
        }

        if (this.orders.length === 0) {
          await this.resetBatch();
        } else {
          const hasCurrentCourier = this.orders.some(o => (o.courier || 'Other') === this.activeFilterCourier);
          if (!hasCurrentCourier) {
            this.activeFilterCourier = 'ALL';
          }
          this.updateStateView();
          this.render();
          await this.persistCurrentState();
        }
      } else {
        console.log(`[OrderFlow] Manual Clear mode active: retained ${this.orders.length} orders in workspace.`);
      }

    } catch (err) {
      console.error('PDF Generation Error:', err);
      this.updateProgressDashboard({
        stage: 'failed',
        percent: 100,
        message: 'PDF generation failed.',
        error: err
      });
      alert(`Error generating PDF: ${err.message || 'Check console'}`);
    } finally {
      this.isProcessing = false;
      setTimeout(() => {
        this.showProgress(false);
        this.updateStateView();
        this.render();
      }, 700);
    }
  }

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

/* ==========================================================================
     MULTI-PLATFORM SHIPMENT LABEL DETECTION & ORGANIZER (PHASE 1)
     ========================================================================== */
  async runPlatformOrganizer() {
    if (!this.filesMap || this.filesMap.size === 0) {
      this.renderPlatformOrganizer();
      return;
    }
    if (typeof ShipCropPlatformOrganizer === 'undefined') {
      console.warn('ShipCropPlatformOrganizer not loaded yet.');
      return;
    }

    const fileList = [];
    for (const [name, buffer] of this.filesMap.entries()) {
      fileList.push({ name, buffer });
    }

    if (!this.platformOrganizer) {
      this.platformOrganizer = new ShipCropPlatformOrganizer();
    }

    this.showProgress(true);
    this.updateProgressDashboard({
      stage: 'detecting',
      percent: 15,
      fileName: 'Multi-Platform Organizer',
      fileIdx: 1,
      totalFiles: fileList.length,
      message: `Scanning ${fileList.length} files for Meesho, Amazon, Flipkart, Healthmug...`
    });

    try {
      const summary = await this.platformOrganizer.processMultiplePdfs(
        fileList,
        (pct, msg, details) => {
          this.updateProgressDashboard({
            stage: pct < 75 ? 'detecting' : 'generating',
            percent: pct,
            fileName: 'Organizing Platforms',
            message: msg
          });
        },
        {
          pdfjsLib: window.pdfjsLib,
          PDFLib: window.PDFLib,
          JSZip: window.JSZip,
          forceBlob: true
        }
      );

      this.platformOrganizerSummary = summary;
      this.renderPlatformOrganizer();
    } catch (err) {
      console.error('[OrderFlow] Platform organizer error:', err);
      alert('Error organizing platforms: ' + (err.message || err));
    } finally {
      this.showProgress(false);
    }
  }

  renderPlatformOrganizer() {
    if (!this.platformOrganizerContainer) return;
    const summary = this.platformOrganizerSummary || (this.platformOrganizer ? this.platformOrganizer.getSummary() : null);

    if (!summary || summary.totalUploadedPdfs === 0) {
      this.platformOrganizerContainer.innerHTML = `
        <div class="no-results-card" style="padding: 3rem 1rem; text-align: center; border: 1px solid var(--gray-200); border-radius: var(--radius-md); background: #ffffff;">
          <h3 style="font-size: 1.25rem; font-weight: 700; color: var(--dark);">Multi-Platform Shipment Organizer</h3>
          <p style="color: var(--gray-500); max-width: 520px; margin: 0.5rem auto 1.5rem;">
            Upload PDF files above containing mixed Meesho, Amazon, Flipkart, or Healthmug shipment labels. The tool will automatically detect platforms, separate them into individual PDFs, and provide one-click ZIP download.
          </p>
          <button type="button" class="of-btn-primary" onclick="document.getElementById('fileInput').click();" style="display: inline-flex; align-items: center; gap: 6px;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
            Select PDF Orders
          </button>
        </div>
      `;
      return;
    }

    const { totalUploadedPdfs, totalLabelsDetected, counts, generatedPdfs, unidentifiedItems } = summary;

    let unidentifiedRows = '';
    if (unidentifiedItems && unidentifiedItems.length > 0) {
      unidentifiedRows = unidentifiedItems.map((item, idx) => `
        <tr>
          <td><strong>#${idx + 1}</strong></td>
          <td>${item.fileName || 'Unknown File'}</td>
          <td style="text-align: center;">Page ${item.pageNumber || 1}</td>
          <td>
            <span class="sc-po-reason-badge ${item.isInvoice ? 'invoice' : 'unsupported'}">
              ${item.isInvoice ? 'Invoice / Summary' : 'Unidentified / Unsupported'}
            </span>
            <span style="font-size: 0.8rem; color: #475569; margin-left: 6px;">${item.reason || ''}</span>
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
            <button type="button" class="sc-po-btn-zip" id="btnPoDownloadZip" ${summary.hasZip ? '' : 'disabled'}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              <span>Download All (ZIP)</span>
            </button>
            <button type="button" class="sc-po-btn-master" id="btnPoDownloadMaster" ${summary.hasMasterPdf ? '' : 'disabled'}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
              <span>Download Master PDF</span>
            </button>
            <button type="button" class="sc-po-btn-master" id="btnPoAddMore">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
              <span>Add PDF</span>
            </button>
            <input type="file" id="poOfAddMoreInput" accept="application/pdf,.pdf" multiple style="display: none;" />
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
            <span class="sc-po-metric-label">Unidentified / Invoices</span>
            <span class="sc-po-metric-val" style="color: ${counts.unidentified > 0 ? '#d97706' : '#16a34a'};">${counts.unidentified}</span>
          </div>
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
            <div class="sc-po-plat-desc">Meesho &amp; Fashnear Delivery Labels</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.meesho}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <button type="button" class="sc-po-btn-download-plat" data-platform="meesho" ${counts.meesho > 0 ? '' : 'disabled'}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              <span>Download Meesho PDF</span>
            </button>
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
            <div class="sc-po-plat-desc">Easy Ship &amp; ATS Logistics Labels</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.amazon}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <button type="button" class="sc-po-btn-download-plat" data-platform="amazon" ${counts.amazon > 0 ? '' : 'disabled'}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              <span>Download Amazon PDF</span>
            </button>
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
            <div class="sc-po-plat-desc">Flipkart &amp; Ekart Logistics Labels</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.flipkart}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <button type="button" class="sc-po-btn-download-plat" data-platform="flipkart" ${counts.flipkart > 0 ? '' : 'disabled'}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              <span>Download Flipkart PDF</span>
            </button>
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
            <div class="sc-po-plat-desc">Healthmug 115 × 163 mm Slips &amp; Slotted SKUs</div>
            <div class="sc-po-plat-count-row">
              <span class="sc-po-plat-count">${counts.healthmug}</span>
              <span class="sc-po-plat-count-unit">labels</span>
            </div>
            <button type="button" class="sc-po-btn-download-plat" data-platform="healthmug" ${counts.healthmug > 0 ? '' : 'disabled'}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              <span>Download Healthmug PDF</span>
            </button>
          </div>
        </div>

        <!-- Unidentified / Invoices Review Section -->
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
            These documents were not classified as Meesho, Amazon, Flipkart, or Healthmug shipment labels (e.g. standalone tax invoices, order summaries, or non-shipping documents). They are never silently discarded.
          </p>

          ${counts.unidentified > 0 ? `
            <div class="sc-po-unidentified-table-wrap">
              <table class="sc-po-unidentified-table">
                <thead>
                  <tr>
                    <th style="width: 40px;">#</th>
                    <th>Source PDF</th>
                    <th style="text-align: center; width: 80px;">Page</th>
                    <th>Classification Reason</th>
                  </tr>
                </thead>
                <tbody>
                  ${unidentifiedRows}
                </tbody>
              </table>
            </div>
          ` : `
            <div style="margin-top: 0.75rem; padding: 0.75rem 1rem; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; font-size: 0.825rem; color: #166534;">
              ✓ All pages in this batch were successfully detected and organized into the 4 supported platforms. Zero unidentified pages.
            </div>
          `}
        </div>
      </div>
    `;

    this.platformOrganizerContainer.innerHTML = html;

    // Attach Action Listeners
    const btnZip = this.platformOrganizerContainer.querySelector('#btnPoDownloadZip');
    if (btnZip) {
      btnZip.addEventListener('click', () => {
        if (this.platformOrganizer?.zipBytes) {
          ShipCropPlatformOrganizer.downloadBytes(
            this.platformOrganizer.zipBytes,
            'ShipCrop_All_Labels.zip',
            'application/zip'
          );
        }
      });
    }

    const btnMaster = this.platformOrganizerContainer.querySelector('#btnPoDownloadMaster');
    if (btnMaster) {
      btnMaster.addEventListener('click', () => {
        if (this.platformOrganizer?.masterPdfBytes) {
          ShipCropPlatformOrganizer.downloadBytes(
            this.platformOrganizer.masterPdfBytes,
            'ShipCrop_All_Labels.pdf',
            'application/pdf'
          );
        }
      });
    }

    const btnAddMore = this.platformOrganizerContainer.querySelector('#btnPoAddMore');
    const inputAddMore = this.platformOrganizerContainer.querySelector('#poOfAddMoreInput');
    if (btnAddMore && inputAddMore) {
      btnAddMore.addEventListener('click', () => {
        inputAddMore.value = '';
        inputAddMore.click();
      });
      inputAddMore.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await this.handleFiles(Array.from(e.target.files));
        }
      });
    }

    this.platformOrganizerContainer.querySelectorAll('.sc-po-btn-download-plat').forEach(btn => {
      btn.addEventListener('click', () => {
        const platId = btn.getAttribute('data-platform');
        const genObj = this.platformOrganizer?.generatedPdfs?.[platId];
        if (genObj && genObj.bytes) {
          ShipCropPlatformOrganizer.downloadBytes(genObj.bytes, genObj.fileName, 'application/pdf');
        }
      });
    });
  }
}

// Global initialization
document.addEventListener('DOMContentLoaded', () => {
  window.orderFlowApp = new OrderFlowApp();
});
