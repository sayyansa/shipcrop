// ShipCrop logo progress ring helper (sab PDF tools ke liye)
window.updateShipCropRing = function (ringId, pctId, pct) {
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const ring = document.getElementById(ringId);
  if (ring) ring.style.background = `conic-gradient(#0066FF 0 ${p}%, #e2e8f0 ${p}% 100%)`;
  const label = document.getElementById(pctId);
  if (label) label.textContent = `${p}%`;
};

/**
 * ==============================================================================
 * ShipCrop - All PDF Tools Engine
 * 100% Client-Side, High Performance, Privacy-First PDF Suite
 * Powered by pdf-lib, pdfjs-dist, and JSZip
 * ==============================================================================
 */

(function () {
  'use strict';

  // Helper: Download a Uint8Array / Blob as a file
  function triggerDownload(blobOrBytes, filename, mimeType = 'application/pdf') {
    if (typeof window !== 'undefined' && typeof window._customTriggerDownload === 'function') {
      return window._customTriggerDownload(blobOrBytes, filename, mimeType);
    }
    const blob = blobOrBytes instanceof Blob ? blobOrBytes : new Blob([blobOrBytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);

    // Non-blocking real-time telemetry ping
    try {
      fetch('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: (filename && filename.toLowerCase().includes('flipkart')) ? 'flipkart' : ((filename && filename.toLowerCase().includes('meesho')) ? 'meesho' : 'amazon'),
          count: 1,
          speedMs: 650
        })
      }).catch(() => {});
    } catch (e) {}
  }

  // Helper: Format bytes to human readable string
  function formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  // ============================================================================
  // INDEXEDDB STORAGE FOR PDF TOOLS REFRESH PERSISTENCE
  // ============================================================================
  window.ToolsIDB = class ToolsIDB {
    static get dbName() { return 'ShipCropPDFToolsDB'; }
    static get storeName() { return 'ToolFiles'; }
    static get version() { return 1; }

    static async openDB() {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(this.dbName, this.version);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
        request.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName, { keyPath: 'toolId' });
          }
        };
      });
    }

    static async saveToolFiles(toolId, files) {
      try {
        if (!files || files.length === 0) return;
        const totalSize = files.reduce((acc, f) => acc + (f.size || 0), 0);
        if (files.length > 25 || totalSize > 40 * 1024 * 1024) return;

        const db = await this.openDB();
        const records = [];
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const arrayBuffer = await file.arrayBuffer();
          records.push({
            name: file.name,
            type: file.type || 'application/pdf',
            size: file.size,
            lastModified: file.lastModified,
            buffer: arrayBuffer
          });
        }
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.put({ toolId, files: records, savedAt: Date.now() });
        return new Promise((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (e) {
        console.error(`ToolsIDB save failed for ${toolId}:`, e);
      }
    }

    static async loadToolFiles(toolId) {
      try {
        const db = await this.openDB();
        const tx = db.transaction(this.storeName, 'readonly');
        const store = tx.objectStore(this.storeName);
        const request = store.get(toolId);
        return new Promise((resolve, reject) => {
          request.onsuccess = () => {
            const rec = request.result;
            if (!rec || !rec.files || !rec.files.length) {
              resolve([]);
              return;
            }
            const files = rec.files.map(f => new File([f.buffer], f.name, {
              type: f.type,
              lastModified: f.lastModified
            }));
            resolve(files);
          };
          request.onerror = () => reject(request.error);
        });
      } catch (e) {
        console.error(`ToolsIDB load failed for ${toolId}:`, e);
        return [];
      }
    }

    static async clearToolFiles(toolId) {
      try {
        const db = await this.openDB();
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.delete(toolId);
        return new Promise((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (e) {
        console.error(`ToolsIDB clear failed for ${toolId}:`, e);
      }
    }
  };

  // ============================================================================
  // TAB & HUB NAVIGATION CONTROLLER
  // ============================================================================
  class ToolsNavController {
    constructor() {
      this.tabs = document.querySelectorAll('.tool-tab-btn');
      this.breadcrumbBar = document.getElementById('toolBreadcrumbBar');
      this.breadcrumbCurrent = document.getElementById('toolBreadcrumbCurrent');
      this.btnBack = document.getElementById('btnBackToOverview');
      this.hubCards = document.querySelectorAll('.tool-hub-card');

      this.panels = {
        overview: document.getElementById('panelOverview'),
        orderflow: document.getElementById('panelOrderflow'),
        merge: document.getElementById('panelMerge'),
        remove: document.getElementById('panelRemove'),
        crop: document.getElementById('panelCrop'),
        split: document.getElementById('panelSplit'),
        pdf2img: document.getElementById('panelPdf2Img'),
        img2pdf: document.getElementById('panelImg2Pdf'),
        compress: document.getElementById('panelCompress'),
      };

      this.toolTitles = {
        orderflow: 'OrderFlow - Courier & Order Organizer',
        crop: 'Crop PDF - Thermal 4×6 Cropper',
        merge: 'Merge PDF Files',
        split: 'Split PDF Pages',
        remove: 'Remove PDF Pages',
        pdf2img: 'PDF to Image Converter',
        img2pdf: 'Image to PDF Converter',
        compress: 'Compress PDF - Reduce PDF File Size'
      };

      this.init();
    }

    init() {
      // Wire Tool Hub Cards (Click opens tool workspace)
      this.hubCards.forEach((card) => {
        card.addEventListener('click', (e) => {
          const tool = card.getAttribute('data-tool');
          e.preventDefault();
          if (tool) {
            this.switchTab(tool, true);
          }
        });
      });

      // Wire Breadcrumb Back Button
      if (this.btnBack) {
        this.btnBack.addEventListener('click', (e) => {
          e.preventDefault();
          const path = window.location.pathname.toLowerCase();
          if (path.endsWith('tools.html') || path.endsWith('/tools') || path === '' || path === '/') {
            this.switchTab('overview', true);
          } else {
            window.location.href = 'tools.html';
          }
        });
      }

      // Wire legacy tab buttons if any exist
      this.tabs.forEach((tab) => {
        tab.addEventListener('click', () => {
          const tool = tab.getAttribute('data-tool');
          if (tool) this.switchTab(tool, true);
        });
      });

      // Handle browser back/forward buttons
      window.addEventListener('popstate', (e) => {
        const urlParams = new URLSearchParams(window.location.search);
        const queryTool = urlParams.get('tool') || (e.state && e.state.tool) || (this.panels.overview ? 'overview' : 'crop');
        this.switchTab(queryTool, false);
      });

      // Handle URL param, hash, or default view on initial load
      const urlParams = new URLSearchParams(window.location.search);
      const queryTool = urlParams.get('tool');
      const hashTool = window.location.hash.replace('#', '');
      const pathLower = window.location.pathname.toLowerCase();
      const fileName = pathLower.split('/').pop().split('\\').pop();
      const pathTool = fileName.includes('merge') ? 'merge' :
        (fileName.includes('split') ? 'split' :
        (fileName.includes('remove') ? 'remove' :
        (fileName.includes('pdf-to-img') || fileName.includes('pdf-to-image') ? 'pdf2img' :
        (fileName.includes('img-to-pdf') || fileName.includes('image-to-pdf') ? 'img2pdf' :
        (fileName.includes('compress') ? 'compress' : null)))));

      let initialTool = 'overview';
      if (queryTool) {
        initialTool = queryTool;
      } else if (hashTool && this.panels[hashTool]) {
        initialTool = hashTool;
      } else if (pathTool && this.panels[pathTool]) {
        initialTool = pathTool;
      } else if (!this.panels.overview) {
        initialTool = 'orderflow';
      }

      if (initialTool === 'pdf-to-img') initialTool = 'pdf2img';
      if (initialTool === 'img-to-pdf') initialTool = 'img2pdf';
      if (!this.panels[initialTool] && initialTool !== 'overview') {
        initialTool = this.panels.overview ? 'overview' : 'orderflow';
      }

      this.switchTab(initialTool, false);
    }

    switchTab(toolId, updateHistory = true) {
      if (toolId === 'pdf-to-img') toolId = 'pdf2img';
      if (toolId === 'img-to-pdf') toolId = 'img2pdf';
      if (!this.panels[toolId] && toolId !== 'overview') {
        toolId = this.panels.overview ? 'overview' : 'orderflow';
      }

      if (toolId !== 'overview' && window.ToolLock && window.ToolLock.isToolLocked(toolId) && !window.ToolLock.isUnlocked()) {
        window.ToolLock.requestAccess(toolId, {
          onUnlock: () => {
            this.switchTab(toolId, updateHistory);
          }
        });
        return;
      }

      if (toolId === 'overview') {
        // Show Overview Cards Hub
        if (this.panels.overview) this.panels.overview.style.display = 'block';
        if (this.breadcrumbBar) this.breadcrumbBar.style.display = 'none';

        Object.keys(this.panels).forEach((key) => {
          if (key !== 'overview' && this.panels[key]) {
            this.panels[key].style.display = 'none';
          }
        });

        if (updateHistory) {
          const cleanUrl = window.location.pathname;
          window.history.pushState({ tool: 'overview' }, '', cleanUrl);
        }
      } else {
        // Show Active Tool Workspace & Sleek Breadcrumb
        if (this.panels.overview) this.panels.overview.style.display = 'none';
        if (this.breadcrumbBar) this.breadcrumbBar.style.display = 'flex';
        if (this.breadcrumbCurrent) {
          this.breadcrumbCurrent.textContent = this.toolTitles[toolId] || toolId.toUpperCase();
        }

        Object.keys(this.panels).forEach((key) => {
          if (key !== 'overview' && this.panels[key]) {
            this.panels[key].style.display = key === toolId ? 'block' : 'none';
          }
        });

        if (updateHistory) {
          const newUrl = `${window.location.pathname}?tool=${toolId}`;
          window.history.pushState({ tool: toolId }, '', newUrl);
        }

        // Smooth scroll to workspace
        try {
          if (this.breadcrumbBar) {
            this.breadcrumbBar.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        } catch (e) {}
      }
    }
  }

  // ============================================================================
  // TOOL 1: MERGE PDF ENGINE
  // ============================================================================
  class MergeTool {
    constructor() {
      this.files = []; // { file, arrayBuffer, pageCount, name, size }
      this.dropzone = document.getElementById('mergeDropzone');
      this.fileInput = document.getElementById('mergeFileInput');
      this.fileListSection = document.getElementById('mergeFileListSection');
      this.itemsContainer = document.getElementById('mergeItemsContainer');
      this.actionBar = document.getElementById('mergeActionBar');
      this.downloadBtn = document.getElementById('mergeDownloadBtn');
      this.clearAllBtn = document.getElementById('mergeClearAllBtn');
      this.clearSectionBtn = document.getElementById('mergeClearSectionBtn');
      this.fileCountSpan = document.getElementById('mergeFileCount');
      this.totalPagesSpan = document.getElementById('mergeTotalPages');

      this.init();
    }

    init() {
      if (!this.dropzone) return;

      // Dropzone drag-and-drop
      ['dragenter', 'dragover'].forEach((eventName) => {
        this.dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          this.dropzone.classList.add('dragover');
        });
      });
      ['dragleave', 'drop'].forEach((eventName) => {
        this.dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          this.dropzone.classList.remove('dragover');
        });
      });

      this.dropzone.addEventListener('drop', (e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          this.handleFiles(Array.from(e.dataTransfer.files));
        }
      });

      this.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleFiles(Array.from(e.target.files));
          this.fileInput.value = '';
        }
      });

      const clearMerge = () => {
        this.files = [];
        this.fileInput.value = '';
        ToolsIDB.clearToolFiles('merge');
        try { localStorage.removeItem('shipcrop_merge_settings'); } catch(e) {}
        this.renderList();
      };
      this.clearSectionBtn?.addEventListener('click', clearMerge);
      this.clearAllBtn.addEventListener('click', clearMerge);
        

      this.downloadBtn.addEventListener('click', () => this.executeMerge());

      // Mandatory Controls: ADD PDF, REPLACE, CLEAR ALL
      const mergeAddBtn = document.getElementById('mergeAddMoreBtn');
      const mergeReplaceBtn = document.getElementById('mergeReplaceBtn');
      const mergeReplaceInput = document.getElementById('mergeReplaceInput');

      mergeAddBtn?.addEventListener('click', () => {
        if (this.fileInput) {
          this.fileInput.value = '';
          this.fileInput.click();
        }
      });

      mergeReplaceBtn?.addEventListener('click', () => {
        if (confirm('Replacing will remove your current selection and load the newly selected file(s). Continue?')) {
          if (mergeReplaceInput) {
            mergeReplaceInput.value = '';
            mergeReplaceInput.click();
          }
        }
      });

      mergeReplaceInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.files = [];
          this.handleFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });

      this.restoreSession();
    }

    async restoreSession() {
      try {
        const savedFiles = await ToolsIDB.loadToolFiles('merge');
        if (savedFiles && savedFiles.length > 0) {
          await this.handleFiles(savedFiles, true);
        }
      } catch (e) {
        console.warn('MergeTool restoreSession error:', e);
      }
    }

    async handleFiles(fileList, isRestoring = false) {
      const pdfFiles = fileList.filter((f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf');
      if (pdfFiles.length === 0) {
        if (!isRestoring) alert('Please select valid PDF files.');
        return;
      }

      for (let i = 0; i < pdfFiles.length; i++) {
        const file = pdfFiles[i];
        if (i % 5 === 0) {
          await new Promise(r => setTimeout(r, 0));
        }
        try {
          const arrayBuffer = await file.arrayBuffer();
          const doc = await PDFLib.PDFDocument.load(arrayBuffer);
          const pageCount = doc.getPageCount();
          this.files.push({
            file,
            arrayBuffer,
            pageCount,
            name: file.name,
            size: file.size,
          });
        } catch (err) {
          console.error('Failed to load PDF for merging:', file.name, err);
          if (!isRestoring) {
            alert(`Could not load "${file.name}". File might be encrypted or corrupted.`);
          }
        }
      }

      this.renderList();
      if (!isRestoring && this.files.length > 0) {
        ToolsIDB.saveToolFiles('merge', this.files.map((f) => f.file));
      }
    }

    renderList() {
      const step1 = document.getElementById('mergeStepPill1');
      const step2 = document.getElementById('mergeStepPill2');

      if (this.files.length === 0) {
        this.fileListSection.style.display = 'none';
        this.actionBar.style.display = 'none';
        if (this.dropzone) this.dropzone.style.display = 'block';
        if (step1 && step2) {
          step1.classList.add('active');
          step2.classList.remove('active');
        }
        return;
      }

      if (this.dropzone) this.dropzone.style.display = 'none';
      this.fileListSection.style.display = 'block';
      this.actionBar.style.display = 'flex';
      this.itemsContainer.innerHTML = '';
      const fragment = document.createDocumentFragment();

      let totalPages = 0;
      let totalSize = 0;
      this.files.forEach((item, index) => {
        totalPages += item.pageCount;
        totalSize += item.size || 0;
        const row = document.createElement('div');
        row.className = 'merge-item-card';
        row.innerHTML = `
          <div class="merge-item-left">
            <div class="merge-item-order-badge">${index + 1}</div>
            <div class="merge-item-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
            </div>
            <div class="merge-item-info">
              <div class="merge-item-title" title="${item.name}">${item.name}</div>
              <div class="merge-item-meta">${item.pageCount} page${item.pageCount > 1 ? 's' : ''} &bull; ${formatBytes(item.size)}</div>
            </div>
          </div>
          <div class="merge-item-actions">
            <button type="button" class="merge-btn-icon" data-action="up" data-index="${index}" title="Move Up" ${index === 0 ? 'disabled' : ''}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 12 9 6 15"></polyline></svg>
            </button>
            <button type="button" class="merge-btn-icon" data-action="down" data-index="${index}" title="Move Down" ${index === this.files.length - 1 ? 'disabled' : ''}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
            <button type="button" class="merge-btn-icon merge-btn-icon-del" data-action="delete" data-index="${index}" title="Remove file">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
        `;

        row.querySelector('[data-action="up"]')?.addEventListener('click', () => this.moveItem(index, -1));
        row.querySelector('[data-action="down"]')?.addEventListener('click', () => this.moveItem(index, 1));
        row.querySelector('[data-action="delete"]')?.addEventListener('click', () => this.removeItem(index));

        fragment.appendChild(row);
      });
      this.itemsContainer.appendChild(fragment);

      if (this.fileCountSpan) this.fileCountSpan.textContent = this.files.length;
      if (this.totalPagesSpan) this.totalPagesSpan.textContent = totalPages;
      const totalSizeEl = document.getElementById('mergeTotalSize');
      if (totalSizeEl) totalSizeEl.textContent = formatBytes(totalSize);
      const summaryTagEl = document.getElementById('mergeBottomSummaryTag');
      if (summaryTagEl) summaryTagEl.textContent = `${this.files.length} PDFs (${totalPages} Pages)`;

      if (step1 && step2) {
        step1.classList.remove('active');
        step2.classList.add('active');
      }
    }

    moveItem(index, offset) {
      const targetIndex = index + offset;
      if (targetIndex < 0 || targetIndex >= this.files.length) return;
      const temp = this.files[index];
      this.files[index] = this.files[targetIndex];
      this.files[targetIndex] = temp;
      this.renderList();
      ToolsIDB.saveToolFiles('merge', this.files.map((f) => f.file));
    }

    removeItem(index) {
      this.files.splice(index, 1);
      this.renderList();
      if (this.files.length === 0) {
        ToolsIDB.clearToolFiles('merge');
      } else {
        ToolsIDB.saveToolFiles('merge', this.files.map((f) => f.file));
      }
    }

    async executeMerge() {
      if (this.files.length < 1) {
        alert('Please add at least one PDF file to merge.');
        return;
      }

      const originalBtnText = this.downloadBtn.innerHTML;
      this.downloadBtn.disabled = true;
      this.downloadBtn.innerHTML = `⏳ Merging ${this.files.length} PDFs...`;

      try {
        const mergedDoc = await PDFLib.PDFDocument.create();

        const totalFiles = this.files.length;
        let expectedTotalPages = 0;

        for (let idx = 0; idx < totalFiles; idx++) {
          const item = this.files[idx];
          const pct = Math.round(((idx + 1) / totalFiles) * 100);
          this.downloadBtn.innerHTML = `⏳ Merging file ${idx + 1} of ${totalFiles} (${pct}%)...`;

          // Cooperative yielding every 2 files
          if (idx % 2 === 0) {
            await new Promise(r => setTimeout(r, 0));
          }

          const srcDoc = await PDFLib.PDFDocument.load(item.arrayBuffer);
          const pageIndices = srcDoc.getPageIndices();
          expectedTotalPages += pageIndices.length;
          const copiedPages = await mergedDoc.copyPages(srcDoc, pageIndices);
          copiedPages.forEach((page) => mergedDoc.addPage(page));
        }

        this.downloadBtn.innerHTML = `⏳ Verifying output (${expectedTotalPages} pages)...`;
        await new Promise(r => setTimeout(r, 0));

        const mergedPdfBytes = await mergedDoc.save();

        // Output Verification
        if (!mergedPdfBytes || mergedPdfBytes.byteLength < 500) {
          throw new Error('Merged PDF output is corrupt or empty.');
        }
        const verifyDoc = await PDFLib.PDFDocument.load(mergedPdfBytes, { ignoreEncryption: true });
        if (verifyDoc.getPageCount() !== expectedTotalPages) {
          throw new Error(`Output verification failed: expected ${expectedTotalPages} pages, got ${verifyDoc.getPageCount()}`);
        }

        triggerDownload(mergedPdfBytes, `ShipCrop_Merged_${Date.now()}.pdf`);
      } catch (err) {
        console.error('Merge error:', err);
        alert('An error occurred while merging PDFs: ' + err.message);
      } finally {
        this.downloadBtn.disabled = false;
        this.downloadBtn.innerHTML = originalBtnText;
      }
    }
  }

  // ============================================================================
  // TOOL 2: SPLIT PDF ENGINE (REDESIGNED APPLE-INSPIRED EXPERIENCE)
  // ============================================================================
  class SplitTool {
    constructor() {
      this.currentFile = null;
      this.currentBuffer = null;
      this.pdfDoc = null;
      this.pdfJsDoc = null;
      this.totalPages = 0;
      this.activeMode = 'range'; // 'range' | 'all' | 'custom'
      this.selectedPages = new Set();
      this.customRanges = []; // [{ id, start, end }]
      this.nextCustomRangeId = 1;
      this.lastGeneratedFiles = []; // [{ name, blob, url, size }]
      this.lastPrimaryDownload = null; // { name, blob, url }

      // DOM Elements
      this.panel = document.getElementById('panelSplit');
      this.dropzone = document.getElementById('splitDropzone');
      this.fileInput = document.getElementById('splitFileInput');
      this.workspace = document.getElementById('splitWorkspaceSection');
      
      // Step Pills
      this.stepPill1 = document.getElementById('splitStepPill1');
      this.stepPill2 = document.getElementById('splitStepPill2');
      this.stepPill3 = document.getElementById('splitStepPill3');

      // File Info Card
      this.fileInfoCard = document.getElementById('splitFileInfoCard');
      this.fileNameDisplay = document.getElementById('splitFileNameDisplay');
      this.docTotalPagesSpan = document.getElementById('splitDocTotalPages');
      this.fileSizeBadge = document.getElementById('splitFileSizeBadge');
      this.changeFileBtn = document.getElementById('splitChangeFileBtn');
      this.clearSectionBtn = document.getElementById('splitClearSectionBtn');

      // Mode Cards & Radios
      this.cardRange = document.getElementById('splitMethodCardRange');
      this.cardAll = document.getElementById('splitMethodCardAll');
      this.cardCustom = document.getElementById('splitMethodCardCustom');
      this.modeRangeRadio = document.getElementById('splitModeRange');
      this.modeAllRadio = document.getElementById('splitModeAll');
      this.modeCustomRadio = document.getElementById('splitModeCustom');

      // Config Panels
      this.rangeWrapper = document.getElementById('splitRangeInputWrapper');
      this.allNoticeWrapper = document.getElementById('splitAllNoticeWrapper');
      this.customRangesWrapper = document.getElementById('splitCustomRangesWrapper');
      this.rangeInput = document.getElementById('splitRangeInput');
      this.rangeValidationBox = document.getElementById('splitRangeValidationBox');
      this.rangeValidationText = document.getElementById('splitRangeValidationText');
      this.allTotalPagesNum = document.getElementById('splitAllTotalPagesNum');
      this.customRangesList = document.getElementById('splitCustomRangesList');
      this.addCustomRangeBtn = document.getElementById('splitAddCustomRangeBtn');
      this.customValidationBox = document.getElementById('splitCustomValidationBox');
      this.customValidationText = document.getElementById('splitCustomValidationText');

      // Helper Presets
      this.presetAll = document.getElementById('splitPresetAll');
      this.presetOdd = document.getElementById('splitPresetOdd');
      this.presetEven = document.getElementById('splitPresetEven');
      this.presetFirstHalf = document.getElementById('splitPresetFirstHalf');
      this.presetReset = document.getElementById('splitPresetReset');

      // Thumbnails
      this.thumbnailsGrid = document.getElementById('splitThumbnailsGrid');
      this.selectedPagesCountBadge = document.getElementById('splitSelectedPagesCountBadge');

      // Summary Card
      this.sumSelectedPagesText = document.getElementById('sumSelectedPagesText');
      this.sumOutputFilesText = document.getElementById('sumOutputFilesText');
      this.sumDeliveryFormatText = document.getElementById('sumDeliveryFormatText');

      // Progress & Actions
      this.progressContainer = document.getElementById('splitProgressContainer');
      this.progressLabel = document.getElementById('splitProgressLabel');
      this.progressPct = document.getElementById('splitProgressPct');
      this.progressFill = document.getElementById('splitProgressFill');
      this.resetBtn = document.getElementById('splitResetBtn');
      this.downloadBtn = document.getElementById('splitDownloadBtn');
      this.btnMainText = document.getElementById('splitBtnMainText');

      // Result Section
      this.resultSection = document.getElementById('splitResultSection');
      this.resultSubtext = document.getElementById('splitResultSubtext');
      this.resultPrimaryDownloadBtn = document.getElementById('splitResultPrimaryDownloadBtn');
      this.resultPrimaryBtnText = document.getElementById('splitResultPrimaryBtnText');
      this.startOverBtn = document.getElementById('splitStartOverBtn');
      this.generatedFilesListBox = document.getElementById('splitGeneratedFilesListBox');
      this.generatedFilesListItems = document.getElementById('splitGeneratedFilesListItems');

      this.init();
    }

    init() {
      if (!this.dropzone) return;

      // Dropzone drag-and-drop
      this.dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        this.dropzone.classList.add('dragover');
      });
      this.dropzone.addEventListener('dragleave', () => this.dropzone.classList.remove('dragover'));
      this.dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        this.dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          this.loadFile(e.dataTransfer.files[0]);
        }
      });

      this.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.loadFile(e.target.files[0]);
        }
      });

      // Mandatory Controls: ADD PDF, REPLACE, CLEAR ALL
      const splitAddBtn = document.getElementById('splitAddPdfBtn');
      const splitAddInput = document.getElementById('splitAddMoreInput');
      const splitReplaceInput = document.getElementById('splitReplaceInput');

      splitAddBtn?.addEventListener('click', () => {
        if (splitAddInput) {
          splitAddInput.value = '';
          splitAddInput.click();
        }
      });

      splitAddInput?.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await this.appendFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });

      this.changeFileBtn?.addEventListener('click', () => {
        if (confirm('Replacing will remove your current selection and load the newly selected file. Continue?')) {
          if (splitReplaceInput) {
            splitReplaceInput.value = '';
            splitReplaceInput.click();
          } else if (this.fileInput) {
            this.fileInput.value = '';
            this.fileInput.click();
          }
        }
      });

      splitReplaceInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.loadFile(e.target.files[0]);
          e.target.value = '';
        }
      });

      this.clearSectionBtn?.addEventListener('click', () => {
        if (confirm('Are you sure you want to remove the current file and reset?')) {
          this.clearSplit();
        }
      });
      this.startOverBtn?.addEventListener('click', () => this.clearSplit());
      this.resetBtn?.addEventListener('click', () => {
        if (this.activeMode === 'range') {
          this.rangeInput.value = `1-${Math.min(this.totalPages, 3)}`;
          this.onRangeInputChanged();
        } else if (this.activeMode === 'custom') {
          this.initDefaultCustomRanges();
        }
      });

      // Mode switching
      this.modeRangeRadio?.addEventListener('change', () => this.setMode('range'));
      this.modeAllRadio?.addEventListener('change', () => this.setMode('all'));
      this.modeCustomRadio?.addEventListener('change', () => this.setMode('custom'));

      // Range text input listeners
      this.rangeInput?.addEventListener('input', () => this.onRangeInputChanged());
      this.rangeInput?.addEventListener('change', () => {
        this.onRangeInputChanged();
        this.saveSettings();
      });

      // Quick helper presets
      this.presetAll?.addEventListener('click', () => {
        this.rangeInput.value = this.totalPages > 1 ? `1-${this.totalPages}` : '1';
        this.onRangeInputChanged();
      });
      this.presetOdd?.addEventListener('click', () => {
        const odds = [];
        for (let i = 1; i <= this.totalPages; i += 2) odds.push(i);
        this.rangeInput.value = odds.join(', ');
        this.onRangeInputChanged();
      });
      this.presetEven?.addEventListener('click', () => {
        const evens = [];
        for (let i = 2; i <= this.totalPages; i += 2) evens.push(i);
        this.rangeInput.value = evens.length > 0 ? evens.join(', ') : '1';
        this.onRangeInputChanged();
      });
      this.presetFirstHalf?.addEventListener('click', () => {
        const half = Math.max(1, Math.ceil(this.totalPages / 2));
        this.rangeInput.value = half > 1 ? `1-${half}` : '1';
        this.onRangeInputChanged();
      });
      this.presetReset?.addEventListener('click', () => {
        this.rangeInput.value = '1';
        this.onRangeInputChanged();
      });

      // Add Custom Range
      this.addCustomRangeBtn?.addEventListener('click', () => this.addCustomRangeRow());

      // Main Split & Download action
      this.downloadBtn?.addEventListener('click', () => this.executeSplit());

      // Result Section Primary Download
      this.resultPrimaryDownloadBtn?.addEventListener('click', () => {
        if (this.lastPrimaryDownload && this.lastPrimaryDownload.blob) {
          triggerDownload(this.lastPrimaryDownload.blob, this.lastPrimaryDownload.name, this.lastPrimaryDownload.mime || 'application/pdf');
        }
      });

      this.restoreSession();
    }

    setMode(mode) {
      this.activeMode = mode;
      
      // Update radio and active card borders
      if (this.modeRangeRadio) this.modeRangeRadio.checked = (mode === 'range');
      if (this.modeAllRadio) this.modeAllRadio.checked = (mode === 'all');
      if (this.modeCustomRadio) this.modeCustomRadio.checked = (mode === 'custom');

      this.cardRange?.classList.toggle('active', mode === 'range');
      this.cardAll?.classList.toggle('active', mode === 'all');
      this.cardCustom?.classList.toggle('active', mode === 'custom');

      // Toggle config sections
      if (this.rangeWrapper) this.rangeWrapper.style.display = (mode === 'range') ? 'block' : 'none';
      if (this.allNoticeWrapper) this.allNoticeWrapper.style.display = (mode === 'all') ? 'block' : 'none';
      if (this.customRangesWrapper) this.customRangesWrapper.style.display = (mode === 'custom') ? 'block' : 'none';

      // Update button text & step indicators
      if (this.btnMainText) {
        if (mode === 'range') this.btnMainText.textContent = 'Split Selected Pages & Download';
        else if (mode === 'all') this.btnMainText.textContent = 'Split Every Page & Download ZIP';
        else if (mode === 'custom') this.btnMainText.textContent = 'Split Custom Ranges & Download ZIP';
      }

      this.updateValidationUI();
      this.saveSettings();
    }

    formatFileSize(bytes) {
      if (!bytes || bytes <= 0) return '0 KB';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
    }

    clearSplit() {
      if (this.workspace) this.workspace.style.display = 'none';
      if (this.dropzone) this.dropzone.style.display = 'block';
      if (this.resultSection) this.resultSection.style.display = 'none';
      if (this.fileInput) this.fileInput.value = '';
      this.currentFile = null;
      this.currentBuffer = null;
      this.pdfDoc = null;
      this.pdfJsDoc = null;
      this.totalPages = 0;
      this.selectedPages.clear();
      this.customRanges = [];
      this.lastGeneratedFiles = [];
      this.lastPrimaryDownload = null;

      if (this.rangeInput) this.rangeInput.value = '';
      if (this.thumbnailsGrid) this.thumbnailsGrid.innerHTML = '';
      if (this.stepPill1) this.stepPill1.classList.add('active');
      if (this.stepPill2) this.stepPill2.classList.remove('active');
      if (this.stepPill3) this.stepPill3.classList.remove('active');

      ToolsIDB.clearToolFiles('split');
      try { localStorage.removeItem('shipcrop_split_settings'); } catch(e) {}
    }

    saveSettings() {
      try {
        const settings = {
          mode: this.activeMode,
          range: this.rangeInput ? this.rangeInput.value : '',
          customRanges: this.customRanges
        };
        localStorage.setItem('shipcrop_split_settings', JSON.stringify(settings));
      } catch (e) {}
    }

    async restoreSession() {
      try {
        const raw = localStorage.getItem('shipcrop_split_settings');
        let settings = null;
        if (raw) settings = JSON.parse(raw);

        const savedFiles = await ToolsIDB.loadToolFiles('split');
        if (savedFiles && savedFiles[0]) {
          await this.loadFile(savedFiles[0], true);
          if (settings) {
            if (settings.mode) this.setMode(settings.mode);
            if (settings.range && this.rangeInput) {
              this.rangeInput.value = settings.range;
              this.onRangeInputChanged();
            }
            if (settings.customRanges && Array.isArray(settings.customRanges) && settings.customRanges.length > 0) {
              this.customRanges = settings.customRanges;
              this.renderCustomRangesList();
            }
          }
        }
      } catch (e) {
        console.warn('SplitTool restoreSession error:', e);
      }
    }

    async loadFile(file, isRestoring = false) {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        if (!isRestoring) alert('Please upload a valid PDF document.');
        return;
      }

      this.currentFile = file;
      this.currentBuffer = await file.arrayBuffer();

      try {
        this.pdfDoc = await PDFLib.PDFDocument.load(this.currentBuffer);
        this.totalPages = this.pdfDoc.getPageCount();

        if (window.pdfjsLib) {
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(this.currentBuffer) });
          this.pdfJsDoc = await loadingTask.promise;
        }

        // Populate File Card Meta
        if (this.fileNameDisplay) this.fileNameDisplay.textContent = file.name;
        if (this.docTotalPagesSpan) this.docTotalPagesSpan.textContent = this.totalPages;
        if (this.fileSizeBadge) this.fileSizeBadge.textContent = this.formatFileSize(file.size);
        if (this.allTotalPagesNum) this.allTotalPagesNum.textContent = this.totalPages;

        // Default initial range
        if (this.rangeInput && !this.rangeInput.value) {
          this.rangeInput.value = this.totalPages > 3 ? '1-3' : (this.totalPages > 1 ? `1-${this.totalPages}` : '1');
        }

        // Init default custom ranges if empty
        if (this.customRanges.length === 0) {
          this.initDefaultCustomRanges();
        }

        // Update UI visibility & Step pills
        if (this.dropzone) this.dropzone.style.display = 'none';
        if (this.workspace) this.workspace.style.display = 'block';
        if (this.resultSection) this.resultSection.style.display = 'none';
        if (this.stepPill1) this.stepPill1.classList.add('active');
        if (this.stepPill2) this.stepPill2.classList.add('active');

        this.setMode(this.activeMode || 'range');
        this.onRangeInputChanged();
        await this.renderThumbnails();

        if (!isRestoring) {
          ToolsIDB.saveToolFiles('split', [file]);
          this.saveSettings();
        }
      } catch (err) {
        console.error('Error loading PDF for split:', err);
        if (!isRestoring) alert('Could not open PDF: ' + err.message);
      }
    }

    initDefaultCustomRanges() {
      const half = Math.max(1, Math.floor(this.totalPages / 2));
      this.customRanges = [
        { id: this.nextCustomRangeId++, start: 1, end: half },
        { id: this.nextCustomRangeId++, start: Math.min(half + 1, this.totalPages), end: this.totalPages }
      ];
      this.renderCustomRangesList();
    }

    addCustomRangeRow() {
      const lastRange = this.customRanges[this.customRanges.length - 1];
      let nextStart = lastRange ? lastRange.end + 1 : 1;
      if (nextStart > this.totalPages) nextStart = this.totalPages;
      let nextEnd = Math.min(nextStart + 1, this.totalPages);

      this.customRanges.push({
        id: this.nextCustomRangeId++,
        start: nextStart,
        end: nextEnd
      });
      this.renderCustomRangesList();
      this.updateValidationUI();
      this.saveSettings();
    }

    removeCustomRangeRow(id) {
      if (this.customRanges.length <= 1) return;
      this.customRanges = this.customRanges.filter(r => r.id !== id);
      this.renderCustomRangesList();
      this.updateValidationUI();
      this.saveSettings();
    }

    renderCustomRangesList() {
      if (!this.customRangesList) return;
      this.customRangesList.innerHTML = '';

      this.customRanges.forEach((range, idx) => {
        const row = document.createElement('div');
        row.className = 'custom-range-row';
        row.innerHTML = `
          <span class="range-row-label">Part ${idx + 1}:</span>
          <div class="range-inputs-pair">
            <span style="font-size:12px; color:#64748b; font-weight:600;">From:</span>
            <input type="number" class="range-mini-input range-start-input" data-id="${range.id}" min="1" max="${this.totalPages}" value="${range.start}">
            <span style="font-size:12px; color:#64748b; font-weight:600;">To:</span>
            <input type="number" class="range-mini-input range-end-input" data-id="${range.id}" min="1" max="${this.totalPages}" value="${range.end}">
          </div>
          <span class="range-row-info" id="rangeRowInfo_${range.id}">
            (${Math.max(0, range.end - range.start + 1)} pages &rarr; Part_${idx + 1}.pdf)
          </span>
          ${this.customRanges.length > 1 ? `
            <button type="button" class="btn-del-range" data-id="${range.id}" title="Remove this range">&times;</button>
          ` : ''}
        `;
        this.customRangesList.appendChild(row);

        // Bind inputs
        const startInput = row.querySelector('.range-start-input');
        const endInput = row.querySelector('.range-end-input');
        const delBtn = row.querySelector('.btn-del-range');

        const onRangeValChange = () => {
          range.start = parseInt(startInput.value, 10) || 1;
          range.end = parseInt(endInput.value, 10) || 1;
          const infoEl = document.getElementById(`rangeRowInfo_${range.id}`);
          if (infoEl) {
            const count = Math.max(0, range.end - range.start + 1);
            infoEl.textContent = `(${count} pages → Part_${idx + 1}.pdf)`;
          }
          this.updateValidationUI();
          this.saveSettings();
        };

        startInput?.addEventListener('input', onRangeValChange);
        endInput?.addEventListener('input', onRangeValChange);
        delBtn?.addEventListener('click', () => this.removeCustomRangeRow(range.id));
      });
    }

    parsePageRanges(rangeStr, maxPage) {
      if (!rangeStr || !rangeStr.trim()) {
        return { valid: false, pages: [], error: 'Please enter at least one page number or range (e.g. 1-3, 5).' };
      }

      const parts = rangeStr.split(',').map(s => s.trim()).filter(Boolean);
      if (parts.length === 0) {
        return { valid: false, pages: [], error: 'Page range cannot be empty.' };
      }

      const pageSet = new Set();

      for (const part of parts) {
        if (part.includes('-')) {
          const sub = part.split('-').map(s => s.trim());
          if (sub.length !== 2) {
            return { valid: false, pages: [], error: `Invalid range syntax "${part}". Use format like 1-5.` };
          }
          const start = parseInt(sub[0], 10);
          const end = parseInt(sub[1], 10);
          if (isNaN(start) || isNaN(end)) {
            return { valid: false, pages: [], error: `Non-numeric value in range "${part}".` };
          }
          if (start < 1) {
            return { valid: false, pages: [], error: `Start page in "${part}" must be 1 or higher.` };
          }
          if (end > maxPage) {
            return { valid: false, pages: [], error: `Page ${end} in "${part}" exceeds total document pages (${maxPage}).` };
          }
          if (start > end) {
            return { valid: false, pages: [], error: `Start page (${start}) cannot be greater than end page (${end}) in "${part}".` };
          }
          for (let p = start; p <= end; p++) pageSet.add(p);
        } else {
          const num = parseInt(part, 10);
          if (isNaN(num)) {
            return { valid: false, pages: [], error: `Invalid page value "${part}". Numbers only.` };
          }
          if (num < 1) {
            return { valid: false, pages: [], error: `Page number ${num} must be 1 or higher.` };
          }
          if (num > maxPage) {
            return { valid: false, pages: [], error: `Page ${num} exceeds total document pages (${maxPage}).` };
          }
          pageSet.add(num);
        }
      }

      const sortedPages = Array.from(pageSet).sort((a, b) => a - b);
      if (sortedPages.length === 0) {
        return { valid: false, pages: [], error: 'No valid pages found in specified range.' };
      }

      return { valid: true, pages: sortedPages, error: null };
    }

    formatPagesToRanges(pagesArray) {
      if (!pagesArray || pagesArray.length === 0) return '';
      const sorted = [...new Set(pagesArray)].sort((a, b) => a - b);
      const ranges = [];
      let start = sorted[0];
      let end = sorted[0];
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] === end + 1) {
          end = sorted[i];
        } else {
          ranges.push(start === end ? `${start}` : `${start}-${end}`);
          start = sorted[i];
          end = sorted[i];
        }
      }
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
      return ranges.join(', ');
    }

    onRangeInputChanged() {
      if (this.activeMode !== 'range') return;
      const res = this.parsePageRanges(this.rangeInput ? this.rangeInput.value : '', this.totalPages);
      this.selectedPages.clear();
      if (res.valid) {
        res.pages.forEach(p => this.selectedPages.add(p));
      }
      this.updateValidationUI();
      this.syncThumbnails();
    }

    updateValidationUI() {
      let isValid = false;

      if (this.activeMode === 'range') {
        const res = this.parsePageRanges(this.rangeInput ? this.rangeInput.value : '', this.totalPages);
        isValid = res.valid;
        if (this.rangeValidationBox && this.rangeValidationText) {
          this.rangeValidationBox.className = 'split-validation-box ' + (res.valid ? 'valid' : 'error');
          if (res.valid) {
            this.rangeValidationText.textContent = `✔ ${res.pages.length} page${res.pages.length === 1 ? '' : 's'} selected (${res.pages.join(', ')}) — Will generate 1 PDF document.`;
          } else {
            this.rangeValidationText.textContent = `✖ ${res.error}`;
          }
        }

        if (this.sumSelectedPagesText) this.sumSelectedPagesText.textContent = `${this.selectedPages.size} of ${this.totalPages} pages`;
        if (this.sumOutputFilesText) this.sumOutputFilesText.textContent = '1 PDF Document';
        if (this.sumDeliveryFormatText) this.sumDeliveryFormatText.textContent = 'Direct PDF Download';
        if (this.selectedPagesCountBadge) this.selectedPagesCountBadge.textContent = `${this.selectedPages.size} of ${this.totalPages} pages selected`;

      } else if (this.activeMode === 'all') {
        isValid = this.totalPages > 0;
        this.selectedPages.clear();
        for (let i = 1; i <= this.totalPages; i++) this.selectedPages.add(i);

        if (this.sumSelectedPagesText) this.sumSelectedPagesText.textContent = `All ${this.totalPages} pages`;
        if (this.sumOutputFilesText) this.sumOutputFilesText.textContent = `${this.totalPages} Separate PDF Files`;
        if (this.sumDeliveryFormatText) this.sumDeliveryFormatText.textContent = 'ZIP Archive';
        if (this.selectedPagesCountBadge) this.selectedPagesCountBadge.textContent = `All ${this.totalPages} pages selected (1 PDF each)`;

      } else if (this.activeMode === 'custom') {
        // Validate custom ranges
        let customError = null;
        let totalCustomPages = 0;
        const customPagesSet = new Set();

        if (this.customRanges.length === 0) {
          customError = 'Please define at least one page range.';
        } else {
          for (let i = 0; i < this.customRanges.length; i++) {
            const r = this.customRanges[i];
            if (isNaN(r.start) || isNaN(r.end)) {
              customError = `Part ${i + 1} has non-numeric page values.`;
              break;
            }
            if (r.start < 1 || r.start > this.totalPages) {
              customError = `Part ${i + 1} start page (${r.start}) must be between 1 and ${this.totalPages}.`;
              break;
            }
            if (r.end < 1 || r.end > this.totalPages) {
              customError = `Part ${i + 1} end page (${r.end}) must be between 1 and ${this.totalPages}.`;
              break;
            }
            if (r.start > r.end) {
              customError = `Part ${i + 1} start page (${r.start}) cannot be greater than end page (${r.end}).`;
              break;
            }
            for (let p = r.start; p <= r.end; p++) customPagesSet.add(p);
            totalCustomPages += (r.end - r.start + 1);
          }
        }

        isValid = !customError;
        this.selectedPages = customPagesSet;

        if (this.customValidationBox && this.customValidationText) {
          this.customValidationBox.className = 'split-validation-box ' + (isValid ? 'valid' : 'error');
          if (isValid) {
            this.customValidationText.textContent = `✔ ${this.customRanges.length} PDF files will be generated (${totalCustomPages} pages extracted in total).`;
          } else {
            this.customValidationText.textContent = `✖ ${customError}`;
          }
        }

        if (this.sumSelectedPagesText) this.sumSelectedPagesText.textContent = `${totalCustomPages} pages in ${this.customRanges.length} parts`;
        if (this.sumOutputFilesText) this.sumOutputFilesText.textContent = `${this.customRanges.length} PDF Documents`;
        if (this.sumDeliveryFormatText) this.sumDeliveryFormatText.textContent = 'ZIP Archive + Individual PDFs';
        if (this.selectedPagesCountBadge) this.selectedPagesCountBadge.textContent = `${customPagesSet.size} unique pages included across ${this.customRanges.length} parts`;
      }

      // Enable/disable primary Split button
      if (this.downloadBtn) {
        this.downloadBtn.disabled = !isValid;
      }

      this.syncThumbnails();
    }

    syncThumbnails() {
      if (!this.thumbnailsGrid) return;
      const cards = this.thumbnailsGrid.querySelectorAll('.page-thumb-card');
      cards.forEach(card => {
        const pageNum = parseInt(card.getAttribute('data-page'), 10);
        const isSelected = this.selectedPages.has(pageNum);
        card.classList.toggle('is-selected', isSelected);

        let badge = card.querySelector('.thumb-check-badge');
        if (isSelected && !badge) {
          badge = document.createElement('span');
          badge.className = 'thumb-check-badge';
          badge.textContent = '✓';
          card.appendChild(badge);
        } else if (!isSelected && badge) {
          badge.remove();
        }
      });
    }

    toggleThumbnailPage(pageNum) {
      if (this.activeMode === 'range') {
        if (this.selectedPages.has(pageNum)) {
          this.selectedPages.delete(pageNum);
        } else {
          this.selectedPages.add(pageNum);
        }
        const newRangeStr = this.formatPagesToRanges(Array.from(this.selectedPages));
        if (this.rangeInput) {
          this.rangeInput.value = newRangeStr;
        }
        this.onRangeInputChanged();
      } else if (this.activeMode === 'all') {
        // Inform user gently
        this.setMode('range');
        this.selectedPages.clear();
        this.selectedPages.add(pageNum);
        if (this.rangeInput) this.rangeInput.value = `${pageNum}`;
        this.onRangeInputChanged();
      }
    }

    async renderThumbnails() {
      if (!this.thumbnailsGrid) return;
      this.thumbnailsGrid.innerHTML = '';
      if (!this.pdfJsDoc) return;

      const maxThumbnails = Math.min(this.totalPages, 60);
      for (let i = 1; i <= maxThumbnails; i++) {
        const card = document.createElement('div');
        card.className = 'page-thumb-card' + (this.selectedPages.has(i) ? ' is-selected' : '');
        card.setAttribute('data-page', i);
        card.innerHTML = `
          <div class="page-thumb-canvas-box">
            <canvas id="splitThumb_${i}"></canvas>
          </div>
          <span class="page-thumb-num">Page ${i}</span>
          ${this.selectedPages.has(i) ? '<span class="thumb-check-badge">✓</span>' : ''}
        `;

        card.addEventListener('click', () => this.toggleThumbnailPage(i));
        this.thumbnailsGrid.appendChild(card);

        // Render page to canvas asynchronously
        const page = await this.pdfJsDoc.getPage(i);
        const canvas = card.querySelector('canvas');
        const viewport = page.getViewport({ scale: 0.35 });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;

        if (i % 3 === 0) {
          await new Promise(r => setTimeout(r, 0));
        }
      }

      if (this.totalPages > maxThumbnails) {
        const note = document.createElement('div');
        note.style.cssText = 'grid-column: 1 / -1; text-align: center; padding: 12px; color: #64748b; font-size: 13px; font-weight: 600; background: #ffffff; border-radius: 8px; border: 1.5px dashed #cbd5e1;';
        note.textContent = `+ ${this.totalPages - maxThumbnails} additional pages loaded (All ${this.totalPages} pages ready for extraction)`;
        this.thumbnailsGrid.appendChild(note);
      }
    }

    showProgress(show, text = 'Splitting PDF...', pct = 0) {
      if (!this.progressContainer) return;
      this.progressContainer.style.display = show ? 'block' : 'none';
      if (this.progressLabel) this.progressLabel.textContent = text;
      if (this.progressPct) this.progressPct.textContent = `${pct}%`;
      if (this.progressFill) this.progressFill.style.width = `${pct}%`;
      window.updateShipCropRing('splitProgressRing', 'splitProgressRingPct', pct);
    }

    async executeSplit() {
      const originalBtnText = this.downloadBtn ? this.downloadBtn.innerHTML : 'Split PDF';
      if (this.downloadBtn) this.downloadBtn.disabled = true;
      this.showProgress(true, 'Initializing PDF splitting...', 5);
      this.lastGeneratedFiles = [];
      this.lastPrimaryDownload = null;

      try {
        const baseName = this.currentFile.name.replace(/\.pdf$/i, '');

        if (this.activeMode === 'range') {
          // Mode 1: Split by Page Range (Single Output Document)
          const parseRes = this.parsePageRanges(this.rangeInput.value, this.totalPages);
          if (!parseRes.valid || parseRes.pages.length === 0) {
            throw new Error(parseRes.error || 'Please specify at least one valid page range.');
          }

          this.showProgress(true, `Extracting ${parseRes.pages.length} pages...`, 35);
          await new Promise(r => setTimeout(r, 40));

          const targetDoc = await PDFLib.PDFDocument.create();
          const zeroIndices = parseRes.pages.map(p => p - 1);
          const copiedPages = await targetDoc.copyPages(this.pdfDoc, zeroIndices);
          copiedPages.forEach(p => targetDoc.addPage(p));

          this.showProgress(true, 'Generating PDF document...', 80);
          await new Promise(r => setTimeout(r, 40));

          const bytes = await targetDoc.save();
          const blob = new Blob([bytes], { type: 'application/pdf' });
          const outName = `${baseName}_Pages_${this.formatPagesToRanges(parseRes.pages).replace(/[,\s]+/g, '_')}.pdf`;

          this.lastPrimaryDownload = { name: outName, blob: blob, mime: 'application/pdf', size: bytes.byteLength };
          this.lastGeneratedFiles.push({ name: outName, blob: blob, size: bytes.byteLength });

          // Direct download
          triggerDownload(blob, outName, 'application/pdf');

          // Display Result Section
          this.showResultSection(
            '1 PDF Document Created',
            `Successfully extracted ${parseRes.pages.length} pages (${parseRes.pages.join(', ')}) into <strong>${outName}</strong> (${this.formatFileSize(bytes.byteLength)}).`,
            `Download Split PDF (${this.formatFileSize(bytes.byteLength)})`
          );

        } else if (this.activeMode === 'all') {
          // Mode 2: Split Every Page (Individual PDFs bundled into ZIP)
          const zip = new JSZip();
          for (let i = 0; i < this.totalPages; i++) {
            const pct = Math.round(((i + 1) / this.totalPages) * 85);
            this.showProgress(true, `Extracting page ${i + 1} of ${this.totalPages}...`, pct);
            if (i % 2 === 0) await new Promise(r => setTimeout(r, 0));

            const singleDoc = await PDFLib.PDFDocument.create();
            const [copied] = await singleDoc.copyPages(this.pdfDoc, [i]);
            singleDoc.addPage(copied);
            const bytes = await singleDoc.save();

            const pageNumPadded = String(i + 1).padStart(2, '0');
            const pageFileName = `${baseName}_Page_${pageNumPadded}.pdf`;
            zip.file(pageFileName, bytes);

            const blob = new Blob([bytes], { type: 'application/pdf' });
            this.lastGeneratedFiles.push({ name: pageFileName, blob: blob, size: bytes.byteLength });
          }

          this.showProgress(true, 'Compressing ZIP archive...', 90);
          const zipBlob = await zip.generateAsync({ type: 'blob' });
          const zipName = `${baseName}_all_pages.zip`;

          this.lastPrimaryDownload = { name: zipName, blob: zipBlob, mime: 'application/zip', size: zipBlob.size };

          // Trigger download
          triggerDownload(zipBlob, zipName, 'application/zip');

          // Display Result Section
          this.showResultSection(
            `${this.totalPages} Individual PDF Documents Created`,
            `Every page was extracted into a separate PDF. All ${this.totalPages} files have been bundled in <strong>${zipName}</strong> (${this.formatFileSize(zipBlob.size)}).`,
            `Download ZIP Archive (${this.formatFileSize(zipBlob.size)})`
          );

        } else if (this.activeMode === 'custom') {
          // Mode 3: Custom Ranges (Multiple PDFs bundled into ZIP + individual parts)
          const zip = new JSZip();

          for (let idx = 0; idx < this.customRanges.length; idx++) {
            const r = this.customRanges[idx];
            const pct = Math.round(((idx + 1) / this.customRanges.length) * 80);
            this.showProgress(true, `Building Part ${idx + 1} (Pages ${r.start}-${r.end})...`, pct);
            await new Promise(r => setTimeout(r, 30));

            const targetDoc = await PDFLib.PDFDocument.create();
            const pages = [];
            for (let p = r.start; p <= r.end; p++) pages.push(p - 1);
            const copiedPages = await targetDoc.copyPages(this.pdfDoc, pages);
            copiedPages.forEach(p => targetDoc.addPage(p));

            const bytes = await targetDoc.save();
            const partName = `${baseName}_Part_${idx + 1}_Pages_${r.start}-${r.end}.pdf`;
            zip.file(partName, bytes);

            const blob = new Blob([bytes], { type: 'application/pdf' });
            this.lastGeneratedFiles.push({ name: partName, blob: blob, size: bytes.byteLength });
          }

          this.showProgress(true, 'Packaging ZIP archive...', 92);
          const zipBlob = await zip.generateAsync({ type: 'blob' });
          const zipName = `${baseName}_custom_split_parts.zip`;

          this.lastPrimaryDownload = { name: zipName, blob: zipBlob, mime: 'application/zip', size: zipBlob.size };

          // Trigger download
          triggerDownload(zipBlob, zipName, 'application/zip');

          // Display Result Section
          this.showResultSection(
            `${this.customRanges.length} Custom PDF Documents Created`,
            `Successfully generated ${this.customRanges.length} separate PDF files. All parts are bundled in <strong>${zipName}</strong> (${this.formatFileSize(zipBlob.size)}).`,
            `Download All as ZIP (${this.formatFileSize(zipBlob.size)})`
          );
        }

        this.showProgress(true, 'Complete!', 100);
        setTimeout(() => this.showProgress(false), 900);

        // Update step pills
        if (this.stepPill3) this.stepPill3.classList.add('active');

      } catch (err) {
        console.error('Split execution error:', err);
        alert('Splitting error: ' + err.message);
        this.showProgress(false);
      } finally {
        if (this.downloadBtn) {
          this.downloadBtn.disabled = false;
          this.downloadBtn.innerHTML = originalBtnText;
        }
      }
    }

    showResultSection(title, subtextHtml, primaryBtnText) {
      if (!this.resultSection) return;
      this.resultSection.style.display = 'block';
      if (this.resultSubtext) this.resultSubtext.innerHTML = subtextHtml;
      if (this.resultPrimaryBtnText) this.resultPrimaryBtnText.textContent = primaryBtnText;

      // Populate individual file download links if multiple files were generated
      if (this.generatedFilesListBox && this.generatedFilesListItems) {
        if (this.lastGeneratedFiles.length > 1) {
          this.generatedFilesListBox.style.display = 'block';
          this.generatedFilesListItems.innerHTML = '';
          this.lastGeneratedFiles.forEach((fileItem) => {
            const row = document.createElement('div');
            row.className = 'split-file-item-row';
            row.innerHTML = `
              <span class="split-file-item-name">${fileItem.name} (${this.formatFileSize(fileItem.size)})</span>
              <button type="button" class="btn-mini-download">Download</button>
            `;
            row.querySelector('.btn-mini-download').addEventListener('click', () => {
              triggerDownload(fileItem.blob, fileItem.name, 'application/pdf');
            });
            this.generatedFilesListItems.appendChild(row);
          });
        } else {
          this.generatedFilesListBox.style.display = 'none';
        }
      }

      // Scroll smoothly to results
      this.resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  // ============================================================================
  // TOOL 3: CROP PDF ENGINE (PROFESSIONAL 2-COLUMN RESPONSIVE SUITE)
  // ============================================================================
  class CropTool {
    constructor() {
      // Multiple PDF Files Support
      this.files = []; // Array of { id, file, rawBytes, pdfDoc, pdfJsDoc, totalPages, currentPage, rotation }
      this.activeFileIndex = 0;

      // Active file shortcut references
      this.currentFile = null;
      this.rawBytes = null;
      this.pdfDoc = null;
      this.pdfJsDoc = null;
      this.currentPage = 1;
      this.totalPages = 1;
      this.pageRotation = 0; // 0, 90, 180, 270

      // Page dimensions in PDF points and mm
      this.pagePdfWidth = 595.28;
      this.pagePdfHeight = 841.89;
      this.pagePdfWidthMm = 210.0;
      this.pagePdfHeightMm = 297.0;

      // Normalized crop box: x, y, w, h in range [0, 1] relative to visual canvas
      this.cropBox = { x: 0.1, y: 0.05, w: 0.8, h: 0.6 };

      // Settings & Modes
      this.activeUnit = 'mm'; // 'mm', 'cm', 'inch'
      this.lockedRatio = 'free'; // 'free', '1:1', 'a4', 'letter', '4x6'
      this.pageScope = 'all'; // 'all', 'current', 'custom'
      this.customRangeStr = '';
      this.outputFormat = 'merged'; // 'merged', 'separate'
      this.outputQuality = 'vector'; // 'vector', '300', '150'

      // Drag / Resize state
      this.isInteracting = false;
      this.interactionType = null; // 'drag' or 'nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'
      this.dragStartX = 0;
      this.dragStartY = 0;
      this.boxStart = { x: 0, y: 0, w: 0, h: 0 }; // in pixels

      // DOM Elements - Shell & Drops
      this.dropzone = document.getElementById('cropDropzone');
      this.fileInput = document.getElementById('cropFileInput');
      this.workspace = document.getElementById('cropWorkspaceSection');

      // Step pills
      this.stepPill1 = document.getElementById('cropStepPill1');
      this.stepPill2 = document.getElementById('cropStepPill2');
      this.stepPill3 = document.getElementById('cropStepPill3');
      this.stepPill4 = document.getElementById('cropStepPill4');

      // File Info Card & Multi-File Switcher
      this.fileInfoCard = document.getElementById('cropFileInfoCard');
      this.filenameDisplay = document.getElementById('cropFilenameDisplay');
      this.fileSizeDisplay = document.getElementById('cropFileSizeDisplay');
      this.pageBadge = document.getElementById('cropPageBadge');
      this.multiFileBadge = document.getElementById('cropMultiFileCountBadge');
      this.multiFileContainer = document.getElementById('cropMultiFileContainer');
      this.fileSelectDropdown = document.getElementById('cropFileSelectDropdown');
      this.addMoreFilesBtn = document.getElementById('cropAddMoreFilesBtn');
      this.changeFileBtn = document.getElementById('cropChangeFileBtn');
      this.clearSectionBtn = document.getElementById('cropClearSectionBtn');

      // Stage Navigation & Tools
      this.navBar = document.getElementById('cropNavBar');
      this.pageNavControls = document.getElementById('cropPageNavControls');
      this.prevPageBtn = document.getElementById('cropPrevPageBtn');
      this.nextPageBtn = document.getElementById('cropNextPageBtn');
      this.currentPageSpan = document.getElementById('cropCurrentPageNum');
      this.totalPageSpan = document.getElementById('cropTotalPageNum');
      this.jumpPageInput = document.getElementById('cropJumpPageInput');
      this.rotatePageBtn = document.getElementById('cropRotatePageBtn');
      this.actionSummaryTag = document.getElementById('cropActionSummaryTag');

      // Canvas & Crop Box
      this.stageContainer = document.getElementById('cropViewerContainer');
      this.canvasWrapper = document.getElementById('cropCanvasWrapper');
      this.baseCanvas = document.getElementById('cropBaseCanvas');
      this.selectionBox = document.getElementById('cropSelectionBox');
      this.infoTag = document.getElementById('cropInfoTag');

      // Thumbnails
      this.thumbnailsSection = document.getElementById('cropThumbnailsSection');
      this.thumbnailsGrid = document.getElementById('cropThumbnailsGrid');
      this.thumbCount = document.getElementById('cropThumbCount');

      // Settings Cards:
      // 1. Quick Crop
      this.btnQuickAuto = document.getElementById('btnCropQuickAuto');
      this.btnQuickVRect = document.getElementById('btnCropQuickVRect');
      this.btnQuickRect = document.getElementById('btnCropQuickRect');
      this.btnQuickFull = document.getElementById('btnCropQuickFull');
      this.btnQuickCenter80 = document.getElementById('btnCropQuickCenter80');

      // 2. Lock Aspect Ratio
      this.currentRatioBadge = document.getElementById('cropCurrentRatioBadge');
      this.ratioButtons = {
        free: document.getElementById('btnCropRatioFree'),
        vrect: document.getElementById('btnCropRatioVRect'),
        rect: document.getElementById('btnCropRatioRect'),
        '6x4': document.getElementById('btnCropRatio6x4'),
        '4x6': document.getElementById('btnCropRatio4x6'),
        healthmug: document.getElementById('btnCropRatioHealthmug'),
        '1:1': document.getElementById('btnCropRatio1_1'),
        a4: document.getElementById('btnCropRatioA4'),
        letter: document.getElementById('btnCropRatioLetter'),
      };

      // 3. Fine-Tune & Unit Switcher
      this.unitButtons = {
        mm: document.getElementById('btnUnitMm'),
        cm: document.getElementById('btnUnitCm'),
        inch: document.getElementById('btnUnitInch'),
      };
      this.unitLabels = {
        x: document.getElementById('unitLabelX'),
        y: document.getElementById('unitLabelY'),
        w: document.getElementById('unitLabelW'),
        h: document.getElementById('unitLabelH'),
      };
      this.fineInputs = {
        left: document.getElementById('cropFineLeft'),
        top: document.getElementById('cropFineTop'),
        width: document.getElementById('cropFineWidth'),
        height: document.getElementById('cropFineHeight'),
      };

      // 4. Presets
      this.presetDropdown = document.getElementById('cropPresetDropdown');
      this.btnPresetSave = document.getElementById('btnCropPresetSave');
      this.btnPresetRename = document.getElementById('btnCropPresetRename');
      this.btnPresetDelete = document.getElementById('btnCropPresetDelete');

      // 5. Page Selection
      this.scopeRadios = {
        all: document.getElementById('cropScopeOptionAll'),
        current: document.getElementById('cropScopeOptionCurrent'),
        custom: document.getElementById('cropScopeOptionCustom'),
      };
      this.customRangeWrap = document.getElementById('cropCustomRangeWrap');
      this.customRangeInput = document.getElementById('cropCustomRangeInput');
      this.rangeCountBadge = document.getElementById('cropRangeCountBadge');
      this.pageSelectionSummary = document.getElementById('cropPageSelectionSummary');

      // 6. Output & Quality
      this.outputMergedRadio = document.getElementById('cropOutputMerged');
      this.outputSeparateRadio = document.getElementById('cropOutputSeparate');
      this.qualitySelect = document.getElementById('cropQualitySelect');

      // 7. Actions & Status
      this.resetBottomBtn = document.getElementById('cropResetBottomBtn');
      this.previewBottomBtn = document.getElementById('cropPreviewBottomBtn');
      this.downloadBtn = document.getElementById('cropDownloadBtn');
      this.downloadBtnText = document.getElementById('cropDownloadBtnText');
      this.statusContainer = document.getElementById('cropStatusContainer');
      this.statusText = document.getElementById('cropStatusText');
      this.progressBar = document.getElementById('cropProgressBar');

      // Preview Modal
      this.previewModal = document.getElementById('cropPreviewModal');
      this.modalCloseBtn = document.getElementById('cropModalCloseBtn');
      this.modalBackBtn = document.getElementById('cropModalBackBtn');
      this.modalDownloadBtn = document.getElementById('cropModalDownloadBtn');
      this.modalDimensionsTag = document.getElementById('cropModalDimensionsTag');
      this.previewCanvas = document.getElementById('cropPreviewCanvas');
      this.modalNav = document.getElementById('cropModalNav');
      this.modalPrevBtn = document.getElementById('cropModalPrevBtn');
      this.modalNextBtn = document.getElementById('cropModalNextBtn');
      this.modalPageIndicator = document.getElementById('cropModalPageIndicator');

      this.init();
    }

    setStep(stepNum) {
      const pills = [this.stepPill1, this.stepPill2, this.stepPill3, this.stepPill4];
      pills.forEach((p, idx) => {
        if (!p) return;
        p.classList.toggle('active', idx + 1 === stepNum);
      });
    }

    init() {
      if (!this.dropzone) return;

      // Dropzone drag & drop
      this.dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        this.dropzone.classList.add('dragover');
      });
      this.dropzone.addEventListener('dragleave', () => this.dropzone.classList.remove('dragover'));
      this.dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        this.dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          this.handleIncomingFiles(Array.from(e.dataTransfer.files));
        }
      });

      this.fileInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleIncomingFiles(Array.from(e.target.files));
        }
      });

      // Mandatory Controls: ADD PDF, REPLACE, CLEAR ALL
      const cropReplaceInput = document.getElementById('cropReplaceInput');

      // ADD PDF
      this.addMoreFilesBtn?.addEventListener('click', () => {
        if (this.fileInput) {
          this.fileInput.value = '';
          this.fileInput.click();
        }
      });

      // REPLACE
      this.changeFileBtn?.addEventListener('click', () => {
        if (confirm('Replacing will remove your current selection and load the newly selected file(s). Continue?')) {
          if (cropReplaceInput) {
            cropReplaceInput.value = '';
            cropReplaceInput.click();
          } else if (this.fileInput) {
            this.fileInput.value = '';
            this.fileInput.click();
          }
        }
      });

      cropReplaceInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.files = [];
          this.handleIncomingFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });

      // CLEAR ALL
      this.clearSectionBtn?.addEventListener('click', () => {
        if (confirm('Are you sure you want to remove all files and reset?')) {
          this.clearAll();
        }
      });

      // Simplified Crop Controls Listeners:
      // Aspect Ratio Segmented Buttons (Free, 4x6, A4)
      if (this.ratioButtons) {
        Object.entries(this.ratioButtons).forEach(([ratioKey, btn]) => {
          btn?.addEventListener('click', () => {
            this.setRatio(ratioKey);
          });
        });
      }

      // Auto-Detect Button (method ka sahi naam autoDetectContent hai —
      // purana autoDetectCrop naam galat tha, isliye button dead tha)
      this.btnQuickAuto?.addEventListener('click', () => {
        this.autoDetectContent();
      });

      // Rotate Sidebar Button
      this.rotateSidebarBtn = document.getElementById('cropRotateSidebarBtn');
      this.rotateSidebarBtn?.addEventListener('click', () => {
        this.rotateCurrentPage();
      });

      // Stage wala Rotate button — pehle is par listener hi nahi tha (dead button tha)
      this.rotatePageBtn?.addEventListener('click', () => {
        this.rotateCurrentPage();
      });

      // Tap Mode (Ship, 2026-12-09): cursor click / mobile tap se 2 corner
      // select karke crop box banta hai — handles ghaseetna zaroori nahi.
      this.tapMode = false;
      this.tapPoints = [];
      this.btnTapMode = document.getElementById('btnCropTapMode');
      this.tapHint = document.getElementById('cropTapHint');
      this.btnTapMode?.addEventListener('click', () => this.toggleTapMode());
      this.canvasWrapper?.addEventListener('pointerdown', (e) => this.handleTapPoint(e), true);

      // Output mode (Ship, 2026-12-09): kai PDFs hon to har file ki alag
      // cropped PDF (ZIP mein) ya sab ek merged PDF — user ka option.
      this.outputMode = 'merged';
      this.outputMergedModeRadio = document.getElementById('cropOutputMergedMode');
      this.outputPerFileRadio = document.getElementById('cropOutputPerFileMode');
      this.outputHint = document.getElementById('cropOutputHint');
      const applyOutputMode = (m) => {
        this.outputMode = m;
        if (this.outputHint) {
          this.outputHint.textContent = m === 'perfile'
            ? 'Each file will get its own cropped PDF, and all of them will be downloaded together in one ZIP file.'
            : 'All pages from all files will be combined into a single PDF.';
        }
      };
      this.outputMergedModeRadio?.addEventListener('change', () => { if (this.outputMergedModeRadio.checked) applyOutputMode('merged'); });
      this.outputPerFileRadio?.addEventListener('change', () => { if (this.outputPerFileRadio.checked) applyOutputMode('perfile'); });

      // 3. Fine-Tune Position & Unit Switcher
      Object.entries(this.unitButtons).forEach(([unitKey, btn]) => {
        btn?.addEventListener('click', () => {
          this.setUnit(unitKey);
        });
      });

      // Fine-Tune input changes (live two-way sync)
      ['left', 'top', 'width', 'height'].forEach((field) => {
        this.fineInputs[field]?.addEventListener('input', () => {
          this.syncInputsToCropBox();
        });
        this.fineInputs[field]?.addEventListener('change', () => {
          this.syncInputsToCropBox();
          this.saveSettings();
        });
      });

      // 4. Presets Dropdown & CRUD
      this.initPresets();
      this.presetDropdown?.addEventListener('change', (e) => {
        this.applyPreset(e.target.value);
      });
      this.btnPresetSave?.addEventListener('click', () => this.saveCustomPreset());
      this.btnPresetRename?.addEventListener('click', () => this.renameCustomPreset());
      this.btnPresetDelete?.addEventListener('click', () => this.deleteCustomPreset());

      // 5. Page Scope Options
      Object.entries(this.scopeRadios).forEach(([scopeKey, radio]) => {
        radio?.addEventListener('change', () => {
          if (radio.checked) {
            this.setPageScope(scopeKey);
          }
        });
      });

      this.customRangeInput?.addEventListener('input', () => {
        this.updateCustomRangeDisplay();
      });

      // 6. Output & Quality
      this.outputMergedRadio?.addEventListener('change', () => {
        if (this.outputMergedRadio.checked) this.outputFormat = 'merged';
      });
      this.outputSeparateRadio?.addEventListener('change', () => {
        if (this.outputSeparateRadio.checked) this.outputFormat = 'separate';
      });
      this.qualitySelect?.addEventListener('change', (e) => {
        this.outputQuality = e.target.value;
      });

      // 7. Actions & Download
      this.resetBottomBtn?.addEventListener('click', () => {
        this.cropBox = { x: 0, y: 0, w: 1, h: 1 };
        this.lockedRatio = 'free';
        this.updateRatioUI();
        this.updateSelectionBoxFromNormalized();
        this.syncCropBoxToInputs();
        this.saveSettings();
      });

      this.previewBottomBtn?.addEventListener('click', () => this.openPreviewModal());
      this.modalCloseBtn?.addEventListener('click', () => this.closePreviewModal());
      this.modalBackBtn?.addEventListener('click', () => this.closePreviewModal());
      this.modalDownloadBtn?.addEventListener('click', () => {
        this.closePreviewModal();
        this.executeCrop();
      });
      this.previewModal?.addEventListener('click', (e) => {
        if (e.target === this.previewModal) this.closePreviewModal();
      });

      this.modalPrevBtn?.addEventListener('click', () => {
        if (this.currentPage > 1) {
          this.currentPage--;
          if (this.files[this.activeFileIndex]) this.files[this.activeFileIndex].currentPage = this.currentPage;
          this.renderActivePage().then(() => this.drawModalPreview());
        }
      });
      this.modalNextBtn?.addEventListener('click', () => {
        if (this.currentPage < this.totalPages) {
          this.currentPage++;
          if (this.files[this.activeFileIndex]) this.files[this.activeFileIndex].currentPage = this.currentPage;
          this.renderActivePage().then(() => this.drawModalPreview());
        }
      });

      this.headerActionBtn = document.getElementById('cropHeaderActionBtn');
      this.stageActionBtn = document.getElementById('cropStageActionBtn');
      this.downloadBtnBottom = document.getElementById('cropDownloadBtnBottom');
      this.mobilePreviewBtn = document.getElementById('cropMobilePreviewBtn');
      this.mobileResetBtn = document.getElementById('cropMobileResetBtn');
      this.mobileDownloadBtn = document.getElementById('cropMobileDownloadBtn');
      this.mobileDownloadBtnText = document.getElementById('cropMobileDownloadBtnText');

      this.downloadBtn?.addEventListener('click', () => this.executeCrop());
      this.headerActionBtn?.addEventListener('click', () => this.executeCrop());
      this.stageActionBtn?.addEventListener('click', () => this.executeCrop());
      this.downloadBtnBottom?.addEventListener('click', () => this.executeCrop());
      this.mobileDownloadBtn?.addEventListener('click', () => this.executeCrop());
      this.mobilePreviewBtn?.addEventListener('click', () => this.openPreviewModal());
      this.mobileResetBtn?.addEventListener('click', () => {
        this.cropBox = { x: 0, y: 0, w: 1, h: 1 };
        this.lockedRatio = 'free';
        this.updateRatioUI();
        this.updateSelectionBoxFromNormalized();
        this.syncCropBoxToInputs();
        this.saveSettings();
      });

      // Interactive Pointer / Mouse / Touch events for Selection Box & 8 handles
      this.initInteractionEvents();

      // Window resize repositioning
      window.addEventListener('resize', () => {
        if (this.workspace && this.workspace.style.display !== 'none' && this.baseCanvas && this.baseCanvas.width > 0) {
          this.updateSelectionBoxFromNormalized();
        }
      });

      this.restoreSession();
    }

    clearAll() {
      if (this.workspace) this.workspace.style.display = 'none';
      if (this.dropzone) this.dropzone.style.display = 'block';
      if (this.fileInput) this.fileInput.value = '';
      this.files = [];
      this.activeFileIndex = 0;
      this.currentFile = null;
      this.rawBytes = null;
      this.pdfDoc = null;
      this.pdfJsDoc = null;
      this.currentPage = 1;
      this.totalPages = 1;
      this.pageRotation = 0;
      this.cropBox = { x: 0.1, y: 0.05, w: 0.8, h: 0.6 };

      if (this.baseCanvas) {
        const ctx = this.baseCanvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, this.baseCanvas.width, this.baseCanvas.height);
        this.baseCanvas.width = 0;
        this.baseCanvas.height = 0;
      }
      if (this.selectionBox) this.selectionBox.style.display = 'none';
      if (this.thumbnailsGrid) this.thumbnailsGrid.innerHTML = '';
      if (this.multiFileContainer) this.multiFileContainer.style.display = 'none';
      if (this.multiFileBadge) this.multiFileBadge.style.display = 'none';

      ToolsIDB.clearToolFiles('crop');
      try { localStorage.removeItem('shipcrop_crop_settings'); } catch(e) {}
      this.setStep(1);
    }

    async handleIncomingFiles(fileList) {
      const pdfFiles = fileList.filter(f => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf');
      if (pdfFiles.length === 0) {
        alert('Please upload valid PDF files.');
        return;
      }

      this.setStatus('Loading PDF files...', 10);
      for (const file of pdfFiles) {
        try {
          const buffer = await file.arrayBuffer();
          const rawBytes = new Uint8Array(buffer);
          const pdfDoc = await PDFLib.PDFDocument.load(rawBytes.slice(), { ignoreEncryption: true });
          let pdfJsDoc = null;
          if (window.pdfjsLib) {
            const loadingTask = pdfjsLib.getDocument({ data: rawBytes.slice() });
            pdfJsDoc = await loadingTask.promise;
          }

          this.files.push({
            id: 'pdf_' + Math.random().toString(36).substring(2, 9),
            file,
            rawBytes,
            pdfDoc,
            pdfJsDoc,
            totalPages: pdfDoc.getPageCount(),
            currentPage: 1,
            rotation: 0,
            cropBox: { x: 0.1, y: 0.05, w: 0.8, h: 0.6 },
          });
        } catch (err) {
          console.error('Failed to load PDF file:', file.name, err);
          alert(`Failed to load ${file.name}: ${err.message}`);
        }
      }

      this.hideStatus();
      if (this.files.length === 0) return;

      this.updateMultiFileUI();
      await this.switchActiveFile(this.files.length - pdfFiles.length); // Switch to first newly added file
      ToolsIDB.saveToolFiles('crop', this.files.map(f => f.file));
    }

    updateMultiFileUI() {
      const count = this.files.length;
      if (count > 1) {
        if (this.multiFileContainer) this.multiFileContainer.style.display = 'flex';
        if (this.multiFileBadge) {
          this.multiFileBadge.style.display = 'inline-block';
          this.multiFileBadge.textContent = `${count} Files`;
        }
        if (this.fileSelectDropdown) {
          this.fileSelectDropdown.innerHTML = '';
          this.files.forEach((f, idx) => {
            const opt = document.createElement('option');
            opt.value = idx;
            opt.textContent = `${idx + 1}. ${f.file.name} (${f.totalPages}p)`;
            this.fileSelectDropdown.appendChild(opt);
          });
          this.fileSelectDropdown.value = this.activeFileIndex;
        }
      } else {
        if (this.multiFileContainer) this.multiFileContainer.style.display = 'none';
        if (this.multiFileBadge) this.multiFileBadge.style.display = 'none';
      }
    }

    async switchActiveFile(index) {
      if (!this.files[index]) return;
      this.activeFileIndex = index;
      const f = this.files[index];
      this.currentFile = f.file;
      this.rawBytes = f.rawBytes;
      this.pdfDoc = f.pdfDoc;
      this.pdfJsDoc = f.pdfJsDoc;
      this.totalPages = f.totalPages;
      this.currentPage = Math.min(Math.max(1, f.currentPage || 1), this.totalPages);
      this.pageRotation = f.rotation || 0;
      if (f.cropBox) this.cropBox = { ...f.cropBox };

      if (this.dropzone) this.dropzone.style.display = 'none';
      if (this.workspace) this.workspace.style.display = 'block';
      this.setStep(2);

      // Metadata
      if (this.filenameDisplay) this.filenameDisplay.textContent = this.currentFile.name;
      if (this.fileSizeDisplay) this.fileSizeDisplay.textContent = this.formatFileSize(this.currentFile.size);
      if (this.pageBadge) this.pageBadge.textContent = `${this.totalPages} ${this.totalPages === 1 ? 'Page' : 'Pages'}`;
      if (this.thumbCount) this.thumbCount.textContent = this.totalPages;
      if (this.totalPageSpan) this.totalPageSpan.textContent = this.totalPages;
      if (this.jumpPageInput) {
        this.jumpPageInput.max = this.totalPages;
        this.jumpPageInput.value = this.currentPage;
      }
      if (this.fileSelectDropdown) this.fileSelectDropdown.value = index;

      const hasMultiPages = this.totalPages > 1;
      if (this.pageNavControls) this.pageNavControls.style.display = hasMultiPages ? 'flex' : 'none';
      if (this.thumbnailsSection) this.thumbnailsSection.style.display = hasMultiPages ? 'block' : 'none';

      await this.renderActivePage();
      if (hasMultiPages) {
        await this.renderThumbnails();
      }
      this.updateScopeDisplay();
      this.saveSettings();
    }

    toggleTapMode() {
      this.tapMode = !this.tapMode;
      this.tapPoints = [];
      this.clearTapDots();
      if (this.btnTapMode) {
        this.btnTapMode.classList.toggle('primary-tint', this.tapMode);
        this.btnTapMode.style.background = this.tapMode ? '#2563eb' : '';
        this.btnTapMode.style.color = this.tapMode ? '#fff' : '';
      }
      if (this.tapHint) {
        this.tapHint.style.display = this.tapMode ? 'block' : 'none';
        if (this.tapHint) this.tapHint.textContent = 'Tap Mode is ON — tap or click the first corner on the page, then the second corner. The crop box will be created between those two points.';
      }
    }

    clearTapDots() {
      if (this.canvasWrapper) {
        this.canvasWrapper.querySelectorAll('.crop-tap-dot').forEach(d => d.remove());
      }
    }

    handleTapPoint(e) {
      if (!this.tapMode || !this.baseCanvas || this.baseCanvas.width === 0) return;
      // Tap mode mein drag shuru na ho — event yahin roko
      e.preventDefault();
      e.stopPropagation();

      const rect = this.baseCanvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

      this.tapPoints.push({ x: nx, y: ny });

      // Tap point par nishan (dot) dikhao
      if (this.canvasWrapper) {
        const dot = document.createElement('div');
        dot.className = 'crop-tap-dot';
        dot.style.left = (nx * 100) + '%';
        dot.style.top = (ny * 100) + '%';
        this.canvasWrapper.appendChild(dot);
      }

      if (this.tapPoints.length < 2) {
        if (this.tapHint) this.tapHint.textContent = 'First corner set ✓ — now tap or click the second corner.';
        return;
      }

      const [p1, p2] = this.tapPoints;
      const x = Math.min(p1.x, p2.x);
      const y = Math.min(p1.y, p2.y);
      const w = Math.abs(p2.x - p1.x);
      const h = Math.abs(p2.y - p1.y);
      this.tapPoints = [];
      this.clearTapDots();

      if (w < 0.02 || h < 0.02) {
        if (this.tapHint) this.tapHint.textContent = 'That box was too small — please tap two corners that are further apart.';
        return;
      }

      this.cropBox = { x, y, w, h };
      this.enforceRatioIfNeeded();
      this.updateSelectionBoxFromNormalized();
      this.syncCropBoxToInputs();
      this.saveSettings();
      if (this.tapHint) this.tapHint.textContent = 'Crop box created ✓ — to change it, tap two corners again, or turn off Tap Mode and adjust it with the handles.';
    }

    rotateCurrentPage() {
      this.pageRotation = (this.pageRotation + 90) % 360;
      if (this.files[this.activeFileIndex]) {
        this.files[this.activeFileIndex].rotation = this.pageRotation;
      }
      // Crop box bhi page ke saath ghumao (90° CW): warna box screen par wahi
      // reh jata hai aur uska size badal jata hai — box content ke saath chale.
      if (this.cropBox) {
        const { x, y, w, h } = this.cropBox;
        this.cropBox = { x: 1 - (y + h), y: x, w: h, h: w };
        if (this.files[this.activeFileIndex]) {
          this.files[this.activeFileIndex].cropBox = { ...this.cropBox };
        }
      }
      this.renderActivePage();
    }

    async renderActivePage() {
      if (!this.pdfJsDoc) return;

      const page = await this.pdfJsDoc.getPage(this.currentPage);
      // Incorporate manual clockwise rotation if set
      const baseRotation = (page.rotate + this.pageRotation) % 360;
      const baseViewport = page.getViewport({ scale: 1, rotation: baseRotation });

      // Visual page dimensions in points and mm
      this.pagePdfWidth = baseViewport.width;
      this.pagePdfHeight = baseViewport.height;
      this.pagePdfWidthMm = baseViewport.width / 2.83464567;
      this.pagePdfHeightMm = baseViewport.height / 2.83464567;

      if (this.currentPageSpan) this.currentPageSpan.textContent = this.currentPage;
      if (this.jumpPageInput) this.jumpPageInput.value = this.currentPage;
      if (this.prevPageBtn) this.prevPageBtn.disabled = this.currentPage <= 1;
      if (this.nextPageBtn) this.nextPageBtn.disabled = this.currentPage >= this.totalPages;

      // Fit preview stage: compact portrait phone-screen style layout when appropriate
      const containerW = (this.stageContainer?.clientWidth || 500) - 32;
      const containerH = Math.min(480, Math.max(300, window.innerHeight - 260));
      const isPortrait = baseViewport.height >= baseViewport.width;
      const maxDisplayW = isPortrait ? Math.min(380, containerW) : Math.min(520, containerW);
      const fitScale = Math.min(maxDisplayW / baseViewport.width, containerH / baseViewport.height);
      const renderScale = Math.max(1.2, fitScale * (window.devicePixelRatio > 1 ? 2 : 1.5));
      const viewport = page.getViewport({ scale: renderScale, rotation: baseRotation });

      this.baseCanvas.width = viewport.width;
      this.baseCanvas.height = viewport.height;

      const displayW = Math.round(baseViewport.width * fitScale);
      const displayH = Math.round(baseViewport.height * fitScale);
      this.baseCanvas.style.width = `${displayW}px`;
      this.baseCanvas.style.height = `${displayH}px`;

      const ctx = this.baseCanvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;

      if (this.selectionBox) {
        this.selectionBox.style.display = 'block';
        this.updateSelectionBoxFromNormalized();
      }
      this.syncCropBoxToInputs();

      // Highlight active thumbnail
      if (this.thumbnailsGrid) {
        const allThumbs = this.thumbnailsGrid.querySelectorAll('.page-thumb-card');
        allThumbs.forEach((thumb, idx) => {
          thumb.classList.toggle('active-thumb', idx + 1 === this.currentPage);
        });
      }
    }

    async renderThumbnails() {
      if (!this.thumbnailsGrid || !this.pdfJsDoc) return;
      this.thumbnailsGrid.innerHTML = '';
      const total = this.pdfJsDoc.numPages;

      for (let i = 1; i <= total; i++) {
        const card = document.createElement('div');
        card.className = `page-thumb-card ${i === this.currentPage ? 'active-thumb' : ''}`;
        card.innerHTML = `
          <div class="page-thumb-canvas-box">
            <canvas id="cropThumb_${i}"></canvas>
          </div>
          <span class="page-thumb-num">Page ${i}</span>
        `;

        card.addEventListener('click', () => {
          this.currentPage = i;
          if (this.files[this.activeFileIndex]) this.files[this.activeFileIndex].currentPage = i;
          this.renderActivePage();
          this.updateScopeDisplay();
        });

        this.thumbnailsGrid.appendChild(card);

        // Async render thumbnail canvas with cooperative yielding
        try {
          const page = await this.pdfJsDoc.getPage(i);
          const canvas = card.querySelector('canvas');
          if (canvas) {
            const rotation = (page.rotate + (this.files[this.activeFileIndex]?.rotation || 0)) % 360;
            const viewport = page.getViewport({ scale: 0.28, rotation });
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const ctx = canvas.getContext('2d');
            await page.render({ canvasContext: ctx, viewport }).promise;
          }
        } catch (e) {
          console.warn('Crop thumbnail render notice:', e);
        }

        if (i % 3 === 0) {
          await new Promise(r => setTimeout(r, 0));
        }
      }
    }

    // =========================================================================
    // 1. QUICK CROP AUTO-DETECTION (CANVAS LUMINANCE SCANNER)
    // =========================================================================
    autoDetectContent() {
      if (!this.baseCanvas || this.baseCanvas.width === 0 || this.baseCanvas.height === 0) return;
      const ctx = this.baseCanvas.getContext('2d');
      const w = this.baseCanvas.width;
      const h = this.baseCanvas.height;
      const imgData = ctx.getImageData(0, 0, w, h);
      const data = imgData.data;

      let minX = w, maxX = 0, minY = h, maxY = 0;
      let found = false;

      // Sample pixels with a step of ~2-4px for high speed and accuracy
      const step = Math.max(1, Math.floor(Math.min(w, h) / 320));
      for (let y = 0; y < h; y += step) {
        const rowOffset = y * w * 4;
        for (let x = 0; x < w; x += step) {
          const idx = rowOffset + x * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const a = data[idx + 3];

          // Check if non-white and non-transparent
          if (a > 30) {
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum < 240) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
              found = true;
            }
          }
        }
      }

      if (!found || maxX <= minX || maxY <= minY) {
        // Fallback: 80% center
        this.cropBox = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
      } else {
        // Add safe 3% margin around content
        const padX = (maxX - minX) * 0.035;
        const padY = (maxY - minY) * 0.035;
        const safeLeft = Math.max(0, minX - padX);
        const safeTop = Math.max(0, minY - padY);
        const safeRight = Math.min(w, maxX + padX);
        const safeBottom = Math.min(h, maxY + padY);

        this.cropBox = {
          x: safeLeft / w,
          y: safeTop / h,
          w: (safeRight - safeLeft) / w,
          h: (safeBottom - safeTop) / h,
        };
      }

      this.enforceRatioIfNeeded();
      this.updateSelectionBoxFromNormalized();
      this.syncCropBoxToInputs();
      this.saveSettings();
    }

    setVerticalRectLabel() {
      // Standard vertical rectangular shipping label (4×6 thermal, Delhivery, portrait barcode & courier slip)
      // Standard 100mm wide × 150mm high (ratio 2:3 / 0.6667)
      const pageW = this.pagePdfWidthMm || 210;
      const pageH = this.pagePdfHeightMm || 297;
      const targetW = Math.min(100, pageW * 0.9);
      const targetH = Math.min(150, pageH * 0.9);
      const wRatio = Math.min(0.95, Math.max(0.2, targetW / pageW));
      const hRatio = Math.min(0.95, Math.max(0.2, targetH / pageH));

      this.cropBox = {
        x: Math.max(0, (1 - wRatio) / 2),
        y: Math.max(0, (1 - hRatio) / 2),
        w: wRatio,
        h: hRatio,
      };
      this.lockedRatio = 'vrect';
      this.updateRatioUI();
      this.updateSelectionBoxFromNormalized();
      this.syncCropBoxToInputs();
      this.saveSettings();
    }

    setRectangularLabel() {
      // Standard rectangular shipping label (Flipkart, Amazon, Meesho, 6x4)
      // Fits ~168mm wide × ~95-100mm high on standard A4, aligned to top label section
      const pageW = this.pagePdfWidthMm || 210;
      const pageH = this.pagePdfHeightMm || 297;
      const targetW = Math.min(175, pageW * 0.88);
      const targetH = Math.min(105, pageH * 0.44);
      const wRatio = Math.min(0.96, Math.max(0.4, targetW / pageW));
      const hRatio = Math.min(0.55, Math.max(0.25, targetH / pageH));

      this.cropBox = {
        x: Math.max(0, (1 - wRatio) / 2),
        y: 0.025, // Aligned to top shipping label section
        w: wRatio,
        h: hRatio,
      };
      this.lockedRatio = 'rect';
      this.updateRatioUI();
      this.updateSelectionBoxFromNormalized();
      this.syncCropBoxToInputs();
      this.saveSettings();
    }

    // =========================================================================
    // 2. ASPECT RATIO LOCKING
    // =========================================================================
    getAspectRatioValue(ratioKey) {
      if (ratioKey === '1:1') return 1.0;
      if (ratioKey === 'vrect') return 4.0 / 6.0; // 0.6667 portrait 4×6 vertical rectangular label
      if (ratioKey === 'rect') return 168.0 / 100.0; // 1.68 standard horizontal rectangular label
      if (ratioKey === 'healthmug' || ratioKey === '115x163') return 115.0 / 163.0; // Healthmug 115×163 mm label
      if (ratioKey === '6x4') return 6.0 / 4.0; // 1.5 standard 6x4 landscape label
      if (ratioKey === '4x6') return 4.0 / 6.0; // ~0.6667 portrait 4x6 label
      if (ratioKey === 'a4') return 210.0 / 297.0; // ~0.70707
      if (ratioKey === 'letter') return 8.5 / 11.0; // ~0.7727
      return null;
    }

    setRatio(ratioKey) {
      this.lockedRatio = ratioKey;
      this.updateRatioUI();
      if (ratioKey !== 'free') {
        this.enforceRatioIfNeeded();
        this.updateSelectionBoxFromNormalized();
        this.syncCropBoxToInputs();
      }
      this.saveSettings();
    }

    updateRatioUI() {
      Object.entries(this.ratioButtons).forEach(([key, btn]) => {
        btn?.classList.toggle('active', key === this.lockedRatio);
      });
      if (this.currentRatioBadge) {
        const labels = {
          free: 'Free',
          vrect: 'Vertical Rect (4×6)',
          rect: 'Horizontal Rect (1.68)',
          '6x4': '6×4 Label',
          '4x6': '4×6 Label',
          healthmug: '115×163 Healthmug',
          '1:1': '1:1 Square',
          a4: 'A4 Ratio',
          letter: 'Letter Ratio',
        };
        this.currentRatioBadge.textContent = labels[this.lockedRatio] || 'Free';
      }
    }

    enforceRatioIfNeeded() {
      const targetRatio = this.getAspectRatioValue(this.lockedRatio);
      if (!targetRatio || !this.pagePdfWidth || !this.pagePdfHeight) return;

      const pageRatio = this.pagePdfHeight / this.pagePdfWidth;
      const targetNormRatio = targetRatio * pageRatio;

      let newW = this.cropBox.w;
      let newH = newW / targetNormRatio;

      if (newH > 1) {
        newH = 1;
        newW = newH * targetNormRatio;
      }
      if (newW > 1) {
        newW = 1;
        newH = newW / targetNormRatio;
      }

      // Re-center box if needed
      let newX = this.cropBox.x;
      let newY = this.cropBox.y;
      if (newX + newW > 1) newX = Math.max(0, 1 - newW);
      if (newY + newH > 1) newY = Math.max(0, 1 - newH);

      this.cropBox = {
        x: Math.max(0, newX),
        y: Math.max(0, newY),
        w: Math.min(1, newW),
        h: Math.min(1, newH),
      };
    }

    // =========================================================================
    // 3. FINE-TUNE INPUTS & UNIT SWITCHER (MM, CM, INCH)
    // =========================================================================
    setUnit(unitKey) {
      if (!['mm', 'cm', 'inch'].includes(unitKey)) return;
      this.activeUnit = unitKey;
      Object.entries(this.unitButtons).forEach(([key, btn]) => {
        btn?.classList.toggle('active', key === unitKey);
      });
      Object.values(this.unitLabels).forEach((lbl) => {
        if (lbl) lbl.textContent = unitKey === 'inch' ? 'in' : unitKey;
      });
      this.syncCropBoxToInputs();
    }

    ptToUnit(pt, unit) {
      if (unit === 'cm') return pt / 28.3464567;
      if (unit === 'inch') return pt / 72.0;
      return pt / 2.83464567; // mm
    }

    unitToPt(val, unit) {
      if (unit === 'cm') return val * 28.3464567;
      if (unit === 'inch') return val * 72.0;
      return val * 2.83464567; // mm
    }

    syncInputsToCropBox() {
      const u = this.activeUnit;
      const leftVal = parseFloat(this.fineInputs.left?.value) || 0;
      const topVal = parseFloat(this.fineInputs.top?.value) || 0;
      let widthVal = parseFloat(this.fineInputs.width?.value) || 10;
      let heightVal = parseFloat(this.fineInputs.height?.value) || 10;

      // Convert from unit to PDF points
      const leftPt = this.unitToPt(leftVal, u);
      const topPt = this.unitToPt(topVal, u);
      let widthPt = this.unitToPt(widthVal, u);
      let heightPt = this.unitToPt(heightVal, u);

      // If ratio is locked, adjust height to match width
      const targetRatio = this.getAspectRatioValue(this.lockedRatio);
      if (targetRatio) {
        heightPt = widthPt / targetRatio;
        if (this.fineInputs?.height) {
          this.fineInputs.height.value = this.ptToUnit(heightPt, u).toFixed(1);
        }
      }

      // Convert to normalized [0, 1]
      const normW = Math.max(0.02, Math.min(1, widthPt / this.pagePdfWidth));
      const normH = Math.max(0.02, Math.min(1, heightPt / this.pagePdfHeight));
      const normX = Math.max(0, Math.min(1 - normW, leftPt / this.pagePdfWidth));
      const normY = Math.max(0, Math.min(1 - normH, topPt / this.pagePdfHeight));

      this.cropBox = { x: normX, y: normY, w: normW, h: normH };
      this.updateSelectionBoxFromNormalized();
    }

    syncCropBoxToInputs() {
      const u = this.activeUnit;
      const leftPt = this.cropBox.x * this.pagePdfWidth;
      const topPt = this.cropBox.y * this.pagePdfHeight;
      const widthPt = this.cropBox.w * this.pagePdfWidth;
      const heightPt = this.cropBox.h * this.pagePdfHeight;

      const leftUnit = this.ptToUnit(leftPt, u);
      const topUnit = this.ptToUnit(topPt, u);
      const widthUnit = this.ptToUnit(widthPt, u);
      const heightUnit = this.ptToUnit(heightPt, u);

      const decimals = u === 'inch' ? 2 : 1;
      if (this.fineInputs.left && document.activeElement !== this.fineInputs.left) {
        this.fineInputs.left.value = leftUnit.toFixed(decimals);
      }
      if (this.fineInputs.top && document.activeElement !== this.fineInputs.top) {
        this.fineInputs.top.value = topUnit.toFixed(decimals);
      }
      if (this.fineInputs.width && document.activeElement !== this.fineInputs.width) {
        this.fineInputs.width.value = widthUnit.toFixed(decimals);
      }
      if (this.fineInputs.height && document.activeElement !== this.fineInputs.height) {
        this.fineInputs.height.value = heightUnit.toFixed(decimals);
      }

      // Live dimension badge strings
      const widthMm = (this.cropBox.w * this.pagePdfWidthMm).toFixed(1);
      const heightMm = (this.cropBox.h * this.pagePdfHeightMm).toFixed(1);
      const labelText = `${Math.round(widthMm)} × ${Math.round(heightMm)} mm`;

      if (this.infoTag) this.infoTag.textContent = labelText;
      if (this.actionSummaryTag) this.actionSummaryTag.textContent = labelText;
    }

    // =========================================================================
    // 4. PRESETS (SAVE, APPLY, RENAME, DELETE)
    // =========================================================================
    initPresets() {
      this.renderPresetDropdown();
    }

    getCustomPresets() {
      try {
        const raw = localStorage.getItem('shipcrop_pdf_crop_presets');
        return raw ? JSON.parse(raw) : [];
      } catch (e) {
        return [];
      }
    }

    saveCustomPresetsList(list) {
      try {
        localStorage.setItem('shipcrop_pdf_crop_presets', JSON.stringify(list));
      } catch (e) {}
    }

    renderPresetDropdown(selectedVal = 'manual') {
      if (!this.presetDropdown) return;
      this.presetDropdown.innerHTML = `
        <option value="manual">Custom Area (Freeform)</option>
        <option value="rect_vertical">Vertical Rectangle (4×6" / 100 × 150 mm)</option>
        <option value="rect_flipkart">Horizontal Rectangle (Flipkart/Amazon ~168×95 mm)</option>
        <option value="healthmug">Healthmug Medicine Label (115 × 163 mm)</option>
        <option value="rect_6x4">6×4" Landscape Label (150 × 100 mm)</option>
        <option value="thermal4x6">4×6" Portrait Label (100 × 150 mm)</option>
        <option value="rect_3_2">3:2 Landscape Rectangle</option>
        <option value="a4">Standard A4 Sheet (210 × 297 mm)</option>
        <option value="square">Square Format (1:1)</option>
        <option value="meesho">Meesho Shipping Label (Auto-Fit)</option>
        <option value="halfa4">A4 Half-Page (Top 50%)</option>
      `;

      const customList = this.getCustomPresets();
      if (customList.length > 0) {
        const optgroup = document.createElement('optgroup');
        optgroup.label = 'My Saved Presets';
        customList.forEach((p) => {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = `★ ${p.name}`;
          optgroup.appendChild(opt);
        });
        this.presetDropdown.appendChild(optgroup);
      }

      this.presetDropdown.value = selectedVal;
    }

    applyPreset(presetKey) {
      if (presetKey === 'rect_vertical') {
        this.setVerticalRectLabel();
        return;
      } else if (presetKey === 'rect_flipkart') {
        this.setRectangularLabel();
        return;
      } else if (presetKey === 'healthmug') {
        const targetW = 115;
        const targetH = 163;
        const wRatio = Math.min(1, targetW / this.pagePdfWidthMm);
        const hRatio = Math.min(1, targetH / this.pagePdfHeightMm);
        this.cropBox = {
          x: Math.max(0, (1 - wRatio) / 2),
          y: Math.max(0, (1 - hRatio) / 2),
          w: wRatio,
          h: hRatio,
        };
        this.setRatio('healthmug');
        return;
      } else if (presetKey === 'rect_6x4') {
        const targetW = 150;
        const targetH = 100;
        const wRatio = Math.min(1, targetW / this.pagePdfWidthMm);
        const hRatio = Math.min(1, targetH / this.pagePdfHeightMm);
        this.cropBox = {
          x: Math.max(0, (1 - wRatio) / 2),
          y: Math.max(0, (1 - hRatio) / 2),
          w: wRatio,
          h: hRatio,
        };
        this.setRatio('6x4');
        return;
      } else if (presetKey === 'rect_3_2') {
        const sizeW = Math.min(0.9, this.cropBox.w || 0.8);
        this.cropBox = {
          x: Math.max(0, (1 - sizeW) / 2),
          y: Math.max(0, (1 - (sizeW / 1.5)) / 2),
          w: sizeW,
          h: sizeW / 1.5,
        };
        this.setRatio('rect');
        return;
      } else if (presetKey === 'thermal4x6') {
        const targetW = 100;
        const targetH = 150;
        const wRatio = Math.min(1, targetW / this.pagePdfWidthMm);
        const hRatio = Math.min(1, targetH / this.pagePdfHeightMm);
        this.cropBox = {
          x: Math.max(0, (1 - wRatio) / 2),
          y: Math.max(0, (1 - hRatio) / 2),
          w: wRatio,
          h: hRatio,
        };
        this.setRatio('4x6');
      } else if (presetKey === 'a4') {
        const targetW = 210;
        const targetH = 297;
        const wRatio = Math.min(1, targetW / this.pagePdfWidthMm);
        const hRatio = Math.min(1, targetH / this.pagePdfHeightMm);
        this.cropBox = {
          x: Math.max(0, (1 - wRatio) / 2),
          y: Math.max(0, (1 - hRatio) / 2),
          w: wRatio,
          h: hRatio,
        };
        this.setRatio('a4');
      } else if (presetKey === 'square') {
        const size = Math.min(this.cropBox.w, this.cropBox.h, 0.75);
        this.cropBox = {
          x: Math.max(0, (1 - size) / 2),
          y: Math.max(0, (1 - size) / 2),
          w: size,
          h: size,
        };
        this.setRatio('1:1');
      } else if (presetKey === 'meesho') {
        this.cropBox = { x: 0.04, y: 0.02, w: 0.92, h: 0.53 };
        this.setRatio('free');
      } else if (presetKey === 'halfa4') {
        this.cropBox = { x: 0.02, y: 0.02, w: 0.96, h: 0.48 };
        this.setRatio('free');
      } else if (presetKey.startsWith('custom_')) {
        const customList = this.getCustomPresets();
        const found = customList.find(p => p.id === presetKey);
        if (found && found.cropBox) {
          this.cropBox = { ...found.cropBox };
          if (found.ratio) this.setRatio(found.ratio);
          if (found.unit) this.setUnit(found.unit);
        }
      }

      this.updateSelectionBoxFromNormalized();
      this.syncCropBoxToInputs();
      this.saveSettings();
    }

    saveCustomPreset() {
      const name = prompt('Enter a name for this custom crop preset:', 'My Custom Preset');
      if (!name || !name.trim()) return;

      const newId = 'custom_' + Date.now();
      const newPreset = {
        id: newId,
        name: name.trim(),
        cropBox: { ...this.cropBox },
        ratio: this.lockedRatio,
        unit: this.activeUnit,
      };

      const list = this.getCustomPresets();
      list.push(newPreset);
      this.saveCustomPresetsList(list);
      this.renderPresetDropdown(newId);
    }

    renameCustomPreset() {
      const currentVal = this.presetDropdown?.value;
      if (!currentVal || !currentVal.startsWith('custom_')) {
        alert('Please select a saved custom preset from the dropdown first to rename it.');
        return;
      }
      const list = this.getCustomPresets();
      const idx = list.findIndex(p => p.id === currentVal);
      if (idx === -1) return;

      const newName = prompt('Enter a new name for this preset:', list[idx].name);
      if (!newName || !newName.trim()) return;

      list[idx].name = newName.trim();
      this.saveCustomPresetsList(list);
      this.renderPresetDropdown(currentVal);
    }

    deleteCustomPreset() {
      const currentVal = this.presetDropdown?.value;
      if (!currentVal || !currentVal.startsWith('custom_')) {
        alert('Please select a saved custom preset from the dropdown first to delete it.');
        return;
      }
      if (!confirm('Are you sure you want to delete this custom preset?')) return;

      let list = this.getCustomPresets();
      list = list.filter(p => p.id !== currentVal);
      this.saveCustomPresetsList(list);
      this.renderPresetDropdown('manual');
    }

    // =========================================================================
    // 5. PAGE SELECTION & CUSTOM RANGE
    // =========================================================================
    setPageScope(scopeKey) {
      this.pageScope = scopeKey;
      if (this.customRangeWrap) {
        this.customRangeWrap.style.display = scopeKey === 'custom' ? 'flex' : 'none';
      }
      this.updateScopeDisplay();
    }

    parseCustomPageRange(rangeStr, totalPages) {
      if (!rangeStr || !rangeStr.trim()) return [];
      const parts = rangeStr.split(/[,;s]+/);
      const pages = new Set();
      for (const part of parts) {
        if (!part) continue;
        if (part.includes('-')) {
          const [startStr, endStr] = part.split('-');
          const start = parseInt(startStr, 10);
          const end = parseInt(endStr, 10);
          if (!isNaN(start) && !isNaN(end)) {
            const low = Math.max(1, Math.min(start, end));
            const high = Math.min(totalPages, Math.max(start, end));
            for (let p = low; p <= high; p++) {
              pages.add(p);
            }
          }
        } else {
          const p = parseInt(part, 10);
          if (!isNaN(p) && p >= 1 && p <= totalPages) {
            pages.add(p);
          }
        }
      }
      return Array.from(pages).sort((a, b) => a - b);
    }

    updateCustomRangeDisplay() {
      const val = this.customRangeInput?.value || '';
      const pages = this.parseCustomPageRange(val, this.totalPages);
      if (this.rangeCountBadge) {
        this.rangeCountBadge.textContent = `${pages.length} pages`;
      }
      if (this.pageSelectionSummary) {
        this.pageSelectionSummary.textContent = pages.length > 0
          ? `Will crop ${pages.length} selected pages (${pages.slice(0, 5).join(', ')}${pages.length > 5 ? '...' : ''})`
          : 'Enter valid page range (e.g. 1-3, 5, 8)';
      }
    }

    updateScopeDisplay() {
      if (this.pageSelectionSummary) {
        if (this.pageScope === 'all') {
          this.pageSelectionSummary.textContent = `All ${this.totalPages} pages will be cropped to these exact dimensions`;
        } else if (this.pageScope === 'current') {
          this.pageSelectionSummary.textContent = `Only current Page ${this.currentPage} will be cropped`;
        } else {
          this.updateCustomRangeDisplay();
        }
      }
    }

    // =========================================================================
    // INTERACTIVE POINTER / MOUSE / TOUCH EVENTS
    // =========================================================================
    initInteractionEvents() {
      if (!this.selectionBox) return;

      let rafId = null;
      let pendingEvent = null;

      const processMove = () => {
        rafId = null;
        if (!this.isInteracting || !pendingEvent) return;

        const clientX = pendingEvent.clientX;
        const clientY = pendingEvent.clientY;

        const canvasRect = this.baseCanvas.getBoundingClientRect();
        const canvasW = canvasRect.width || this.baseCanvas.clientWidth || this.baseCanvas.width;
        const canvasH = canvasRect.height || this.baseCanvas.clientHeight || this.baseCanvas.height;
        if (canvasW <= 0 || canvasH <= 0) return;

        const deltaX = clientX - this.dragStartX;
        const deltaY = clientY - this.dragStartY;
        const minSize = 25; // minimum pixel dimension

        const L0 = this.boxStart.x;
        const T0 = this.boxStart.y;
        const R0 = this.boxStart.x + this.boxStart.w;
        const B0 = this.boxStart.y + this.boxStart.h;

        let newX = L0;
        let newY = T0;
        let newW = this.boxStart.w;
        let newH = this.boxStart.h;

        const type = this.interactionType;
        const targetRatio = this.getAspectRatioValue(this.lockedRatio);
        const pixelRatio = targetRatio ? (targetRatio * (this.pagePdfHeight / this.pagePdfWidth) * (canvasW / canvasH)) : null;

        if (type === 'drag') {
          newX = Math.max(0, Math.min(canvasW - this.boxStart.w, L0 + deltaX));
          newY = Math.max(0, Math.min(canvasH - this.boxStart.h, T0 + deltaY));
          newW = this.boxStart.w;
          newH = this.boxStart.h;
        } else if (type === 'se') {
          let R = Math.max(L0 + minSize, Math.min(canvasW, R0 + deltaX));
          let B = Math.max(T0 + minSize, Math.min(canvasH, B0 + deltaY));
          if (pixelRatio) {
            const wCand = R - L0;
            const hCand = wCand / pixelRatio;
            if (T0 + hCand <= canvasH) {
              B = T0 + hCand;
            } else {
              B = canvasH;
              R = Math.min(canvasW, L0 + (B - T0) * pixelRatio);
            }
          }
          newX = L0;
          newY = T0;
          newW = R - L0;
          newH = B - T0;
        } else if (type === 'nw') {
          let L = Math.min(R0 - minSize, Math.max(0, L0 + deltaX));
          let T = Math.min(B0 - minSize, Math.max(0, T0 + deltaY));
          if (pixelRatio) {
            const wCand = R0 - L;
            const hCand = wCand / pixelRatio;
            if (B0 - hCand >= 0) {
              T = B0 - hCand;
            } else {
              T = 0;
              L = Math.max(0, R0 - (B0 - T) * pixelRatio);
            }
          }
          newX = L;
          newY = T;
          newW = R0 - L;
          newH = B0 - T;
        } else if (type === 'ne') {
          let R = Math.max(L0 + minSize, Math.min(canvasW, R0 + deltaX));
          let T = Math.min(B0 - minSize, Math.max(0, T0 + deltaY));
          if (pixelRatio) {
            const wCand = R - L0;
            const hCand = wCand / pixelRatio;
            if (B0 - hCand >= 0) {
              T = B0 - hCand;
            } else {
              T = 0;
              R = Math.min(canvasW, L0 + (B0 - T) * pixelRatio);
            }
          }
          newX = L0;
          newY = T;
          newW = R - L0;
          newH = B0 - T;
        } else if (type === 'sw') {
          let L = Math.min(R0 - minSize, Math.max(0, L0 + deltaX));
          let B = Math.max(T0 + minSize, Math.min(canvasH, B0 + deltaY));
          if (pixelRatio) {
            const wCand = R0 - L;
            const hCand = wCand / pixelRatio;
            if (T0 + hCand <= canvasH) {
              B = T0 + hCand;
            } else {
              B = canvasH;
              L = Math.max(0, R0 - (B - T0) * pixelRatio);
            }
          }
          newX = L;
          newY = T0;
          newW = R0 - L;
          newH = B - T0;
        } else if (type === 'n') {
          let T = Math.min(B0 - minSize, Math.max(0, T0 + deltaY));
          newX = L0;
          newY = T;
          newW = R0 - L0;
          newH = B0 - T;
          if (pixelRatio) {
            newW = Math.min(canvasW, newH * pixelRatio);
            newX = Math.max(0, Math.min(canvasW - newW, L0));
          }
        } else if (type === 's') {
          let B = Math.max(T0 + minSize, Math.min(canvasH, B0 + deltaY));
          newX = L0;
          newY = T0;
          newW = R0 - L0;
          newH = B - T0;
          if (pixelRatio) {
            newW = Math.min(canvasW, newH * pixelRatio);
            newX = Math.max(0, Math.min(canvasW - newW, L0));
          }
        } else if (type === 'w') {
          let L = Math.min(R0 - minSize, Math.max(0, L0 + deltaX));
          newX = L;
          newY = T0;
          newW = R0 - L;
          newH = B0 - T0;
          if (pixelRatio) {
            newH = Math.min(canvasH, newW / pixelRatio);
            newY = Math.max(0, Math.min(canvasH - newH, T0));
          }
        } else if (type === 'e') {
          let R = Math.max(L0 + minSize, Math.min(canvasW, R0 + deltaX));
          newX = L0;
          newY = T0;
          newW = R - L0;
          newH = B0 - T0;
          if (pixelRatio) {
            newH = Math.min(canvasH, newW / pixelRatio);
            newY = Math.max(0, Math.min(canvasH - newH, T0));
          }
        }

        // Clamp inside canvas boundary
        newX = Math.max(0, Math.min(canvasW - newW, newX));
        newY = Math.max(0, Math.min(canvasH - newH, newY));

        this.cropBox = {
          x: Math.max(0, Math.min(1, newX / canvasW)),
          y: Math.max(0, Math.min(1, newY / canvasH)),
          w: Math.max(0.01, Math.min(1, newW / canvasW)),
          h: Math.max(0.01, Math.min(1, newH / canvasH)),
        };

        this.applyBoxPixels(newX, newY, newW, newH);
        this.syncCropBoxToInputs();
      };

      const onPointerMove = (e) => {
        if (!this.isInteracting) return;
        e.preventDefault();
        pendingEvent = { clientX: e.clientX, clientY: e.clientY };
        if (!rafId) rafId = requestAnimationFrame(processMove);
      };

      const onPointerUp = (e) => {
        if (!this.isInteracting) return;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (pendingEvent) {
          processMove();
          pendingEvent = null;
        }

        this.isInteracting = false;
        this.interactionType = null;

        try {
          if (this._activePointerId !== null && this.selectionBox.hasPointerCapture && this.selectionBox.hasPointerCapture(this._activePointerId)) {
            this.selectionBox.releasePointerCapture(this._activePointerId);
          }
        } catch (err) {}
        this._activePointerId = null;

        this.selectionBox.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointermove', onPointerMove);
        this.selectionBox.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);

        this.saveSettings();
      };

      const onPointerDown = (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        const canvasRect = this.baseCanvas.getBoundingClientRect();
        const boxRect = this.selectionBox.getBoundingClientRect();

        this.isInteracting = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this._activePointerId = e.pointerId;

        const parsedX = parseFloat(this.selectionBox.style.left);
        const parsedY = parseFloat(this.selectionBox.style.top);
        const parsedW = parseFloat(this.selectionBox.style.width);
        const parsedH = parseFloat(this.selectionBox.style.height);

        const curX = !isNaN(parsedX) ? parsedX : (boxRect.left - canvasRect.left);
        const curY = !isNaN(parsedY) ? parsedY : (boxRect.top - canvasRect.top);
        const curW = !isNaN(parsedW) && parsedW > 0 ? parsedW : boxRect.width;
        const curH = !isNaN(parsedH) && parsedH > 0 ? parsedH : boxRect.height;

        this.boxStart = { x: curX, y: curY, w: curW, h: curH };

        const handle = e.target.closest('.crop-handle');
        this.interactionType = handle ? handle.dataset.handle : 'drag';

        try {
          if (e.pointerId !== undefined && this.selectionBox.setPointerCapture) {
            this.selectionBox.setPointerCapture(e.pointerId);
          }
        } catch (err) {}

        this.selectionBox.addEventListener('pointermove', onPointerMove, { passive: false });
        window.addEventListener('pointermove', onPointerMove, { passive: false });
        this.selectionBox.addEventListener('pointerup', onPointerUp);
        window.addEventListener('pointerup', onPointerUp);
        window.addEventListener('pointercancel', onPointerUp);
      };

      this.selectionBox.addEventListener('pointerdown', onPointerDown);
    }

    applyBoxPixels(pxX, pxY, pxW, pxH) {
      this.selectionBox.style.left = `${Math.round(pxX)}px`;
      this.selectionBox.style.top = `${Math.round(pxY)}px`;
      this.selectionBox.style.width = `${Math.round(pxW)}px`;
      this.selectionBox.style.height = `${Math.round(pxH)}px`;
    }

    updateSelectionBoxFromNormalized() {
      const canvasRect = this.baseCanvas.getBoundingClientRect();
      const canvasW = canvasRect.width || this.baseCanvas.clientWidth || this.baseCanvas.width;
      const canvasH = canvasRect.height || this.baseCanvas.clientHeight || this.baseCanvas.height;
      if (!canvasW || !canvasH) return;

      const pxX = this.cropBox.x * canvasW;
      const pxY = this.cropBox.y * canvasH;
      const pxW = this.cropBox.w * canvasW;
      const pxH = this.cropBox.h * canvasH;

      this.applyBoxPixels(pxX, pxY, pxW, pxH);
    }

    // =========================================================================
    // MODAL PREVIEW
    // =========================================================================
    openPreviewModal() {
      if (!this.previewModal) return;
      this.previewModal.style.display = 'flex';
      this.setStep(3);
      this.drawModalPreview();
    }

    closePreviewModal() {
      if (!this.previewModal) return;
      this.previewModal.style.display = 'none';
      this.setStep(2);
    }

    drawModalPreview() {
      if (!this.baseCanvas || !this.previewCanvas) return;
      const canvasW = this.baseCanvas.width;
      const canvasH = this.baseCanvas.height;
      if (!canvasW || !canvasH) return;

      const ctx = this.previewCanvas.getContext('2d');
      const srcX = Math.round(this.cropBox.x * canvasW);
      const srcY = Math.round(this.cropBox.y * canvasH);
      const srcW = Math.max(10, Math.round(this.cropBox.w * canvasW));
      const srcH = Math.max(10, Math.round(this.cropBox.h * canvasH));

      this.previewCanvas.width = srcW;
      this.previewCanvas.height = srcH;
      ctx.clearRect(0, 0, srcW, srcH);
      ctx.drawImage(this.baseCanvas, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);

      const outW = (this.cropBox.w * this.pagePdfWidthMm).toFixed(1);
      const outH = (this.cropBox.h * this.pagePdfHeightMm).toFixed(1);
      const inW = (outW / 25.4).toFixed(1);
      const inH = (outH / 25.4).toFixed(1);

      if (this.modalDimensionsTag) {
        this.modalDimensionsTag.textContent = `${Math.round(outW)} × ${Math.round(outH)} mm (${inW}×${inH}") • Quality: ${this.outputQuality.toUpperCase()}`;
      }

      if (this.modalPageIndicator) {
        this.modalPageIndicator.textContent = `Page ${this.currentPage} of ${this.totalPages}`;
      }
      if (this.modalPrevBtn) this.modalPrevBtn.disabled = this.currentPage <= 1;
      if (this.modalNextBtn) this.modalNextBtn.disabled = this.currentPage >= this.totalPages;
      if (this.modalNav) this.modalNav.style.display = this.totalPages > 1 ? 'flex' : 'none';
    }

    setStatus(text, percent = 0) {
      if (this.statusContainer) this.statusContainer.style.display = 'block';
      if (this.statusText) this.statusText.textContent = text;
      if (this.progressBar) this.progressBar.style.width = `${percent}%`;
      window.updateShipCropRing('cropProgressRing', 'cropProgressRingPct', percent);
    }

    hideStatus() {
      if (this.statusContainer) this.statusContainer.style.display = 'none';
      if (this.progressBar) this.progressBar.style.width = '0%';
    }

    saveSettings() {
      try {
        const settings = {
          cropBox: this.cropBox,
          unit: this.activeUnit,
          lockedRatio: this.lockedRatio,
          pageScope: this.pageScope,
          outputFormat: this.outputFormat,
          outputQuality: this.outputQuality,
          activePreset: this.presetDropdown?.value || 'manual',
        };
        localStorage.setItem('shipcrop_crop_settings', JSON.stringify(settings));
      } catch (e) {}
    }

    async restoreSession() {
      try {
        const raw = localStorage.getItem('shipcrop_crop_settings');
        let settings = null;
        if (raw) settings = JSON.parse(raw);

        const savedFiles = await ToolsIDB.loadToolFiles('crop');
        if (savedFiles && savedFiles.length > 0) {
          await this.handleIncomingFiles(savedFiles);
          if (settings) {
            if (settings.unit) this.setUnit(settings.unit);
            if (settings.lockedRatio) this.setRatio(settings.lockedRatio);
            if (settings.cropBox) {
              this.cropBox = settings.cropBox;
              this.updateSelectionBoxFromNormalized();
              this.syncCropBoxToInputs();
            }
            if (settings.pageScope && this.scopeRadios[settings.pageScope]) {
              this.scopeRadios[settings.pageScope].checked = true;
              this.setPageScope(settings.pageScope);
            }
            if (settings.outputFormat) {
              this.outputFormat = settings.outputFormat;
              if (settings.outputFormat === 'separate' && this.outputSeparateRadio) this.outputSeparateRadio.checked = true;
              else if (this.outputMergedRadio) this.outputMergedRadio.checked = true;
            }
            if (settings.outputQuality && this.qualitySelect) {
              this.outputQuality = settings.outputQuality;
              this.qualitySelect.value = settings.outputQuality;
            }
          }
        }
      } catch (e) {
        console.warn('CropTool restoreSession error:', e);
      }
    }

    formatFileSize(bytes) {
      if (!bytes || bytes === 0) return '0 KB';
      const k = 1024;
      const sizes = ['Bytes', 'KB', 'MB', 'GB'];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    }

    // =========================================================================
    // EXECUTE CROP & DOWNLOAD (MERGED SINGLE PDF OR SEPARATE ZIP)
    // =========================================================================
    async executeCrop() {
      if (!this.files || this.files.length === 0) {
        alert('Please upload at least one PDF file to crop.');
        return;
      }

      const originalBtnText = this.downloadBtnText ? this.downloadBtnText.textContent : 'Crop & Download PDF';
      const originalMobileText = this.mobileDownloadBtnText ? this.mobileDownloadBtnText.textContent : 'Crop & Download PDF';
      if (this.downloadBtn) this.downloadBtn.disabled = true;
      if (this.headerActionBtn) this.headerActionBtn.disabled = true;
      if (this.stageActionBtn) this.stageActionBtn.disabled = true;
      if (this.downloadBtnBottom) this.downloadBtnBottom.disabled = true;
      if (this.mobileDownloadBtn) this.mobileDownloadBtn.disabled = true;
      if (this.mobileDownloadBtnText) this.mobileDownloadBtnText.textContent = 'Processing Crop...';
      this.setStatus('Preparing crop job...', 5);
      this.setStep(4);

      try {
        const isSeparate = this.outputFormat === 'separate';
        const isPerFile = (this.outputMode === 'perfile') && !isSeparate;
        const perFileResults = [];
        const zip = isSeparate ? new JSZip() : null;
        const masterMergedDoc = !isSeparate ? await PDFLib.PDFDocument.create() : null;

        let totalTasksCount = 0;
        const fileJobQueue = [];

        for (let fIdx = 0; fIdx < this.files.length; fIdx++) {
          const item = this.files[fIdx];
          let pageIndices = [];
          if (this.pageScope === 'current') {
            pageIndices = [item.currentPage - 1];
          } else if (this.pageScope === 'custom') {
            const pages = this.parseCustomPageRange(this.customRangeInput?.value || '', item.totalPages);
            pageIndices = pages.length > 0 ? pages.map(p => p - 1) : [0];
          } else {
            // 'all'
            pageIndices = Array.from({ length: item.totalPages }, (_, i) => i);
          }
          fileJobQueue.push({ item, pageIndices, fIdx });
          totalTasksCount += pageIndices.length;
        }

        let completedPages = 0;

        for (const job of fileJobQueue) {
          const { item, pageIndices } = job;
          const srcDoc = await PDFLib.PDFDocument.load(item.rawBytes.slice(), { ignoreEncryption: true });
          const baseName = (item.file?.name || 'document').replace(/\.pdf$/i, '');
          let perFileDoc = null;
          if (isPerFile) perFileDoc = await PDFLib.PDFDocument.create();

          for (const pageIdx of pageIndices) {
            completedPages++;
            const pct = Math.round((completedPages / totalTasksCount) * 85);
            this.setStatus(`Cropping ${item.file.name} - Page ${pageIdx + 1} (${pct}%)...`, pct);
            await new Promise(r => setTimeout(r, 0));

            const srcPage = srcDoc.getPage(pageIdx);
            const mediaBox = srcPage.getMediaBox();
            const existingCropBox = srcPage.getCropBox();
            const originX = (existingCropBox && existingCropBox.width ? existingCropBox.x : mediaBox.x) || 0;
            const originY = (existingCropBox && existingCropBox.height ? existingCropBox.y : mediaBox.y) || 0;
            const origWidth = (existingCropBox && existingCropBox.width ? existingCropBox.width : mediaBox.width) || srcPage.getWidth();
            const origHeight = (existingCropBox && existingCropBox.height ? existingCropBox.height : mediaBox.height) || srcPage.getHeight();

            // Total rotation including visual manual rotation
            let baseAngle = 0;
            try { baseAngle = ((srcPage.getRotation()?.angle || 0) % 360 + 360) % 360; } catch (e) { baseAngle = 0; }
            const totalRotation = (baseAngle + (item.rotation || 0)) % 360;

            const normX = this.cropBox.x;
            const normY = this.cropBox.y;
            const normW = this.cropBox.w;
            const normH = this.cropBox.h;

            let pdfX, pdfY, pdfW, pdfH;
            if (totalRotation === 90) {
              pdfX = originX + normY * origWidth;
              pdfW = normH * origWidth;
              pdfY = originY + normX * origHeight;
              pdfH = normW * origHeight;
            } else if (totalRotation === 180) {
              pdfX = originX + (1 - (normX + normW)) * origWidth;
              pdfW = normW * origWidth;
              pdfY = originY + normY * origHeight;
              pdfH = normH * origHeight;
            } else if (totalRotation === 270) {
              pdfX = originX + (1 - (normY + normH)) * origWidth;
              pdfW = normH * origWidth;
              pdfY = originY + (1 - (normX + normW)) * origHeight;
              pdfH = normW * origHeight;
            } else {
              // 0 deg
              pdfX = originX + normX * origWidth;
              pdfW = normW * origWidth;
              pdfY = originY + (1 - (normY + normH)) * origHeight;
              pdfH = normH * origHeight;
            }

            const safeX = Math.max(originX, Math.min(originX + origWidth - 5, pdfX));
            const safeY = Math.max(originY, Math.min(originY + origHeight - 5, pdfY));
            const safeW = Math.max(5, Math.min(originX + origWidth - safeX, pdfW));
            const safeH = Math.max(5, Math.min(originY + origHeight - safeY, pdfH));

            if (isSeparate) {
              // Create standalone 1-page document
              const singleDoc = await PDFLib.PDFDocument.create();
              const [copied] = await singleDoc.copyPages(srcDoc, [pageIdx]);
              copied.setMediaBox(safeX, safeY, safeW, safeH);
              copied.setCropBox(safeX, safeY, safeW, safeH);
              try { copied.setBleedBox(safeX, safeY, safeW, safeH); } catch(e) {}
              try { copied.setTrimBox(safeX, safeY, safeW, safeH); } catch(e) {}
              try { copied.setArtBox(safeX, safeY, safeW, safeH); } catch(e) {}
              if (item.rotation) {
                copied.setRotation(PDFLib.degrees(totalRotation));
              }
              singleDoc.addPage(copied);
              const singleBytes = await singleDoc.save();
              zip.file(`${baseName}_p${pageIdx + 1}_cropped.pdf`, singleBytes);
            } else if (isPerFile) {
              // Har file ki apni cropped PDF — usi file ke saare selected pages ek saath
              const [copied] = await perFileDoc.copyPages(srcDoc, [pageIdx]);
              copied.setMediaBox(safeX, safeY, safeW, safeH);
              copied.setCropBox(safeX, safeY, safeW, safeH);
              try { copied.setBleedBox(safeX, safeY, safeW, safeH); } catch(e) {}
              try { copied.setTrimBox(safeX, safeY, safeW, safeH); } catch(e) {}
              try { copied.setArtBox(safeX, safeY, safeW, safeH); } catch(e) {}
              if (item.rotation) {
                copied.setRotation(PDFLib.degrees(totalRotation));
              }
              perFileDoc.addPage(copied);
            } else {
              // Add to master merged doc
              const [copied] = await masterMergedDoc.copyPages(srcDoc, [pageIdx]);
              copied.setMediaBox(safeX, safeY, safeW, safeH);
              copied.setCropBox(safeX, safeY, safeW, safeH);
              try { copied.setBleedBox(safeX, safeY, safeW, safeH); } catch(e) {}
              try { copied.setTrimBox(safeX, safeY, safeW, safeH); } catch(e) {}
              try { copied.setArtBox(safeX, safeY, safeW, safeH); } catch(e) {}
              if (item.rotation) {
                copied.setRotation(PDFLib.degrees(totalRotation));
              }
              masterMergedDoc.addPage(copied);
            }
          }

          if (isPerFile && perFileDoc) {
            const fileBytes = await perFileDoc.save();
            if (fileBytes && fileBytes.byteLength >= 100) {
              perFileResults.push({ name: `${baseName}_cropped.pdf`, bytes: fileBytes });
            }
          }
        }

        this.setStatus('Finalizing package & download...', 95);
        await new Promise(r => setTimeout(r, 0));

        if (isPerFile) {
          if (perFileResults.length === 0) {
            throw new Error('No cropped files were produced.');
          }
          if (perFileResults.length === 1) {
            triggerDownload(perFileResults[0].bytes, perFileResults[0].name);
          } else if (window.JSZip) {
            const z = new JSZip();
            const seenNames = {};
            perFileResults.forEach(r => {
              let n = r.name;
              if (seenNames[n]) {
                seenNames[n]++;
                n = r.name.replace(/\.pdf$/i, '') + '_' + seenNames[n] + '.pdf';
              } else {
                seenNames[n] = 1;
              }
              z.file(n, r.bytes);
            });
            const zipBytes = await z.generateAsync({ type: 'uint8array' });
            triggerDownload(zipBytes, 'shipcrop_cropped_pdfs.zip');
          } else {
            perFileResults.forEach(r => triggerDownload(r.bytes, r.name));
          }
        } else if (isSeparate) {
          const zipBytes = await zip.generateAsync({ type: 'uint8array' });
          if (!zipBytes || zipBytes.byteLength < 50) {
            throw new Error('ZIP generation produced empty file.');
          }
          const zipName = this.files.length > 1
            ? `shipcrop_cropped_files_${Date.now()}.zip`
            : `${(this.files[0]?.file?.name || 'document').replace(/\.pdf$/i, '')}_cropped_pages.zip`;
          triggerDownload(zipBytes, zipName);
        } else {
          const finalPdfBytes = await masterMergedDoc.save();
          if (!finalPdfBytes || finalPdfBytes.byteLength < 500) {
            throw new Error('Cropped PDF output is corrupt or empty.');
          }
          // Verification
          const verifyDoc = await PDFLib.PDFDocument.load(finalPdfBytes, { ignoreEncryption: true });
          if (verifyDoc.getPageCount() !== totalTasksCount) {
            throw new Error(`Output verification failed: expected ${totalTasksCount} pages, got ${verifyDoc.getPageCount()}`);
          }
          const outName = this.files.length > 1
            ? `shipcrop_merged_cropped_${Date.now()}.pdf`
            : `${(this.files[0]?.file?.name || 'document').replace(/\.pdf$/i, '')}_cropped.pdf`;
          triggerDownload(finalPdfBytes, outName);
        }

        this.setStatus('Download ready!', 100);
        setTimeout(() => this.hideStatus(), 2500);
        this.setStep(2);
      } catch (err) {
        console.error('Crop execution failed:', err);
        alert('Error cropping PDF: ' + err.message);
        this.hideStatus();
        this.setStep(2);
      } finally {
        if (this.downloadBtn) this.downloadBtn.disabled = false;
        if (this.headerActionBtn) this.headerActionBtn.disabled = false;
        if (this.stageActionBtn) this.stageActionBtn.disabled = false;
        if (this.downloadBtnBottom) this.downloadBtnBottom.disabled = false;
        if (this.mobileDownloadBtn) this.mobileDownloadBtn.disabled = false;
        if (this.downloadBtnText) this.downloadBtnText.textContent = originalBtnText;
        if (this.mobileDownloadBtnText) this.mobileDownloadBtnText.textContent = originalMobileText;
      }
    }
  }

  // ============================================================================
  // TOOL 4: REMOVE PDF PAGES ENGINE
  // ============================================================================
  class RemovePagesTool {
    constructor() {
      this.currentBuffer = null;
      this.currentFile = null;
      this.pdfDoc = null;
      this.pdfJsDoc = null;
      this.totalPages = 0;
      this.mode = 'delete'; // 'delete' or 'keep'
      this.selectedIndices = new Set(); // 0-based indices

      this.dropzone = document.getElementById('removeDropzone');
      this.fileInput = document.getElementById('removeFileInput');
      this.workspace = document.getElementById('removeWorkspaceSection');
      this.thumbnailsGrid = document.getElementById('removeThumbnailsGrid');
      this.selectedCountSpan = document.getElementById('removeSelectedCount');
      this.totalCountSpan = document.getElementById('removeTotalCount');
      this.remainCountSpan = document.getElementById('removeRemainCount');
      this.statusHeadline = document.getElementById('removeStatusHeadline');
      this.noticeBanner = document.getElementById('removeNoticeBanner');

      this.btnModeDelete = document.getElementById('removeBtnModeDelete');
      this.btnModeKeep = document.getElementById('removeBtnModeKeep');
      this.selectAllBtn = document.getElementById('removeSelectAllBtn');
      this.clearBtn = document.getElementById('removeClearBtn');
      this.invertBtn = document.getElementById('removeInvertBtn');
      this.rangeInput = document.getElementById('removeRangeInput');
      this.applyRangeBtn = document.getElementById('removeApplyRangeBtn');

      this.downloadBtn = document.getElementById('removeDownloadBtn');
      this.downloadBtnText = document.getElementById('removeDownloadBtnText');
      this.finalDownloadBtn = document.getElementById('removeFinalDownloadBtn');
      this.finalDownloadBtnText = document.getElementById('removeFinalDownloadBtnText');
      this.deletedTotal = 0;
      this.changeFileBtn = document.getElementById('removeChangeFileBtn');
      this.clearSectionBtn = document.getElementById('removeClearSectionBtn');
      this.clearSectionTopBtn = document.getElementById('removeClearSectionTopBtn');

      this.init();
    }

    clearSection() {
      this.workspace.style.display = 'none';
      this.dropzone.style.display = 'block';
      this.fileInput.value = '';
      const step1 = document.getElementById('removeStepPill1');
      const step2 = document.getElementById('removeStepPill2');
      if (step1 && step2) {
        step1.classList.add('active');
        step2.classList.remove('active');
      }
      if (this.rangeInput) this.rangeInput.value = '';
      this.currentFile = null;
      this.currentBuffer = null;
      this.pdfDoc = null;
      this.pdfJsDoc = null;
      this.totalPages = 0;
      this.selectedIndices.clear();
      if (this.thumbnailsGrid) this.thumbnailsGrid.innerHTML = '';
      if (this.noticeBanner) {
        this.noticeBanner.style.display = 'none';
        this.noticeBanner.innerHTML = '';
      }
      if (this.selectedCountSpan) this.selectedCountSpan.textContent = '0';
      if (this.totalCountSpan) this.totalCountSpan.textContent = '0';
      if (this.remainCountSpan) this.remainCountSpan.textContent = '0';
      if (this.statusHeadline) {
        this.statusHeadline.innerHTML = '<span id="removeSelectedCount" style="color: var(--danger);">0</span> of <span id="removeTotalCount">0</span> pages selected for removal (<span id="removeRemainCount">0</span> pages will remain)';
      }
      this.mode = 'delete';
      if (this.btnModeDelete) this.btnModeDelete.className = 'mode-toggle-btn active-danger';
      if (this.btnModeKeep) this.btnModeKeep.className = 'mode-toggle-btn';
      if (this.downloadBtn) {
        this.downloadBtn.disabled = false;
        this.downloadBtn.style.background = 'var(--danger)';
      }
      if (this.downloadBtnText) {
        this.downloadBtnText.textContent = 'Delete Selected Pages';
      }
      this.deletedTotal = 0;
      if (this.finalDownloadBtn) this.finalDownloadBtn.style.display = 'none';
      ToolsIDB.clearToolFiles('remove');
      try { localStorage.removeItem('shipcrop_remove_settings'); } catch(e) {}
    }

    init() {
      if (!this.dropzone) return;

      this.dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        this.dropzone.classList.add('dragover');
      });
      this.dropzone.addEventListener('dragleave', () => this.dropzone.classList.remove('dragover'));
      this.dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        this.dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          this.loadFile(e.dataTransfer.files[0]);
        }
      });

      this.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.loadFile(e.target.files[0]);
        }
      });

      // Mandatory Controls: ADD PDF, REPLACE, CLEAR ALL
      const removeAddBtn = document.getElementById('removeAddMoreBtn');
      const removeAddInput = document.getElementById('removeAddMoreInput');
      const removeReplaceInput = document.getElementById('removeReplaceInput');

      removeAddBtn?.addEventListener('click', () => {
        if (removeAddInput) {
          removeAddInput.value = '';
          removeAddInput.click();
        }
      });

      removeAddInput?.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await this.appendFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });

      this.changeFileBtn?.addEventListener('click', () => {
        if (confirm('Replacing will remove your current selection and load the newly selected file. Continue?')) {
          if (removeReplaceInput) {
            removeReplaceInput.value = '';
            removeReplaceInput.click();
          } else if (this.fileInput) {
            this.fileInput.value = '';
            this.fileInput.click();
          }
        }
      });

      removeReplaceInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.loadFile(e.target.files[0]);
          e.target.value = '';
        }
      });

      const confirmClearRemove = () => {
        if (confirm('Are you sure you want to remove the current file and reset?')) {
          this.clearSection();
        }
      };
      this.clearSectionBtn?.addEventListener('click', confirmClearRemove);
      this.clearSectionTopBtn?.addEventListener('click', confirmClearRemove);

      // Mode toggling
      this.btnModeDelete?.addEventListener('click', () => {
        this.mode = 'delete';
        this.btnModeDelete.className = 'mode-toggle-btn active-danger';
        if (this.btnModeKeep) this.btnModeKeep.className = 'mode-toggle-btn';
        this.updateThumbnailsSelection();
      });

      this.btnModeKeep?.addEventListener('click', () => {
        this.mode = 'keep';
        this.btnModeKeep.className = 'mode-toggle-btn active-success';
        if (this.btnModeDelete) this.btnModeDelete.className = 'mode-toggle-btn';
        this.updateThumbnailsSelection();
      });

      this.selectAllBtn.addEventListener('click', () => {
        for (let i = 0; i < this.totalPages; i++) {
          this.selectedIndices.add(i);
        }
        this.updateThumbnailsSelection();
      });

      this.clearBtn.addEventListener('click', () => {
        this.selectedIndices.clear();
        this.updateThumbnailsSelection();
      });

      this.invertBtn?.addEventListener('click', () => {
        for (let i = 0; i < this.totalPages; i++) {
          if (this.selectedIndices.has(i)) {
            this.selectedIndices.delete(i);
          } else {
            this.selectedIndices.add(i);
          }
        }
        this.updateThumbnailsSelection();
      });

      this.applyRangeBtn?.addEventListener('click', () => {
        const val = this.rangeInput.value.trim();
        if (!val) return;
        try {
          const parts = val.split(',').map((s) => s.trim()).filter(Boolean);
          parts.forEach((part) => {
            if (part.includes('-')) {
              const [s, e] = part.split('-').map((n) => parseInt(n.trim(), 10));
              if (!isNaN(s) && !isNaN(e)) {
                for (let p = Math.max(1, s); p <= Math.min(this.totalPages, e); p++) {
                  this.selectedIndices.add(p - 1);
                }
              }
            } else {
              const p = parseInt(part, 10);
              if (!isNaN(p) && p >= 1 && p <= this.totalPages) {
                this.selectedIndices.add(p - 1);
              }
            }
          });
          this.updateThumbnailsSelection();
        } catch (e) {
          console.error(e);
        }
      });

      this.downloadBtn.addEventListener('click', () => this.executeDelete());
      this.finalDownloadBtn?.addEventListener('click', () => this.downloadCurrent());

      this.restoreSession();
    }

    saveSettings() {
      try {
        const settings = {
          mode: this.mode,
          selectedIndices: Array.from(this.selectedIndices)
        };
        localStorage.setItem('shipcrop_remove_settings', JSON.stringify(settings));
      } catch (e) {}
    }

    async restoreSession() {
      try {
        const raw = localStorage.getItem('shipcrop_remove_settings');
        let savedSettings = null;
        if (raw) {
          savedSettings = JSON.parse(raw);
        }

        const savedFiles = await ToolsIDB.loadToolFiles('remove');
        if (savedFiles && savedFiles[0]) {
          await this.loadFile(savedFiles[0], true);
          if (savedSettings) {
            if (savedSettings.mode) {
              this.mode = savedSettings.mode;
              if (this.mode === 'keep') {
                if (this.btnModeKeep) this.btnModeKeep.className = 'mode-toggle-btn active-success';
                if (this.btnModeDelete) this.btnModeDelete.className = 'mode-toggle-btn';
              } else {
                if (this.btnModeDelete) this.btnModeDelete.className = 'mode-toggle-btn active-danger';
                if (this.btnModeKeep) this.btnModeKeep.className = 'mode-toggle-btn';
              }
            }
            if (savedSettings.selectedIndices && Array.isArray(savedSettings.selectedIndices)) {
              this.selectedIndices = new Set(savedSettings.selectedIndices);
              this.updateThumbnailsSelection();
            }
          }
        }
      } catch (e) {
        console.warn('RemovePagesTool restoreSession error:', e);
      }
    }

    async loadFile(file, isRestoring = false) {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        if (!isRestoring) alert('Please upload a valid PDF document.');
        return;
      }

      this.currentFile = file;
      this.currentBuffer = await file.arrayBuffer();
      this.selectedIndices.clear();

      try {
        this.pdfDoc = await PDFLib.PDFDocument.load(this.currentBuffer);
        this.totalPages = this.pdfDoc.getPageCount();

        if (window.pdfjsLib) {
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(this.currentBuffer) });
          this.pdfJsDoc = await loadingTask.promise;
        }

        this.totalCountSpan.textContent = this.totalPages;
        const nameEl = document.getElementById('removeFilenameDisplay');
        if (nameEl) nameEl.textContent = file.name;
        const sizeEl = document.getElementById('removeFileSizeDisplay');
        if (sizeEl) sizeEl.textContent = formatBytes(file.size);
        const badgeEl = document.getElementById('removePageBadge');
        if (badgeEl) badgeEl.textContent = `${this.totalPages} Pages`;

        const step1 = document.getElementById('removeStepPill1');
        const step2 = document.getElementById('removeStepPill2');
        if (step1 && step2) {
          step1.classList.remove('active');
          step2.classList.add('active');
        }

        this.dropzone.style.display = 'none';
        this.workspace.style.display = 'block';

        await this.renderThumbnails();

        if (!isRestoring) {
          ToolsIDB.saveToolFiles('remove', [file]);
          this.saveSettings();
        }
      } catch (err) {
        console.error('Error loading PDF for page removal:', err);
        if (!isRestoring) alert('Could not open PDF: ' + err.message);
      }
    }

    async renderThumbnails() {
      this.thumbnailsGrid.innerHTML = '';
      if (!this.pdfJsDoc) return;

      for (let i = 0; i < this.totalPages; i++) {
        const pageNum = i + 1;
        const card = document.createElement('div');
        card.className = 'page-thumb-card';
        card.id = `removeCard_${i}`;
        card.innerHTML = `
          <div class="page-delete-badge" id="removeBadge_${i}">✕</div>
          <div class="page-keep-badge" id="keepBadge_${i}">✓</div>
          <div class="page-thumb-canvas-box">
            <canvas id="removeThumbCanvas_${i}"></canvas>
          </div>
          <span class="page-thumb-num">Page ${pageNum}</span>
        `;

        card.addEventListener('click', () => {
          if (this.selectedIndices.has(i)) {
            this.selectedIndices.delete(i);
          } else {
            this.selectedIndices.add(i);
          }
          this.updateThumbnailsSelection();
        });

        this.thumbnailsGrid.appendChild(card);

        try {
          const page = await this.pdfJsDoc.getPage(pageNum);
          const canvas = card.querySelector('canvas');
          const viewport = page.getViewport({ scale: 0.35 });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          await page.render({ canvasContext: ctx, viewport }).promise;
        } catch (e) {
          console.warn('RemovePages thumbnail render notice:', e);
        }

        if (pageNum % 3 === 0) {
          await new Promise(r => setTimeout(r, 0));
        }
      }

      this.updateThumbnailsSelection();
    }

    updateThumbnailsSelection() {
      const count = this.selectedIndices.size;
      const total = this.totalPages;
      const remain = total - count;

      for (let i = 0; i < total; i++) {
        const card = document.getElementById(`removeCard_${i}`);
        const delBadge = document.getElementById(`removeBadge_${i}`);
        const keepBadge = document.getElementById(`keepBadge_${i}`);

        if (card) {
          card.classList.remove('selected-remove', 'selected-keep');
          if (this.selectedIndices.has(i)) {
            card.classList.add(this.mode === 'delete' ? 'selected-remove' : 'selected-keep');
          }
          // Har page par uski haalat saaf dikhe: jo page final PDF se HATEGA us par
          // solid laal ✕, jo RAHEGA us par hara ✓ — badge hamesha visible (Ship, 2026-12-09)
          const willRemove = (this.mode === 'delete') === this.selectedIndices.has(i);
          card.classList.toggle('will-remove', willRemove);
          if (delBadge) delBadge.style.display = willRemove ? 'flex' : 'none';
          if (keepBadge) keepBadge.style.display = willRemove ? 'none' : 'flex';
        }
      }

      if (this.selectedCountSpan) this.selectedCountSpan.textContent = count;
      if (this.totalCountSpan) this.totalCountSpan.textContent = total;
      if (this.remainCountSpan) this.remainCountSpan.textContent = remain;

      if (this.mode === 'delete') {
        this.statusHeadline.innerHTML = `<span id="removeSelectedCount" style="color:var(--danger);">${count}</span> of <span id="removeTotalCount">${total}</span> pages selected for removal (<span id="removeRemainCount" style="color:var(--success); font-weight:800;">${remain}</span> pages will remain)`;
        this.downloadBtn.style.background = 'var(--danger)';

        if (count === 0) {
          this.downloadBtnText.textContent = `Select pages to delete`;
          this.noticeBanner.style.display = 'none';
        } else if (count >= total) {
          this.downloadBtnText.textContent = `⚠️ Cannot delete all pages (Deselect at least 1)`;
          this.noticeBanner.style.display = 'block';
          this.noticeBanner.innerHTML = `⚠️ <strong>All ${total} pages are marked for deletion:</strong> A PDF must have at least 1 page. Please deselect at least one page you want to keep, or switch to <strong>"Keep Marked Pages"</strong> mode.`;
        } else {
          this.downloadBtnText.textContent = `Delete ${count} Page${count > 1 ? 's' : ''}`;
          this.noticeBanner.style.display = 'none';
        }
      } else {
        // Keep mode
        this.statusHeadline.innerHTML = `<span id="removeSelectedCount" style="color:var(--success);">${count}</span> of <span id="removeTotalCount">${total}</span> pages selected to keep (<span id="removeRemainCount">${remain}</span> pages will be removed)`;
        this.downloadBtn.style.background = 'var(--success)';

        if (count === 0) {
          this.downloadBtnText.textContent = `Select pages you want to keep`;
          this.noticeBanner.style.display = 'block';
          this.noticeBanner.innerHTML = `Click on the pages you want to <strong>KEEP</strong> in your final PDF. All unselected pages will be discarded.`;
        } else {
          this.downloadBtnText.textContent = `Delete ${total - count} Unmarked Page${(total - count) > 1 ? 's' : ''}`;
          this.noticeBanner.style.display = 'none';
        }
      }

      this.saveSettings();
    }

    // Do-step flow (Ship, 2026-12-09): pehle Delete — page sach mein PDF se hat-ta hai,
    // phir Download ka option aata hai jo bachi hui PDF deta hai.
    async executeDelete() {
      const count = this.selectedIndices.size;
      const total = this.totalPages;

      if (this.mode === 'delete') {
        if (count === 0) {
          alert('Please click on at least one page thumbnail to select it for deletion.');
          return;
        }
        if (count >= total) {
          const switchMode = confirm('All pages are currently marked for deletion!\n\nDid you mean to KEEP these pages instead? Click OK to switch to "Keep Marked Pages".');
          if (switchMode) {
            this.mode = 'keep';
            this.btnModeKeep.className = 'mode-toggle-btn active-success';
            this.btnModeDelete.className = 'mode-toggle-btn';
            this.updateThumbnailsSelection();
          }
          return;
        }
      } else {
        // Keep mode
        if (count === 0) {
          alert('Please select at least one page you want to keep.');
          return;
        }
        if (count >= total) {
          alert('All pages are marked to keep — there is nothing to delete. Deselect at least one page, or switch to Delete mode.');
          return;
        }
      }

      const originalBtnText = this.downloadBtn.innerHTML;
      this.downloadBtn.disabled = true;
      this.downloadBtn.innerHTML = '⏳ Deleting...';

      try {
        const targetDoc = await PDFLib.PDFDocument.create();
        const pagesToKeep = [];

        for (let i = 0; i < total; i++) {
          if (this.mode === 'delete') {
            if (!this.selectedIndices.has(i)) pagesToKeep.push(i);
          } else {
            if (this.selectedIndices.has(i)) pagesToKeep.push(i);
          }
        }

        const copiedPages = await targetDoc.copyPages(this.pdfDoc, pagesToKeep);
        copiedPages.forEach((p) => targetDoc.addPage(p));

        const resultBytes = await targetDoc.save();

        // Output Verification
        if (!resultBytes || resultBytes.byteLength < 500) {
          throw new Error('Trimmed PDF output is corrupt or empty.');
        }
        const verifyDoc = await PDFLib.PDFDocument.load(resultBytes, { ignoreEncryption: true });
        if (verifyDoc.getPageCount() !== pagesToKeep.length) {
          throw new Error(`Output verification failed: expected ${pagesToKeep.length} pages, got ${verifyDoc.getPageCount()}`);
        }

        const removedCount = total - pagesToKeep.length;

        // Working PDF ko sach mein chhota kar do — bache hue pages hi ab asal file hain
        this.currentBuffer = resultBytes.buffer.slice(resultBytes.byteOffset, resultBytes.byteOffset + resultBytes.byteLength);
        this.pdfDoc = verifyDoc;
        if (window.pdfjsLib) {
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(this.currentBuffer.slice(0)) });
          this.pdfJsDoc = await loadingTask.promise;
        }
        this.totalPages = pagesToKeep.length;
        this.selectedIndices.clear();
        this.deletedTotal += removedCount;

        const badgeEl = document.getElementById('removePageBadge');
        if (badgeEl) badgeEl.textContent = `${this.totalPages} Pages`;
        const sizeEl = document.getElementById('removeFileSizeDisplay');
        if (sizeEl) sizeEl.textContent = formatBytes(resultBytes.byteLength);
        if (this.totalCountSpan) this.totalCountSpan.textContent = this.totalPages;

        // Session mein bhi nayi (chhoti) file hi rahe
        try {
          const f = new File([this.currentBuffer.slice(0)], this.currentFile.name, { type: 'application/pdf' });
          ToolsIDB.saveToolFiles('remove', [f]);
          this.saveSettings();
        } catch (e) {}

        await this.renderThumbnails();

        if (this.finalDownloadBtn) {
          this.finalDownloadBtn.style.display = '';
          if (this.finalDownloadBtnText) {
            this.finalDownloadBtnText.textContent = `Download PDF (${this.totalPages} Page${this.totalPages > 1 ? 's' : ''})`;
          }
        }
        // Banner ka text yahan save karo — finally mein updateThumbnailsSelection
        // use chhupa deta hai, isliye wahan dobara dikhana padega
        this.lastDeleteMsg = `✅ <strong>${removedCount} page${removedCount > 1 ? 's' : ''} deleted.</strong> ${this.totalPages} page${this.totalPages > 1 ? 's' : ''} remain. To delete more, select the pages and press Delete again, or press <strong>Download PDF</strong> below to save your file.`;
      } catch (err) {
        console.error('Page delete error:', err);
        alert('Error deleting pages: ' + err.message);
      } finally {
        this.downloadBtn.disabled = false;
        this.downloadBtn.innerHTML = originalBtnText;
        // innerHTML restore ke baad span naya ban gaya hai — ref dobara lo
        this.downloadBtnText = document.getElementById('removeDownloadBtnText');
        this.updateThumbnailsSelection();
        if (this.lastDeleteMsg && this.noticeBanner) {
          this.noticeBanner.style.display = 'block';
          this.noticeBanner.innerHTML = this.lastDeleteMsg;
        }
      }
    }

    downloadCurrent() {
      if (!this.currentBuffer || !this.currentFile) return;
      const blob = new Blob([this.currentBuffer.slice(0)], { type: 'application/pdf' });
      triggerDownload(blob, `${this.currentFile.name.replace(/\.pdf$/i, '')}_trimmed.pdf`);
    }
  }

  // ============================================================================
  // TOOL 5: PDF TO IMAGE ENGINE
  // ============================================================================
  class PdfToImageTool {
    constructor() {
      this.currentBuffer = null;
      this.currentFile = null;
      this.pdfJsDoc = null;
      this.totalPages = 0;

      this.dropzone = document.getElementById('pdf2ImgDropzone');
      this.fileInput = document.getElementById('pdf2ImgFileInput');
      this.retakeBtn = document.getElementById('pdf2ImgRetakeBtn');
      this.workspace = document.getElementById('pdf2ImgWorkspaceSection');
      this.formatSelect = document.getElementById('pdf2ImgFormat');
      this.scaleSelect = document.getElementById('pdf2ImgScale');
      this.totalPagesSpan = document.getElementById('pdf2ImgTotalPages');
      this.thumbnailsGrid = document.getElementById('pdf2ImgThumbnailsGrid');
      this.downloadZipBtn = document.getElementById('pdf2ImgDownloadZipBtn');
      this.changeFileBtn = document.getElementById('pdf2ImgChangeFileBtn');
      this.clearSectionBtn = document.getElementById('pdf2ImgClearSectionBtn');

      this.isPhoto = false;
      this.photoDataUrl = null;
      this.photoImage = null;

      this.init();
    }

    init() {
      if (!this.dropzone) return;

      this.dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        this.dropzone.classList.add('dragover');
      });
      this.dropzone.addEventListener('dragleave', () => this.dropzone.classList.remove('dragover'));
      this.dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        this.dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          this.loadFile(e.dataTransfer.files[0]);
        }
      });

      this.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.loadFile(e.target.files[0]);
        }
      });

      const clearPdf2Img = () => {
        this.workspace.style.display = 'none';
        this.dropzone.style.display = 'block';
        const step1 = document.getElementById('pdf2ImgStepPill1');
        const step2 = document.getElementById('pdf2ImgStepPill2');
        if (step1 && step2) {
          step1.classList.add('active');
          step2.classList.remove('active');
        }
        this.fileInput.value = '';
        if (this.cameraInput) this.cameraInput.value = '';
        if (this.retakeBtn) this.retakeBtn.style.display = 'none';
        this.currentFile = null;
        this.currentBuffer = null;
        this.pdfJsDoc = null;
        this.isPhoto = false;
        this.photoDataUrl = null;
        this.photoImage = null;
        if (this.downloadZipBtn) {
          this.downloadZipBtn.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
            Download All Images (ZIP)
          `;
        }
        if (this.thumbnailsGrid) this.thumbnailsGrid.innerHTML = '';
        ToolsIDB.clearToolFiles('pdf2img');
        try { localStorage.removeItem('shipcrop_pdf2img_settings'); } catch(e) {}
      };
      // Mandatory Controls: ADD PDF, REPLACE, CLEAR ALL
      const pdf2ImgAddBtn = document.getElementById('pdf2ImgAddMoreBtn');
      const pdf2ImgAddInput = document.getElementById('pdf2ImgAddMoreInput');
      const pdf2ImgReplaceInput = document.getElementById('pdf2ImgReplaceInput');

      pdf2ImgAddBtn?.addEventListener('click', () => {
        if (pdf2ImgAddInput) {
          pdf2ImgAddInput.value = '';
          pdf2ImgAddInput.click();
        }
      });

      pdf2ImgAddInput?.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await this.appendFiles(Array.from(e.target.files));
          e.target.value = '';
        }
      });

      this.changeFileBtn?.addEventListener('click', () => {
        if (confirm('Replacing will remove your current selection and load the newly selected file. Continue?')) {
          if (pdf2ImgReplaceInput) {
            pdf2ImgReplaceInput.value = '';
            pdf2ImgReplaceInput.click();
          } else if (this.fileInput) {
            this.fileInput.value = '';
            this.fileInput.click();
          }
        }
      });

      pdf2ImgReplaceInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.loadFile(e.target.files[0]);
          e.target.value = '';
        }
      });

      this.clearSectionBtn?.addEventListener('click', () => {
        if (confirm('Are you sure you want to remove all loaded pages and reset?')) {
          clearPdf2Img();
        }
      });

      this.formatSelect?.addEventListener('change', () => this.saveSettings());
      this.scaleSelect?.addEventListener('change', () => this.saveSettings());

      this.downloadZipBtn.addEventListener('click', () => this.exportAllAsZip());

      this.restoreSession();
    }

    saveSettings() {
      try {
        const settings = {
          format: this.formatSelect ? this.formatSelect.value : 'png',
          scale: this.scaleSelect ? this.scaleSelect.value : '2'
        };
        localStorage.setItem('shipcrop_pdf2img_settings', JSON.stringify(settings));
      } catch (e) {}
    }

    async restoreSession() {
      try {
        const raw = localStorage.getItem('shipcrop_pdf2img_settings');
        let settings = null;
        if (raw) settings = JSON.parse(raw);

        const savedFiles = await ToolsIDB.loadToolFiles('pdf2img');
        if (savedFiles && savedFiles[0]) {
          await this.loadFile(savedFiles[0], true);
          if (settings) {
            if (settings.format && this.formatSelect) this.formatSelect.value = settings.format;
            if (settings.scale && this.scaleSelect) this.scaleSelect.value = settings.scale;
          }
        }
      } catch (e) {
        console.warn('PdfToImageTool restoreSession error:', e);
      }
    }

    async loadFile(file, isRestoring = false) {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        if (!isRestoring) alert('Please upload a valid PDF document.');
        return;
      }

      this.currentFile = file;
      this.currentBuffer = await file.arrayBuffer();

      try {
        if (window.pdfjsLib) {
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(this.currentBuffer) });
          this.pdfJsDoc = await loadingTask.promise;
          this.totalPages = this.pdfJsDoc.numPages;
        }

        this.totalPagesSpan.textContent = this.totalPages;
        const nameEl = document.getElementById('pdf2ImgFilenameDisplay');
        if (nameEl) nameEl.textContent = file.name;
        const sizeEl = document.getElementById('pdf2ImgFileSizeDisplay');
        if (sizeEl) sizeEl.textContent = formatBytes(file.size);
        const pagesSummary = document.getElementById('pdf2ImgPagesSummaryTag');
        if (pagesSummary) pagesSummary.textContent = `${this.totalPages} Pages`;

        const step1 = document.getElementById('pdf2ImgStepPill1');
        const step2 = document.getElementById('pdf2ImgStepPill2');
        if (step1 && step2) {
          step1.classList.remove('active');
          step2.classList.add('active');
        }

        this.dropzone.style.display = 'none';
        this.workspace.style.display = 'block';

        await this.renderThumbnails();

        if (!isRestoring) {
          ToolsIDB.saveToolFiles('pdf2img', [file]);
          this.saveSettings();
        }
      } catch (err) {
        console.error('Error loading PDF for image conversion:', err);
        if (!isRestoring) alert('Could not open PDF: ' + err.message);
      }
    }

    async renderThumbnails() {
      this.thumbnailsGrid.innerHTML = '';
      if (!this.pdfJsDoc) return;

      for (let i = 1; i <= this.totalPages; i++) {
        const card = document.createElement('div');
        card.className = 'pdf2img-page-card';
        card.innerHTML = `
          <div class="pdf2img-page-header">
            <span class="pdf2img-page-tag">Page ${i}</span>
          </div>
          <div class="pdf2img-page-thumb-wrap">
            <canvas id="pdf2imgCanvas_${i}"></canvas>
          </div>
          <button type="button" class="pdf2img-single-dl-btn" id="btnDownloadSingleImg_${i}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
            Download Page
          </button>
        `;
        this.thumbnailsGrid.appendChild(card);

        try {
          const page = await this.pdfJsDoc.getPage(i);
          const canvas = card.querySelector('canvas');
          const viewport = page.getViewport({ scale: 0.35 });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          await page.render({ canvasContext: ctx, viewport }).promise;
        } catch (e) {
          console.warn('PdfToImage thumbnail render notice:', e);
        }

        if (i % 3 === 0) {
          await new Promise(r => setTimeout(r, 0));
        }

        card.querySelector(`#btnDownloadSingleImg_${i}`).addEventListener('click', (e) => {
          e.stopPropagation();
          this.exportSinglePage(i);
        });
      }
    }

    async renderPageToCanvas(pageNum, scale) {
      const page = await this.pdfJsDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      return canvas;
    }

    async exportSinglePage(pageNum) {
      const format = this.formatSelect.value;
      const scale = parseFloat(this.scaleSelect.value) || 2.0;
      const mime = format === 'png' ? 'image/png' : 'image/jpeg';
      const ext = format === 'png' ? 'png' : 'jpg';

      const canvas = await this.renderPageToCanvas(pageNum, scale);
      canvas.toBlob((blob) => {
        triggerDownload(blob, `${this.currentFile.name.replace(/\.pdf$/i, '')}_page_${pageNum}.${ext}`, mime);
      }, mime, 0.95);
    }

    async loadPhoto(file) {
      if (!file.type.startsWith('image/')) {
        alert('Please capture a valid image photo.');
        return;
      }

      this.isPhoto = true;
      this.currentFile = file;
      this.pdfJsDoc = null;
      this.totalPages = 1;
      if (this.totalPagesSpan) this.totalPagesSpan.textContent = '1';
      if (this.retakeBtn) this.retakeBtn.style.display = 'inline-flex';

      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        this.photoDataUrl = dataUrl;

        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = dataUrl;
        });
        this.photoImage = img;

        this.dropzone.style.display = 'none';
        this.workspace.style.display = 'block';
        if (this.downloadZipBtn) {
          this.downloadZipBtn.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
            Convert & Download Image
          `;
        }

        this.thumbnailsGrid.innerHTML = `
          <div class="page-thumb-card" style="max-width: 320px; margin: 0 auto;">
            <div class="page-thumb-canvas-box" style="padding: 6px; display: flex; align-items: center; justify-content: center; background: #00000008; border-radius: 8px;">
              <img src="${dataUrl}" style="max-width: 100%; max-height: 240px; object-fit: contain; border-radius: 4px;" alt="Captured Photo Preview">
            </div>
            <span class="page-thumb-num">Captured Photo (Ready to Convert)</span>
            <button type="button" class="btn-action-secondary" style="margin-top:6px; padding:4px 8px; font-size:11px;" id="btnDownloadCapturedPhoto">
              Download Image
            </button>
          </div>
        `;

        document.getElementById('btnDownloadCapturedPhoto')?.addEventListener('click', (e) => {
          e.stopPropagation();
          this.exportPhoto();
        });

      } catch (err) {
        console.error('Error loading captured photo:', err);
        alert('Could not preview captured photo: ' + err.message);
      }
    }

    async exportPhoto() {
      if (!this.photoImage) return;

      const format = this.formatSelect ? this.formatSelect.value : 'png';
      const scale = parseFloat(this.scaleSelect ? this.scaleSelect.value : '2.0') || 2.0;
      const mime = format === 'png' ? 'image/png' : 'image/jpeg';
      const ext = format === 'png' ? 'png' : 'jpg';

      const canvas = document.createElement('canvas');
      canvas.width = this.photoImage.naturalWidth;
      canvas.height = this.photoImage.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(this.photoImage, 0, 0);

      canvas.toBlob((blob) => {
        const baseName = (this.currentFile && this.currentFile.name) ? this.currentFile.name.replace(/\.[^/.]+$/, '') : 'photo_converted';
        triggerDownload(blob, `${baseName}.${ext}`, mime);
      }, mime, 0.95);
    }

    async exportAllAsZip() {
      if (this.isPhoto) {
        return this.exportPhoto();
      }
      const format = this.formatSelect.value;
      const scale = parseFloat(this.scaleSelect.value) || 2.0;
      const mime = format === 'png' ? 'image/png' : 'image/jpeg';
      const ext = format === 'png' ? 'png' : 'jpg';

      const originalBtnText = this.downloadZipBtn.innerHTML;
      this.downloadZipBtn.disabled = true;
      this.downloadZipBtn.innerHTML = `⏳ Exporting ${this.totalPages} pages...`;

      try {
        const zip = new JSZip();

        for (let i = 1; i <= this.totalPages; i++) {
          const pct = Math.round((i / this.totalPages) * 100);
          this.downloadZipBtn.innerHTML = `⏳ Converting page ${i} of ${this.totalPages} (${pct}%)...`;
          if (i % 2 === 0) {
            await new Promise(r => setTimeout(r, 0));
          }

          const canvas = await this.renderPageToCanvas(i, scale);
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.95));
          const arrayBuffer = await blob.arrayBuffer();

          // Immediately release canvas bitmap memory to prevent browser tab crash (OOM) on 100+ pages
          canvas.width = 1;
          canvas.height = 1;

          const pagePadded = String(i).padStart(2, '0');
          zip.file(`page_${pagePadded}.${ext}`, arrayBuffer);
        }

        const zipBlob = await zip.generateAsync({ type: 'blob' });
        triggerDownload(zipBlob, `${this.currentFile.name.replace(/\.pdf$/i, '')}_images.zip`, 'application/zip');
      } catch (err) {
        console.error('PDF to Image ZIP error:', err);
        alert('Error converting pages to images: ' + err.message);
      } finally {
        this.downloadZipBtn.disabled = false;
        this.downloadZipBtn.innerHTML = originalBtnText;
      }
    }
  }

  // ============================================================================
  // TOOL 6: IMAGE TO PDF ENGINE
  // ============================================================================
      class ImageToPdfTool {
    constructor() {
      window.img2PdfTool = this;
      // Upload Mode State
      this.images = []; // { file, dataUrl, width, height, type }

      // Upload DOM Elements
      this.dropzone = document.getElementById('img2PdfDropzone');
      this.fileInput = document.getElementById('img2PdfFileInput');
      this.cameraInput = document.getElementById('img2PdfCameraInput');
      this.workspace = document.getElementById('img2PdfWorkspaceSection');
      this.itemsContainer = document.getElementById('img2PdfItemsContainer');
      this.pageFitSelect = document.getElementById('img2PdfPageFit');
      this.totalImagesSpan = document.getElementById('img2PdfTotalImages');
      this.downloadBtn = document.getElementById('img2PdfDownloadBtn');
      this.clearSectionBtn = document.getElementById('img2PdfClearSectionBtn');

      // Mode Switcher Elements
      this.modeSwitcher = document.getElementById('img2PdfModeSwitcher');
      this.btnModeUpload = document.getElementById('btnModeUploadImages');
      this.btnModeScan = document.getElementById('btnModeScanDocs');
      this.uploadView = document.getElementById('img2PdfUploadView');
      this.scanView = document.getElementById('img2PdfScanView');

      // Scanner Viewfinder Elements
      this.scanCameraContainer = document.getElementById('scanCameraContainer');
      this.scanVideo = document.getElementById('scanVideo');
      this.scanDetectionCanvas = document.getElementById('scanDetectionCanvas');
      this.scanStatusBadge = document.getElementById('scanStatusBadge');
      this.scanStatusText = document.getElementById('scanStatusText');
      this.scanAutoCaptureBtn = document.getElementById('scanAutoCaptureBtn');
      this.scanAutoCaptureDot = document.getElementById('scanAutoCaptureDot');
      this.scanAutoCaptureLabel = document.getElementById('scanAutoCaptureLabel');
      this.scanFlipBtn = document.getElementById('scanFlipBtn');
      this.scanTorchBtn = document.getElementById('scanTorchBtn');
      this.scanShutterBtn = document.getElementById('scanShutterBtn');
      this.scanFallbackInput = document.getElementById('scanCameraFallbackInput');
      this.scanDonePagesBtn = document.getElementById('scanDonePagesBtn');
      this.scanCountPill = document.getElementById('scanCountPill');

      // Scanner Crop & Perspective Elements
      this.scanCropContainer = document.getElementById('scanCropContainer');
      this.scanCropCanvas = document.getElementById('scanCropCanvas');
      this.scanFullSectionBtn = document.getElementById('scanFullSectionBtn');
      this.scanAutoDetectBtn = document.getElementById('scanAutoDetectBtn');
      this.scanFullImageBtn = document.getElementById('scanFullImageBtn');
      this.scanCropRetakeBtn = document.getElementById('scanCropRetakeBtn');
      this.scanCropConfirmBtn = document.getElementById('scanCropConfirmBtn');
      this.btnScanModeBw = document.getElementById('btnScanModeBw');
      this.btnScanModeGrayscale = document.getElementById('btnScanModeGrayscale');
      this.btnScanModeEnhanced = document.getElementById('btnScanModeEnhanced');
      this.btnScanModeOriginal = document.getElementById('btnScanModeOriginal');
      this.scanModeDescText = document.getElementById('scanModeDescText');

      // Scanner Multi-Page Manager Elements
      this.scanPagesManager = document.getElementById('scanPagesManager');
      this.scannedPagesCountBadge = document.getElementById('scannedPagesCountBadge');
      this.btnScanAddNewPage = document.getElementById('btnScanAddNewPage');
      this.btnScanAddNewPageBottom = document.getElementById('btnScanAddNewPageBottom');
      this.scannedPagesGrid = document.getElementById('scannedPagesGrid');
      this.scanClearAllPagesBtn = document.getElementById('scanClearAllPagesBtn');
      this.scanDownloadPdfBtn = document.getElementById('scanDownloadPdfBtn');
      this.scanPageSizeSelect = document.getElementById('scanPageSizeSelect');
      this.scanPageSizeHint = document.getElementById('scanPageSizeHint');
      this.scanPermissionDenied = document.getElementById('scanPermissionDenied');
      this.btnScanRetryCamera = document.getElementById('btnScanRetryCamera');
      this.btnScanPermUpload = document.getElementById('btnScanPermUpload');

      // Scanner State
      this.currentMode = 'upload'; // 'upload' | 'scan'
      this.scannedPages = []; // [{ id, blob, dataUrl, width, height, filter, rawImage, rawCorners }]
      this.mediaStream = null;
      this.cameraFacing = 'environment';
      this.torchActive = false;
      this.detectionAnimId = null;
      this.capturedImage = null; // HTMLImageElement
      this.cropCorners = []; // [{x, y}, {x, y}, {x, y}, {x, y}] (TL, TR, BR, BL)
      this.draggedCornerIndex = -1;
      this.activeFilter = 'bw'; // 'bw' | 'grayscale' | 'enhanced' | 'original'
      this.retakeIndex = -1; // -1 for new page, >= 0 when retaking or recropping a specific page
      this.lastDetectTime = 0;
      this.autoCaptureEnabled = true;
      this.stableCornerCount = 0;
      this.lastDetectedCorners = null;
      this.isAutoCapturing = false;

      window.imageToPdfTool = this;

      this.init();
    }

    init() {
      if (!this.dropzone) return;

      // 1. Device check: Camera scanning available across all devices (mobile, tablet, laptop & desktop webcam)
      this.checkClientDevice();
      window.addEventListener('resize', () => this.checkClientDevice());

      // 2. Mode Switcher Listeners
      this.btnModeUpload?.addEventListener('click', () => this.switchMode('upload'));
      this.btnModeScan?.addEventListener('click', () => this.switchMode('scan'));

      // 3. Upload Images Listeners (Preserve existing functionality)
      this.dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        this.dropzone.classList.add('dragover');
      });
      this.dropzone.addEventListener('dragleave', () => this.dropzone.classList.remove('dragover'));
      this.dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        this.dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          this.handleFiles(Array.from(e.dataTransfer.files));
        }
      });

      this.fileInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleFiles(Array.from(e.target.files));
          this.fileInput.value = '';
        }
      });

      this.cameraInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleFiles(Array.from(e.target.files));
          this.cameraInput.value = '';
        }
      });

      this.pageFitSelect?.addEventListener('change', () => this.saveSettings());
      this.downloadBtn?.addEventListener('click', () => this.executeConvert());

      // Mandatory Controls: ADD PDF / IMAGES, REPLACE, CLEAR ALL
      const img2PdfAddBtn = document.getElementById('img2PdfAddMoreBtn');
      const img2PdfReplaceBtn = document.getElementById('img2PdfReplaceBtn');
      const img2PdfReplaceInput = document.getElementById('img2PdfReplaceInput');

      img2PdfAddBtn?.addEventListener('click', () => {
        if (this.fileInput) {
          this.fileInput.value = '';
          this.fileInput.click();
        }
      });

      img2PdfReplaceBtn?.addEventListener('click', () => {
        if (confirm('Replacing will remove your current selection and load the newly selected image(s). Continue?')) {
          if (img2PdfReplaceInput) {
            img2PdfReplaceInput.value = '';
            img2PdfReplaceInput.click();
          } else if (this.fileInput) {
            this.fileInput.value = '';
            this.fileInput.click();
          }
        }
      });

      img2PdfReplaceInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.images = [];
          this.handleFiles(e.target.files);
          e.target.value = '';
        }
      });

      this.clearSectionBtn?.addEventListener('click', () => {
        if (confirm('Are you sure you want to remove all selected images and reset?')) {
          this.images = [];
          this.renderList();
          ToolsIDB.clearToolFiles('img2pdf');
          try { localStorage.removeItem('shipcrop_img2pdf_settings'); } catch (e) {}
        }
      });

      // 4. Scanner Viewfinder Listeners
      this.scanShutterBtn?.addEventListener('click', () => this.captureDocumentFromStream());
      this.scanFlipBtn?.addEventListener('click', () => this.toggleCameraFlip());
      this.scanTorchBtn?.addEventListener('click', () => this.toggleTorch());
      this.scanAutoCaptureBtn?.addEventListener('click', () => this.toggleAutoCapture());
      this.btnScanRetryCamera?.addEventListener('click', () => {
        if (this.scanPermissionDenied) this.scanPermissionDenied.style.display = 'none';
        this.startCamera();
      });
      this.scanFallbackInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.loadCapturedFile(e.target.files[0]);
          this.scanFallbackInput.value = '';
        }
      });
      this.scanDonePagesBtn?.addEventListener('click', () => {
        this.stopCamera();
        this.showScannerView('manager');
      });

      // 5. Crop Screen Listeners
      this.initCropInteractions();

      const applyFullSection = () => {
        if (this.capturedImage) {
          const w = this.capturedImage.naturalWidth || this.capturedImage.width;
          const h = this.capturedImage.naturalHeight || this.capturedImage.height;
          this.cropCorners = [
            { x: 0, y: 0 },
            { x: w, y: 0 },
            { x: w, y: h },
            { x: 0, y: h }
          ];
          if (this.scanFullSectionBtn) {
            this.scanFullSectionBtn.classList.add('active');
            this.scanFullSectionBtn.style.background = '#2563eb';
            this.scanFullSectionBtn.style.color = '#ffffff';
          }
          if (this.scanAutoDetectBtn) {
            this.scanAutoDetectBtn.classList.remove('active');
            this.scanAutoDetectBtn.style.background = '#f1f5f9';
            this.scanAutoDetectBtn.style.color = '#334155';
          }
          this.drawCropScreen();
        }
      };

      this.scanFullSectionBtn?.addEventListener('click', applyFullSection);
      this.scanFullImageBtn?.addEventListener('click', applyFullSection);

      this.scanAutoDetectBtn?.addEventListener('click', () => {
        if (this.capturedImage) {
          const detected = this.detectDocumentCorners(this.capturedImage);
          if (detected && detected.length === 4) {
            this.cropCorners = detected;
            if (this.scanAutoDetectBtn) {
              this.scanAutoDetectBtn.classList.add('active');
              this.scanAutoDetectBtn.style.background = '#2563eb';
              this.scanAutoDetectBtn.style.color = '#ffffff';
            }
            if (this.scanFullSectionBtn) {
              this.scanFullSectionBtn.classList.remove('active');
              this.scanFullSectionBtn.style.background = '#f1f5f9';
              this.scanFullSectionBtn.style.color = '#334155';
            }
          } else {
            applyFullSection();
          }
          this.drawCropScreen();
        }
      });
      this.scanCropRetakeBtn?.addEventListener('click', () => {
        this.showScannerView('camera');
        this.startCamera();
      });
      this.scanCropConfirmBtn?.addEventListener('click', () => this.confirmCropAndSavePage());

      // Realistic Document Filter Mode buttons (4 Modes)
      this.btnScanModeBw?.addEventListener('click', () => this.setScanFilterMode('bw'));
      this.btnScanModeGrayscale?.addEventListener('click', () => this.setScanFilterMode('grayscale'));
      this.btnScanModeEnhanced?.addEventListener('click', () => this.setScanFilterMode('enhanced'));
      this.btnScanModeOriginal?.addEventListener('click', () => this.setScanFilterMode('original'));

      // 6. Multi-Page Manager Listeners
      this.scanPageSizeSelect?.addEventListener('change', () => this.handlePageSizeChange());
      this.btnScanAddNewPage?.addEventListener('click', () => {
        this.retakeIndex = -1;
        this.showScannerView('camera');
        this.startCamera();
      });
      this.btnScanAddNewPageBottom?.addEventListener('click', () => {
        this.retakeIndex = -1;
        this.showScannerView('camera');
        this.startCamera();
      });
      this.scanClearAllPagesBtn?.addEventListener('click', () => {
        if (this.scannedPages.length === 0) return;
        if (confirm('Clear all scanned pages?')) {
          this.scannedPages = [];
          this.renderScannedPages();
          ToolsIDB.clearToolFiles('img2pdf_scanned');
        }
      });
      this.scanDownloadPdfBtn?.addEventListener('click', () => this.executeScannedPdfDownload());

      // Restore sessions
      this.restoreSession();
      this.restoreScannedPagesSession();
    }

    toggleAutoCapture() {
      this.autoCaptureEnabled = !this.autoCaptureEnabled;
      if (this.scanAutoCaptureLabel) {
        this.scanAutoCaptureLabel.textContent = this.autoCaptureEnabled ? 'Auto: ON' : 'Auto: OFF';
      }
      if (this.scanAutoCaptureDot) {
        this.scanAutoCaptureDot.style.background = this.autoCaptureEnabled ? '#22c55e' : '#94a3b8';
      }
      if (this.scanAutoCaptureBtn) {
        this.scanAutoCaptureBtn.style.opacity = this.autoCaptureEnabled ? '1' : '0.7';
      }
    }

    handlePageSizeChange() {
      const mode = this.scanPageSizeSelect ? this.scanPageSizeSelect.value : 'auto';
      if (this.scanPageSizeHint) {
        if (mode === 'a4') {
          this.scanPageSizeHint.textContent = 'Standard A4 (210 × 297 mm) with exact proportions preserved';
        } else if (mode === 'a5') {
          this.scanPageSizeHint.textContent = 'Standard A5 (148 × 210 mm) compact booklet format';
        } else if (mode === 'letter') {
          this.scanPageSizeHint.textContent = 'Standard US Letter (8.5 × 11 in) with margins preserved';
        } else if (mode === 'legal') {
          this.scanPageSizeHint.textContent = 'Standard US Legal (8.5 × 14 in) elongated document format';
        } else {
          this.scanPageSizeHint.textContent = 'Original detected proportions preserved without stretching';
        }
      }
    }

    setScanFilterMode(mode) {
      this.activeFilter = mode;
      const buttons = [
        { btn: this.btnScanModeBw, mode: 'bw' },
        { btn: this.btnScanModeGrayscale, mode: 'grayscale' },
        { btn: this.btnScanModeEnhanced, mode: 'enhanced' },
        { btn: this.btnScanModeOriginal, mode: 'original' }
      ];
      buttons.forEach(b => {
        if (b.btn) {
          if (b.mode === mode) b.btn.classList.add('active');
          else b.btn.classList.remove('active');
        }
      });

      if (this.scanModeDescText) {
        if (mode === 'bw') {
          this.scanModeDescText.textContent = 'Crisp high-contrast text & barcodes on clean white paper';
        } else if (mode === 'grayscale') {
          this.scanModeDescText.textContent = 'Clean grayscale document without color cast';
        } else if (mode === 'enhanced') {
          this.scanModeDescText.textContent = 'Enhanced colors with shadow reduction & contrast boost';
        } else {
          this.scanModeDescText.textContent = 'Original natural photo colors without alterations';
        }
      }
      this.drawCropScreen();
    }

    // Determine if user is on mobile/tablet or desktop/laptop
    isMobileDevice() {
      const ua = navigator.userAgent || '';
      const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
      const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 1);
      const isNarrow = window.innerWidth <= 1024;
      return isMobileUA || (isTouch && isNarrow);
    }

    checkClientDevice() {
      // Temporarily disabled: Hide Scan Documents camera scanner across all devices
      if (this.modeSwitcher) this.modeSwitcher.style.display = 'none';
      if (this.btnModeScan) this.btnModeScan.style.display = 'none';
      if (this.currentMode === 'scan') {
        this.switchMode('upload');
      }
      if (this.uploadView) this.uploadView.style.display = 'block';
      if (this.scanView) this.scanView.style.display = 'none';
    }

    switchMode(mode) {
      this.currentMode = mode;
      if (mode === 'upload') {
        this.btnModeUpload?.classList.add('active');
        this.btnModeScan?.classList.remove('active');
        if (this.uploadView) this.uploadView.style.display = 'block';
        if (this.scanView) this.scanView.style.display = 'none';
        this.stopCamera();
      } else {
        this.btnModeScan?.classList.add('active');
        this.btnModeUpload?.classList.remove('active');
        if (this.uploadView) this.uploadView.style.display = 'none';
        if (this.scanView) this.scanView.style.display = 'block';
        if (this.scannedPages.length > 0) {
          this.showScannerView('manager');
        } else {
          this.showScannerView('camera');
          this.startCamera();
        }
      }
    }

    showScannerView(view) {
      if (!this.scanCameraContainer || !this.scanCropContainer || !this.scanPagesManager) return;
      this.scanCameraContainer.style.display = view === 'camera' ? 'flex' : 'none';
      this.scanCropContainer.style.display = view === 'crop' ? 'block' : 'none';
      this.scanPagesManager.style.display = view === 'manager' ? 'block' : 'none';

      if (view !== 'camera') {
        this.stopCamera();
      }
    }

    // =========================================================================
    // CAMERA VIEWFINDER & LIVE EDGE DETECTION
    // =========================================================================
    async startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (this.scanStatusText) this.scanStatusText.textContent = 'Camera unavailable, tap Upload';
        if (this.scanPermissionDenied) this.scanPermissionDenied.style.display = 'flex';
        return;
      }

      this.stopCamera();
      if (this.scanPermissionDenied) this.scanPermissionDenied.style.display = 'none';
      if (this.scanStatusText) this.scanStatusText.textContent = 'Starting camera...';

      try {
        let stream;
        try {
          const constraints = {
            video: {
              facingMode: { ideal: this.cameraFacing },
              width: { ideal: 1920 },
              height: { ideal: 1080 }
            },
            audio: false
          };
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (firstErr) {
          // Fallback for laptop webcams or environments without specific facingMode
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        this.mediaStream = stream;
        if (this.scanVideo) {
          this.scanVideo.srcObject = this.mediaStream;
          await this.scanVideo.play();
        }

        const track = this.mediaStream.getVideoTracks()[0];
        const caps = track?.getCapabilities ? track.getCapabilities() : {};
        if (caps.torch && this.scanTorchBtn) {
          this.scanTorchBtn.style.display = 'flex';
        } else if (this.scanTorchBtn) {
          this.scanTorchBtn.style.display = 'none';
        }

        if (this.scanStatusText) this.scanStatusText.textContent = 'Align document in frame';

        if (this.scanDonePagesBtn && this.scanCountPill) {
          if (this.scannedPages.length > 0) {
            this.scanCountPill.textContent = this.scannedPages.length;
            this.scanDonePagesBtn.style.display = 'inline-flex';
          } else {
            this.scanDonePagesBtn.style.display = 'none';
          }
        }

        this.startLiveDetectionLoop();
      } catch (err) {
        console.warn('getUserMedia error or denied:', err);
        if (this.scanPermissionDenied) this.scanPermissionDenied.style.display = 'flex';
        if (this.scanStatusText) this.scanStatusText.textContent = 'Camera access needed';
      }
    }

    stopCamera() {
      if (this.detectionAnimId) {
        cancelAnimationFrame(this.detectionAnimId);
        this.detectionAnimId = null;
      }
      if (this.mediaStream) {
        this.mediaStream.getTracks().forEach(t => t.stop());
        this.mediaStream = null;
      }
      if (this.scanVideo) {
        this.scanVideo.srcObject = null;
      }
    }

    async toggleCameraFlip() {
      this.cameraFacing = this.cameraFacing === 'environment' ? 'user' : 'environment';
      await this.startCamera();
    }

    async toggleTorch() {
      if (!this.mediaStream) return;
      const track = this.mediaStream.getVideoTracks()[0];
      if (!track) return;
      try {
        this.torchActive = !this.torchActive;
        await track.applyConstraints({ advanced: [{ torch: this.torchActive }] });
        if (this.scanTorchBtn) {
          this.scanTorchBtn.style.background = this.torchActive ? '#2563eb' : 'rgba(15, 23, 42, 0.7)';
        }
      } catch (e) {
        console.warn('Torch toggle failed:', e);
      }
    }

    startLiveDetectionLoop() {
      if (!this.scanVideo || !this.scanDetectionCanvas) return;
      const canvas = this.scanDetectionCanvas;
      const ctx = canvas.getContext('2d');

      const loop = (timestamp) => {
        if (!this.mediaStream || this.scanVideo.paused || this.scanVideo.ended) return;

        if (timestamp - this.lastDetectTime > 110 && this.scanVideo.videoWidth > 0) {
          this.lastDetectTime = timestamp;

          canvas.width = this.scanVideo.videoWidth;
          canvas.height = this.scanVideo.videoHeight;
          ctx.clearRect(0, 0, canvas.width, canvas.height);

          const corners = this.detectDocumentCorners(this.scanVideo);
          if (corners && corners.length === 4) {
            ctx.strokeStyle = '#22c55e';
            ctx.lineWidth = 3.5;
            ctx.shadowColor = '#22c55e';
            ctx.shadowBlur = 8;
            ctx.beginPath();
            ctx.moveTo(corners[0].x, corners[0].y);
            ctx.lineTo(corners[1].x, corners[1].y);
            ctx.lineTo(corners[2].x, corners[2].y);
            ctx.lineTo(corners[3].x, corners[3].y);
            ctx.closePath();
            ctx.stroke();

            corners.forEach(pt => {
              ctx.fillStyle = '#ffffff';
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
              ctx.fill();
            });

            // Stability check for auto-capture
            let isStable = false;
            if (this.lastDetectedCorners && this.lastDetectedCorners.length === 4) {
              const maxDist = Math.max(
                Math.hypot(corners[0].x - this.lastDetectedCorners[0].x, corners[0].y - this.lastDetectedCorners[0].y),
                Math.hypot(corners[1].x - this.lastDetectedCorners[1].x, corners[1].y - this.lastDetectedCorners[1].y),
                Math.hypot(corners[2].x - this.lastDetectedCorners[2].x, corners[2].y - this.lastDetectedCorners[2].y),
                Math.hypot(corners[3].x - this.lastDetectedCorners[3].x, corners[3].y - this.lastDetectedCorners[3].y)
              );
              if (maxDist < 12) {
                isStable = true;
              }
            }

            if (isStable) {
              this.stableCornerCount++;
            } else {
              this.stableCornerCount = 0;
            }
            this.lastDetectedCorners = corners;

            if (this.autoCaptureEnabled) {
              if (this.stableCornerCount >= 7 && !this.isAutoCapturing) {
                this.isAutoCapturing = true;
                if (this.scanStatusText) this.scanStatusText.textContent = '📸 Capturing document...';
                setTimeout(() => {
                  this.captureDocumentFromStream();
                  this.isAutoCapturing = false;
                  this.stableCornerCount = 0;
                }, 300);
              } else if (this.stableCornerCount >= 3) {
                if (this.scanStatusText) this.scanStatusText.textContent = 'Hold steady... Auto-scanning';
              } else {
                if (this.scanStatusText) this.scanStatusText.textContent = '📄 Document detected';
              }
            } else {
              if (this.scanStatusText) this.scanStatusText.textContent = '📄 Document detected — tap shutter';
            }
          } else {
            this.stableCornerCount = 0;
            this.lastDetectedCorners = null;
            if (this.scanStatusText) this.scanStatusText.textContent = 'Align document in frame';
          }
        }

        this.detectionAnimId = requestAnimationFrame(loop);
      };

      this.detectionAnimId = requestAnimationFrame(loop);
    }

    async captureDocumentFromStream() {
      if (!this.scanVideo || !this.mediaStream) return;
      const vw = Math.max(300, this.scanVideo.videoWidth || 1920);
      const vh = Math.max(300, this.scanVideo.videoHeight || 1080);

      const snapCanvas = document.createElement('canvas');
      snapCanvas.width = vw;
      snapCanvas.height = vh;
      const ctx = snapCanvas.getContext('2d');
      // Ensure white backdrop before drawing frame
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, vw, vh);
      ctx.drawImage(this.scanVideo, 0, 0, vw, vh);

      const dataUrl = snapCanvas.toDataURL('image/jpeg', 0.95);
      await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          this.capturedImage = img;
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;

          // Auto detect document edges immediately upon capture!
          const detected = this.detectDocumentCorners(img);
          if (detected && detected.length === 4) {
            this.cropCorners = detected;
            if (this.scanAutoDetectBtn) {
              this.scanAutoDetectBtn.classList.add('active');
              this.scanAutoDetectBtn.style.background = '#2563eb';
              this.scanAutoDetectBtn.style.color = '#ffffff';
            }
            if (this.scanFullSectionBtn) {
              this.scanFullSectionBtn.classList.remove('active');
              this.scanFullSectionBtn.style.background = '#f1f5f9';
              this.scanFullSectionBtn.style.color = '#334155';
            }
          } else {
            // Safe fallback to Full Section: 100% full frame, no cutting off
            this.cropCorners = [
              { x: 0, y: 0 },
              { x: w, y: 0 },
              { x: w, y: h },
              { x: 0, y: h }
            ];
            if (this.scanFullSectionBtn) {
              this.scanFullSectionBtn.classList.add('active');
              this.scanFullSectionBtn.style.background = '#2563eb';
              this.scanFullSectionBtn.style.color = '#ffffff';
            }
            if (this.scanAutoDetectBtn) {
              this.scanAutoDetectBtn.classList.remove('active');
              this.scanAutoDetectBtn.style.background = '#f1f5f9';
              this.scanAutoDetectBtn.style.color = '#334155';
            }
          }
          this.stopCamera();
          this.showScannerView('crop');
          this.drawCropScreen();
          resolve();
        };
        img.onerror = reject;
        img.src = dataUrl;
      });
    }

    async loadCapturedFile(file) {
      if (!file || !file.type.startsWith('image/')) {
        alert('Please select an image file.');
        return;
      }

      const dataUrl = await this.readFileAsDataUrl(file);
      await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          this.capturedImage = img;
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;

          // Auto detect document edges immediately upon file selection!
          const detected = this.detectDocumentCorners(img);
          if (detected && detected.length === 4) {
            this.cropCorners = detected;
            if (this.scanAutoDetectBtn) {
              this.scanAutoDetectBtn.classList.add('active');
              this.scanAutoDetectBtn.style.background = '#2563eb';
              this.scanAutoDetectBtn.style.color = '#ffffff';
            }
            if (this.scanFullSectionBtn) {
              this.scanFullSectionBtn.classList.remove('active');
              this.scanFullSectionBtn.style.background = '#f1f5f9';
              this.scanFullSectionBtn.style.color = '#334155';
            }
          } else {
            this.cropCorners = [
              { x: 0, y: 0 },
              { x: w, y: 0 },
              { x: w, y: h },
              { x: 0, y: h }
            ];
            if (this.scanFullSectionBtn) {
              this.scanFullSectionBtn.classList.add('active');
              this.scanFullSectionBtn.style.background = '#2563eb';
              this.scanFullSectionBtn.style.color = '#ffffff';
            }
            if (this.scanAutoDetectBtn) {
              this.scanAutoDetectBtn.classList.remove('active');
              this.scanAutoDetectBtn.style.background = '#f1f5f9';
              this.scanAutoDetectBtn.style.color = '#334155';
            }
          }
          this.stopCamera();
          this.showScannerView('crop');
          this.drawCropScreen();
          resolve();
        };
        img.onerror = reject;
        img.src = dataUrl;
      });
    }

    // =========================================================================
    // AUTOMATIC DOCUMENT DETECTION & PERSPECTIVE WARP
    // =========================================================================
    detectDocumentCorners(sourceElement) {
      const sw = sourceElement.naturalWidth || sourceElement.videoWidth || sourceElement.width || 800;
      const sh = sourceElement.naturalHeight || sourceElement.videoHeight || sourceElement.height || 600;

      const scale = Math.min(320 / sw, 320 / sh, 1);
      const tw = Math.max(100, Math.round(sw * scale));
      const th = Math.max(100, Math.round(sh * scale));

      const off = document.createElement('canvas');
      off.width = tw;
      off.height = th;
      const ctx = off.getContext('2d');
      ctx.drawImage(sourceElement, 0, 0, tw, th);

      let imgData;
      try {
        imgData = ctx.getImageData(0, 0, tw, th);
      } catch (e) {
        return null;
      }
      const data = imgData.data;

      const gray = new Uint8Array(tw * th);
      for (let i = 0; i < data.length; i += 4) {
        gray[i >> 2] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
      }

      // Otsu threshold
      const hist = new Int32Array(256);
      const totalPixels = tw * th;
      for (let i = 0; i < totalPixels; i++) hist[gray[i]]++;
      let sumAll = 0;
      for (let t = 0; t < 256; t++) sumAll += t * hist[t];
      let sumB = 0, wB = 0, wF = 0, varMax = 0, otsuThreshold = 128;
      for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (wB === 0) continue;
        wF = totalPixels - wB;
        if (wF === 0) break;
        sumB += t * hist[t];
        const mB = sumB / wB;
        const mF = (sumAll - sumB) / wF;
        const varBetween = wB * wF * (mB - mF) * (mB - mF);
        if (varBetween > varMax) {
          varMax = varBetween;
          otsuThreshold = t;
        }
      }

      // Find extreme diagonal projections for 4 corners
      let tl = null, tr = null, br = null, bl = null;
      let minSum = Infinity, maxSum = -Infinity, maxDiff = -Infinity, minDiff = Infinity;
      let edgeCount = 0;

      // Safe margin from sensor edge to ignore camera bezel artifacts
      const marginX = Math.round(tw * 0.02);
      const marginY = Math.round(th * 0.02);

      for (let y = marginY; y < th - marginY; y++) {
        const row = y * tw;
        const rowPrev = (y - 1) * tw;
        const rowNext = (y + 1) * tw;
        for (let x = marginX; x < tw - marginX; x++) {
          const idx = row + x;
          const gx = gray[idx + 1] - gray[idx - 1];
          const gy = gray[rowNext + x] - gray[rowPrev + x];
          const g = Math.abs(gx) + Math.abs(gy);

          const val = gray[idx];
          const isEdge = (g > 35);
          const isContour = (val > otsuThreshold && (gray[idx - 1] <= otsuThreshold || gray[idx + 1] <= otsuThreshold || gray[rowPrev + x] <= otsuThreshold || gray[rowNext + x] <= otsuThreshold));

          if (isEdge || isContour) {
            edgeCount++;
            const s = x + y;
            const d = x - y;
            if (s < minSum) { minSum = s; tl = { x, y }; }
            if (s > maxSum) { maxSum = s; br = { x, y }; }
            if (d > maxDiff) { maxDiff = d; tr = { x, y }; }
            if (d < minDiff) { minDiff = d; bl = { x, y }; }
          }
        }
      }

      if (!tl || !tr || !br || !bl || edgeCount < 40) return null;

      // Shoelace area calculation
      const quadArea = 0.5 * Math.abs(
        tl.x * tr.y - tr.x * tl.y +
        tr.x * br.y - br.x * tr.y +
        br.x * bl.y - bl.x * br.y +
        bl.x * tl.y - tl.x * bl.y
      );

      const frameArea = tw * th;
      const areaRatio = quadArea / frameArea;

      // Convexity check via cross products
      const cross = (p1, p2, p3) => (p2.x - p1.x) * (p3.y - p2.y) - (p2.y - p1.y) * (p3.x - p2.x);
      const c0 = cross(tl, tr, br);
      const c1 = cross(tr, br, bl);
      const c2 = cross(br, bl, tl);
      const c3 = cross(bl, tl, tr);
      const isConvex = (c0 > 0 && c1 > 0 && c2 > 0 && c3 > 0) || (c0 < 0 && c1 < 0 && c2 < 0 && c3 < 0);

      // Only accept if convex and covers between 15% and 98% of frame
      if (isConvex && areaRatio >= 0.15 && areaRatio <= 0.98) {
        // Safe 1.5% expansion outward from quad center so edges, signatures, and barcodes are never cut off
        const cx = (tl.x + tr.x + br.x + bl.x) / 4;
        const cy = (tl.y + tr.y + br.y + bl.y) / 4;
        const expandCorner = (pt) => {
          const ex = pt.x + (pt.x - cx) * 0.015;
          const ey = pt.y + (pt.y - cy) * 0.015;
          return {
            x: Math.round(Math.max(0, Math.min(sw, (ex / scale)))),
            y: Math.round(Math.max(0, Math.min(sh, (ey / scale))))
          };
        };

        return [
          expandCorner(tl), // TL
          expandCorner(tr), // TR
          expandCorner(br), // BR
          expandCorner(bl)  // BL
        ];
      }

      return null;
    }

    isFullRect(corners, w, h) {
      if (!corners || corners.length !== 4) return false;
      const tol = Math.max(6, w * 0.015);
      return (
        corners[0].x <= tol && corners[0].y <= tol &&
        Math.abs(corners[1].x - w) <= tol && corners[1].y <= tol &&
        Math.abs(corners[2].x - w) <= tol && Math.abs(corners[2].y - h) <= tol &&
        corners[3].x <= tol && Math.abs(corners[3].y - h) <= tol
      );
    }

    // Warp quadrilateral into a flat rectangular document with perspective correction
    warpPerspective(sourceImg, corners, filterType = 'bw') {
      const sw = sourceImg.naturalWidth || sourceImg.width;
      const sh = sourceImg.naturalHeight || sourceImg.height;

      // If full rectangle, directly copy without triangular mesh artifacts
      if (this.isFullRect(corners, sw, sh)) {
        const outCanvas = document.createElement('canvas');
        outCanvas.width = sw;
        outCanvas.height = sh;
        const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
        outCtx.fillStyle = '#ffffff';
        outCtx.fillRect(0, 0, sw, sh);
        outCtx.drawImage(sourceImg, 0, 0, sw, sh);
        this.applyDocumentFilter(outCanvas, filterType);
        return outCanvas;
      }

      const [tl, tr, br, bl] = corners;

      const widthTop = Math.hypot(tr.x - tl.x, tr.y - tl.y);
      const widthBottom = Math.hypot(br.x - bl.x, br.y - bl.y);
      const dstW = Math.max(200, Math.round(Math.max(widthTop, widthBottom)));

      const heightLeft = Math.hypot(bl.x - tl.x, bl.y - tl.y);
      const heightRight = Math.hypot(br.x - tr.x, br.y - tr.y);
      const dstH = Math.max(200, Math.round(Math.max(heightLeft, heightRight)));

      const outCanvas = document.createElement('canvas');
      outCanvas.width = dstW;
      outCanvas.height = dstH;
      const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });

      outCtx.fillStyle = '#ffffff';
      outCtx.fillRect(0, 0, dstW, dstH);

      // Smooth 20x20 subdivision grid for homography mapping
      const SUB_X = 20;
      const SUB_Y = 20;

      const getQuadPoint = (u, v) => {
        const x = (1 - u) * (1 - v) * tl.x + u * (1 - v) * tr.x + u * v * br.x + (1 - u) * v * bl.x;
        const y = (1 - u) * (1 - v) * tl.y + u * (1 - v) * tr.y + u * v * br.y + (1 - u) * v * bl.y;
        return { x, y };
      };

      const drawMappedTriangle = (ctx, img, sx0, sy0, sx1, sy1, sx2, sy2, dx0, dy0, dx1, dy1, dx2, dy2) => {
        const D = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
        if (Math.abs(D) < 1e-5) return;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(dx0, dy0);
        ctx.lineTo(dx1, dy1);
        ctx.lineTo(dx2, dy2);
        ctx.closePath();
        ctx.clip();

        const a = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / D;
        const c = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / D;
        const e = (dx0 * (sx1 * sy2 - sx2 * sy1) + dx1 * (sx2 * sy0 - sx0 * sy2) + dx2 * (sx0 * sy1 - sx1 * sy0)) / D;

        const b = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / D;
        const d = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / D;
        const f = (dy0 * (sx1 * sy2 - sx2 * sy1) + dy1 * (sx2 * sy0 - sx0 * sy2) + dy2 * (sx0 * sy1 - sx1 * sy0)) / D;

        ctx.transform(a, b, c, d, e, f);
        ctx.drawImage(img, 0, 0);
        ctx.restore();
      };

      for (let gy = 0; gy < SUB_Y; gy++) {
        const v0 = gy / SUB_Y;
        const v1 = (gy + 1) / SUB_Y;
        const dy0 = v0 * dstH;
        const dy1 = v1 * dstH;

        for (let gx = 0; gx < SUB_X; gx++) {
          const u0 = gx / SUB_X;
          const u1 = (gx + 1) / SUB_X;
          const dx0 = u0 * dstW;
          const dx1 = u1 * dstW;

          const p00 = getQuadPoint(u0, v0);
          const p10 = getQuadPoint(u1, v0);
          const p01 = getQuadPoint(u0, v1);
          const p11 = getQuadPoint(u1, v1);

          drawMappedTriangle(outCtx, sourceImg, p00.x, p00.y, p10.x, p10.y, p01.x, p01.y, dx0, dy0, dx1, dy0, dx0, dy1);
          drawMappedTriangle(outCtx, sourceImg, p10.x, p10.y, p11.x, p11.y, p01.x, p01.y, dx1, dy0, dx1, dy1, dx0, dy1);
        }
      }

      this.applyDocumentFilter(outCanvas, filterType);
      return outCanvas;
    }

    // Realistic Document Scanning: 4 Filter Modes
    applyDocumentFilter(canvas, filterType) {
      if (filterType === 'original') {
        // Original Color: untouched natural image
        return;
      }

      const ctx = canvas.getContext('2d');
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imgData.data;
      const width = canvas.width;
      const height = canvas.height;

      if (filterType === 'bw') {
        // High text readability: adaptive local thresholding with integral image
        const gray = new Uint8Array(width * height);
        for (let i = 0; i < data.length; i += 4) {
          gray[i >> 2] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
        }

        const integral = new Float64Array((width + 1) * (height + 1));
        for (let y = 0; y < height; y++) {
          let rowSum = 0;
          const rowIdx = y * width;
          const intRowIdx = (y + 1) * (width + 1);
          const prevIntRowIdx = y * (width + 1);
          for (let x = 0; x < width; x++) {
            rowSum += gray[rowIdx + x];
            integral[intRowIdx + (x + 1)] = integral[prevIntRowIdx + (x + 1)] + rowSum;
          }
        }

        const radius = Math.max(6, Math.round(width / 35));
        const C = 10; // offset threshold

        for (let y = 0; y < height; y++) {
          const y0 = Math.max(0, y - radius);
          const y1 = Math.min(height, y + radius + 1);
          const rowOffset = y * width;
          const topRow = y0 * (width + 1);
          const botRow = y1 * (width + 1);

          for (let x = 0; x < width; x++) {
            const x0 = Math.max(0, x - radius);
            const x1 = Math.min(width, x + radius + 1);
            const count = (x1 - x0) * (y1 - y0);

            const sum = integral[botRow + x1] - integral[topRow + x1] - integral[botRow + x0] + integral[topRow + x0];
            const localMean = sum / count;
            const pixelVal = gray[rowOffset + x];

            const idx = (rowOffset + x) * 4;
            if (pixelVal < localMean - C) {
              // Fine text & barcodes: preserve deep black ink
              const ink = Math.max(0, Math.round(pixelVal * 0.45));
              data[idx] = ink;
              data[idx + 1] = ink;
              data[idx + 2] = ink;
            } else {
              // Paper background: clean white
              data[idx] = 255;
              data[idx + 1] = 255;
              data[idx + 2] = 255;
            }
            data[idx + 3] = 255;
          }
        }
      } else if (filterType === 'grayscale') {
        // Natural professional grayscale: calculate luminance and normalize contrast
        for (let i = 0; i < data.length; i += 4) {
          const luma = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
          // Clean off-white paper while retaining rich black ink
          let val = luma > 195 ? Math.min(255, luma + (255 - luma) * 0.72) : Math.max(0, (luma - 25) * 1.15);
          val = Math.min(255, Math.max(0, Math.round(val)));
          data[i] = val;
          data[i + 1] = val;
          data[i + 2] = val;
          data[i + 3] = 255;
        }
      } else if (filterType === 'enhanced') {
        // Enhanced Color: shadow reduction, auto-white balance, and vibrant logo/stamp retention
        for (let i = 0; i < data.length; i += 4) {
          let r = data[i], g = data[i + 1], b = data[i + 2];
          // Brighten paper shadows and enhance contrast
          r = Math.min(255, Math.max(0, (r - 120) * 1.18 + 128 + 14));
          g = Math.min(255, Math.max(0, (g - 120) * 1.18 + 128 + 14));
          b = Math.min(255, Math.max(0, (b - 120) * 1.18 + 128 + 14));
          data[i] = Math.round(r);
          data[i + 1] = Math.round(g);
          data[i + 2] = Math.round(b);
          data[i + 3] = 255;
        }
      }

      ctx.putImageData(imgData, 0, 0);
    }

    // =========================================================================
    // INTERACTIVE CORNER CROPPING CANVAS
    // =========================================================================
    initCropInteractions() {
      if (!this.scanCropCanvas) return;
      const canvas = this.scanCropCanvas;

      const getPointerPos = (e) => {
        const rect = canvas.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        return {
          x: (clientX - rect.left) * scaleX,
          y: (clientY - rect.top) * scaleY
        };
      };

      const onPointerDown = (e) => {
        if (!this.cropCorners || this.cropCorners.length !== 4) return;
        const pos = getPointerPos(e);
        const rect = canvas.getBoundingClientRect();
        const touchRadius = (44 * (canvas.width / rect.width));

        let closestIdx = -1;
        let closestDist = Infinity;
        this.cropCorners.forEach((c, idx) => {
          const dist = Math.hypot(c.x - pos.x, c.y - pos.y);
          if (dist < touchRadius && dist < closestDist) {
            closestDist = dist;
            closestIdx = idx;
          }
        });

        if (closestIdx >= 0) {
          this.draggedCornerIndex = closestIdx;
          if (e.cancelable) e.preventDefault();
        }
      };

      const onPointerMove = (e) => {
        if (this.draggedCornerIndex < 0 || !this.capturedImage) return;
        const pos = getPointerPos(e);
        const w = this.capturedImage.naturalWidth || this.capturedImage.width;
        const h = this.capturedImage.naturalHeight || this.capturedImage.height;

        this.cropCorners[this.draggedCornerIndex] = {
          x: Math.max(0, Math.min(w, pos.x)),
          y: Math.max(0, Math.min(h, pos.y))
        };
        this.drawCropScreen();
        if (e.cancelable) e.preventDefault();
      };

      const onPointerUp = () => {
        this.draggedCornerIndex = -1;
      };

      canvas.addEventListener('mousedown', onPointerDown);
      window.addEventListener('mousemove', onPointerMove);
      window.addEventListener('mouseup', onPointerUp);

      canvas.addEventListener('touchstart', onPointerDown, { passive: false });
      window.addEventListener('touchmove', onPointerMove, { passive: false });
      window.addEventListener('touchend', onPointerUp);
    }

    drawCropScreen() {
      if (!this.scanCropCanvas || !this.capturedImage || !this.cropCorners || this.cropCorners.length !== 4) return;
      const canvas = this.scanCropCanvas;
      const ctx = canvas.getContext('2d');
      const img = this.capturedImage;

      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      canvas.width = w;
      canvas.height = h;

      // Draw original image
      ctx.drawImage(img, 0, 0, w, h);

      const c = this.cropCorners;

      // Draw dark overlay outside document area
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.moveTo(c[0].x, c[0].y);
      ctx.lineTo(c[3].x, c[3].y);
      ctx.lineTo(c[2].x, c[2].y);
      ctx.lineTo(c[1].x, c[1].y);
      ctx.closePath();
      ctx.fill('evenodd');
      ctx.restore();

      // Draw quadrilateral boundary lines
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = Math.max(3, w / 220);
      ctx.beginPath();
      ctx.moveTo(c[0].x, c[0].y);
      ctx.lineTo(c[1].x, c[1].y);
      ctx.lineTo(c[2].x, c[2].y);
      ctx.lineTo(c[3].x, c[3].y);
      ctx.closePath();
      ctx.stroke();

      // Draw corner handles
      const handleRadius = Math.max(14, w / 45);

      c.forEach((pt, idx) => {
        const isDragging = idx === this.draggedCornerIndex;

        // Outer glow
        ctx.fillStyle = isDragging ? '#3b82f6' : '#ffffff';
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = Math.max(3, w / 300);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, handleRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Inner pin center
        ctx.fillStyle = isDragging ? '#ffffff' : '#2563eb';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, handleRadius * 0.4, 0, Math.PI * 2);
        ctx.fill();
      });

      // Magnifying loupe while dragging
      if (this.draggedCornerIndex >= 0) {
        const activePt = c[this.draggedCornerIndex];
        const loupeSize = Math.max(110, w / 5);
        const loupeRadius = loupeSize / 2;
        const loupeX = loupeRadius + 14;
        const loupeY = loupeRadius + 14;

        ctx.save();
        ctx.beginPath();
        ctx.arc(loupeX, loupeY, loupeRadius, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = '#000000';
        ctx.fill();

        ctx.drawImage(
          img,
          activePt.x - (loupeSize / 4),
          activePt.y - (loupeSize / 4),
          loupeSize / 2,
          loupeSize / 2,
          loupeX - loupeRadius,
          loupeY - loupeRadius,
          loupeSize,
          loupeSize
        );

        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(loupeX - 12, loupeY);
        ctx.lineTo(loupeX + 12, loupeY);
        ctx.moveTo(loupeX, loupeY - 12);
        ctx.lineTo(loupeX, loupeY + 12);
        ctx.stroke();

        ctx.restore();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(loupeX, loupeY, loupeRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Confirm crop, warp perspective, and save into scanned pages list
    async confirmCropAndSavePage() {
      if (!this.capturedImage || !this.cropCorners || this.cropCorners.length !== 4) return;

      const warpedCanvas = this.warpPerspective(this.capturedImage, this.cropCorners, this.activeFilter);
      const dataUrl = warpedCanvas.toDataURL('image/jpeg', 0.94);
      const blob = await new Promise(r => warpedCanvas.toBlob(r, 'image/jpeg', 0.94));

      const pageItem = {
        id: 'scan_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        dataUrl,
        blob,
        width: warpedCanvas.width,
        height: warpedCanvas.height,
        filter: this.activeFilter,
        rawImage: this.capturedImage,
        rawCorners: JSON.parse(JSON.stringify(this.cropCorners))
      };

      if (this.retakeIndex >= 0 && this.retakeIndex < this.scannedPages.length) {
        this.scannedPages[this.retakeIndex] = pageItem;
        this.retakeIndex = -1;
      } else {
        this.scannedPages.push(pageItem);
      }

      this.renderScannedPages();
      this.showScannerView('manager');
      this.saveScannedPagesSession();
    }

    // =========================================================================
    // MULTI-PAGE MANAGER & PREVIEWS
    // =========================================================================
    renderScannedPages() {
      if (!this.scannedPagesGrid) return;
      this.scannedPagesGrid.innerHTML = '';

      const count = this.scannedPages.length;
      if (this.scannedPagesCountBadge) {
        this.scannedPagesCountBadge.textContent = `${count} ${count === 1 ? 'Page' : 'Pages'}`;
      }
      if (this.scanCountPill) {
        this.scanCountPill.textContent = count;
      }

      if (count === 0) {
        this.scannedPagesGrid.innerHTML = `
          <div style="grid-column: 1/-1; text-align: center; padding: 28px 12px; color: #64748b;">
            <p style="font-size: 13.5px; font-weight: 600; margin-bottom: 6px;">No pages scanned yet.</p>
            <p style="font-size: 12px;">Tap <strong>Scan Next Page</strong> to start scanning documents.</p>
          </div>
        `;
        if (this.scanDownloadPdfBtn) this.scanDownloadPdfBtn.disabled = true;
        return;
      }

      if (this.scanDownloadPdfBtn) this.scanDownloadPdfBtn.disabled = false;

      const filterLabels = {
        bw: 'B&W',
        grayscale: 'Grayscale',
        enhanced: 'Enhanced',
        original: 'Original'
      };

      this.scannedPages.forEach((page, index) => {
        const card = document.createElement('div');
        card.className = 'scanned-page-card';
        const modeLabel = filterLabels[page.filter] || 'B&W';
        card.innerHTML = `
          <div class="scanned-page-header-row">
            <span class="scanned-page-badge">Page ${index + 1}</span>
            <span class="scanned-page-mode-tag">${modeLabel}</span>
            <div style="display: flex; gap: 3px; margin-left: auto;">
              <button type="button" class="btn-icon-sm" data-action="up" data-index="${index}" title="Move Earlier" ${index === 0 ? 'disabled style="opacity:0.35;"' : ''} style="width:24px;height:24px;padding:0;">◀</button>
              <button type="button" class="btn-icon-sm" data-action="down" data-index="${index}" title="Move Later" ${index === count - 1 ? 'disabled style="opacity:0.35;"' : ''} style="width:24px;height:24px;padding:0;">▶</button>
            </div>
          </div>
          <div class="scanned-page-thumb-wrapper" data-action="preview" data-index="${index}" title="Tap to preview full size">
            <img src="${page.dataUrl}" alt="Page ${index + 1}">
          </div>
          <div class="scanned-page-actions">
            <button type="button" class="btn-card-action" data-action="retake" data-index="${index}" title="Retake document photo">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
              Retake
            </button>
            <button type="button" class="btn-card-action" data-action="rotate" data-index="${index}" title="Rotate 90° Clockwise">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
              Rotate
            </button>
            <button type="button" class="btn-card-action" data-action="recrop" data-index="${index}" title="Adjust crop & corners">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 2v14a2 2 0 0 0 2 2h14"></path><path d="M18 22V8a2 2 0 0 0-2-2H2"></path></svg>
              Recrop
            </button>
            <button type="button" class="btn-card-action danger" data-action="delete" data-index="${index}" title="Delete page">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
              Delete
            </button>
          </div>
        `;

        card.querySelector('[data-action="preview"]')?.addEventListener('click', () => this.openPreviewModal(index));
        card.querySelector('[data-action="retake"]')?.addEventListener('click', () => this.retakePage(index));
        card.querySelector('[data-action="rotate"]')?.addEventListener('click', () => this.rotatePage(index, 90));
        card.querySelector('[data-action="recrop"]')?.addEventListener('click', () => this.recropPage(index));
        card.querySelector('[data-action="delete"]')?.addEventListener('click', () => this.deletePage(index));
        card.querySelector('[data-action="up"]')?.addEventListener('click', () => this.moveScannedPage(index, -1));
        card.querySelector('[data-action="down"]')?.addEventListener('click', () => this.moveScannedPage(index, 1));

        this.scannedPagesGrid.appendChild(card);
      });
    }

    recropPage(index) {
      const page = this.scannedPages[index];
      if (!page) return;
      this.retakeIndex = index;
      if (page.rawImage) {
        this.capturedImage = page.rawImage;
        this.cropCorners = page.rawCorners ? JSON.parse(JSON.stringify(page.rawCorners)) : [
          { x: 0, y: 0 },
          { x: page.rawImage.naturalWidth || page.rawImage.width, y: 0 },
          { x: page.rawImage.naturalWidth || page.rawImage.width, y: page.rawImage.naturalHeight || page.rawImage.height },
          { x: 0, y: page.rawImage.naturalHeight || page.rawImage.height }
        ];
        this.setScanFilterMode(page.filter || 'bw');
        this.showScannerView('crop');
        this.drawCropScreen();
      } else {
        const img = new Image();
        img.onload = () => {
          this.capturedImage = img;
          this.cropCorners = [
            { x: 0, y: 0 },
            { x: img.width, y: 0 },
            { x: img.width, y: img.height },
            { x: 0, y: img.height }
          ];
          this.setScanFilterMode(page.filter || 'bw');
          this.showScannerView('crop');
          this.drawCropScreen();
        };
        img.src = page.dataUrl;
      }
    }

    async rotatePage(index, angle = 90) {
      const page = this.scannedPages[index];
      if (!page) return;

      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = page.dataUrl;
      });

      const canvas = document.createElement('canvas');
      const isPerpendicular = (angle === 90 || angle === 270);
      canvas.width = isPerpendicular ? img.height : img.width;
      canvas.height = isPerpendicular ? img.width : img.height;

      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((angle * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
      const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.94));

      page.dataUrl = dataUrl;
      page.blob = blob;
      page.width = canvas.width;
      page.height = canvas.height;

      this.renderScannedPages();
      this.saveScannedPagesSession();

      const modalImg = document.querySelector('.scanner-modal-body img');
      if (modalImg) {
        modalImg.src = dataUrl;
      }
    }

    retakePage(index) {
      this.retakeIndex = index;
      this.showScannerView('camera');
      this.startCamera();
    }

    deletePage(index) {
      if (confirm(`Delete Page ${index + 1}?`)) {
        this.scannedPages.splice(index, 1);
        this.renderScannedPages();
        this.saveScannedPagesSession();
      }
    }

    moveScannedPage(index, offset) {
      const target = index + offset;
      if (target < 0 || target >= this.scannedPages.length) return;
      const tmp = this.scannedPages[index];
      this.scannedPages[index] = this.scannedPages[target];
      this.scannedPages[target] = tmp;
      this.renderScannedPages();
      this.saveScannedPagesSession();
    }

    openPreviewModal(index) {
      const page = this.scannedPages[index];
      if (!page) return;

      const modal = document.createElement('div');
      modal.className = 'scanner-modal-backdrop';
      modal.innerHTML = `
        <div class="scanner-modal-content">
          <div class="scanner-modal-header">
            <span style="font-size: 13.5px; font-weight: 700; color: #0f172a;">Page ${index + 1} of ${this.scannedPages.length} Preview</span>
            <div style="display: flex; align-items: center; gap: 8px;">
              <button type="button" class="btn-action-secondary-sm" id="modalRotateBtn" style="padding: 4px 8px; font-size: 11.5px; gap: 4px;">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
                Rotate 90°
              </button>
              <button type="button" class="btn-icon-sm" id="modalCloseBtn" style="font-size: 16px;">✕</button>
            </div>
          </div>
          <div class="scanner-modal-body">
            <img src="${page.dataUrl}" alt="Scanned Document">
          </div>
        </div>
      `;

      modal.querySelector('#modalRotateBtn')?.addEventListener('click', () => {
        this.rotatePage(index, 90);
      });

      modal.addEventListener('click', (e) => {
        if (e.target === modal || e.target.id === 'modalCloseBtn') {
          modal.remove();
        }
      });
      document.body.appendChild(modal);
    }

    // Convert scanned pages to PDF with live progress & verification
    async executeScannedPdfDownload() {
      if (this.scannedPages.length === 0) {
        alert('Please scan at least one page before downloading.');
        return;
      }

      const origText = this.scanDownloadPdfBtn.innerHTML;
      this.scanDownloadPdfBtn.disabled = true;
      this.scanDownloadPdfBtn.innerHTML = '⏳ Generating PDF...';

      try {
        const pdfDoc = await PDFLib.PDFDocument.create();
        const pageSizeMode = this.scanPageSizeSelect ? this.scanPageSizeSelect.value : 'auto';

        for (let idx = 0; idx < this.scannedPages.length; idx++) {
          const page = this.scannedPages[idx];
          const pct = Math.round(((idx + 1) / this.scannedPages.length) * 100);
          this.scanDownloadPdfBtn.innerHTML = `⏳ Saving page ${idx + 1} of ${this.scannedPages.length} (${pct}%)...`;
          if (idx % 2 === 0) {
            await new Promise(r => setTimeout(r, 0));
          }

          const arrayBuffer = await page.blob.arrayBuffer();
          const embeddedImage = await pdfDoc.embedJpg(arrayBuffer);

          let targetW, targetH, drawX, drawY, drawW, drawH;

          if (pageSizeMode === 'a4') {
            // Standard A4: 595.28 x 841.89 points
            const isLandscape = page.width > page.height;
            targetW = isLandscape ? 841.89 : 595.28;
            targetH = isLandscape ? 595.28 : 841.89;

            const margin = 20;
            const availW = targetW - (margin * 2);
            const availH = targetH - (margin * 2);
            const scale = Math.min(availW / page.width, availH / page.height);
            drawW = page.width * scale;
            drawH = page.height * scale;
            drawX = (targetW - drawW) / 2;
            drawY = (targetH - drawH) / 2;
          } else if (pageSizeMode === 'a5') {
            // Standard A5: 419.53 x 595.28 points
            const isLandscape = page.width > page.height;
            targetW = isLandscape ? 595.28 : 419.53;
            targetH = isLandscape ? 419.53 : 595.28;

            const margin = 15;
            const availW = targetW - (margin * 2);
            const availH = targetH - (margin * 2);
            const scale = Math.min(availW / page.width, availH / page.height);
            drawW = page.width * scale;
            drawH = page.height * scale;
            drawX = (targetW - drawW) / 2;
            drawY = (targetH - drawH) / 2;
          } else if (pageSizeMode === 'letter') {
            // US Letter: 612.0 x 792.0 points
            const isLandscape = page.width > page.height;
            targetW = isLandscape ? 792.0 : 612.0;
            targetH = isLandscape ? 612.0 : 792.0;

            const margin = 20;
            const availW = targetW - (margin * 2);
            const availH = targetH - (margin * 2);
            const scale = Math.min(availW / page.width, availH / page.height);
            drawW = page.width * scale;
            drawH = page.height * scale;
            drawX = (targetW - drawW) / 2;
            drawY = (targetH - drawH) / 2;
          } else if (pageSizeMode === 'legal') {
            // US Legal: 612.0 x 1008.0 points
            const isLandscape = page.width > page.height;
            targetW = isLandscape ? 1008.0 : 612.0;
            targetH = isLandscape ? 612.0 : 1008.0;

            const margin = 20;
            const availW = targetW - (margin * 2);
            const availH = targetH - (margin * 2);
            const scale = Math.min(availW / page.width, availH / page.height);
            drawW = page.width * scale;
            drawH = page.height * scale;
            drawX = (targetW - drawW) / 2;
            drawY = (targetH - drawH) / 2;
          } else {
            // Auto (Detected Document Proportions): exact physical proportions, zero distortion
            targetW = page.width * 0.75;
            targetH = page.height * 0.75;
            drawX = 0;
            drawY = 0;
            drawW = targetW;
            drawH = targetH;
          }

          const pdfPage = pdfDoc.addPage([targetW, targetH]);
          pdfPage.drawImage(embeddedImage, {
            x: drawX,
            y: drawY,
            width: drawW,
            height: drawH
          });
        }

        // Add document metadata
        pdfDoc.setTitle('ShipCrop Scanned Document');
        pdfDoc.setProducer('ShipCrop Document Scanner');
        pdfDoc.setCreationDate(new Date());

        this.scanDownloadPdfBtn.innerHTML = '⏳ Verifying PDF output...';
        await new Promise(r => setTimeout(r, 0));

        const pdfBytes = await pdfDoc.save();

        if (!pdfBytes || pdfBytes.byteLength < 500) {
          throw new Error('Generated PDF is corrupt or empty.');
        }
        const verifyDoc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        if (verifyDoc.getPageCount() !== this.scannedPages.length) {
          throw new Error(`Output verification failed: expected ${this.scannedPages.length} pages, got ${verifyDoc.getPageCount()}`);
        }

        triggerDownload(pdfBytes, `ShipCrop_Scanned_Document_${Date.now()}.pdf`);
      } catch (err) {
        console.error('Scan to PDF error:', err);
        alert('Error generating scanned PDF: ' + err.message);
      } finally {
        this.scanDownloadPdfBtn.disabled = false;
        this.scanDownloadPdfBtn.innerHTML = origText;
      }
    }

    saveScannedPagesSession() {
      try {
        if (this.scannedPages.length > 0 && this.scannedPages.length <= 25) {
          ToolsIDB.saveToolFiles('img2pdf_scanned', this.scannedPages.map(p => new File([p.blob], `scan_${p.id}.jpg`, { type: 'image/jpeg' })));
        } else {
          ToolsIDB.clearToolFiles('img2pdf_scanned');
        }
      } catch (e) {}
    }

    async restoreScannedPagesSession() {
      try {
        const files = await ToolsIDB.loadToolFiles('img2pdf_scanned');
        if (files && files.length > 0) {
          for (const f of files) {
            const dataUrl = await this.readFileAsDataUrl(f);
            const dims = await this.getImageDimensions(dataUrl);
            this.scannedPages.push({
              id: 'restored_' + Math.random().toString(36).substr(2, 5),
              blob: f,
              dataUrl,
              width: dims.width,
              height: dims.height,
              filter: 'bw'
            });
          }
          this.renderScannedPages();
        }
      } catch (e) {}
    }


    // =========================================================================
    // UPLOAD IMAGES IMPLEMENTATION (Unchanged & fully preserved)
    // =========================================================================
    saveSettings() {
      try {
        const settings = {
          pageFit: this.pageFitSelect ? this.pageFitSelect.value : 'original'
        };
        localStorage.setItem('shipcrop_img2pdf_settings', JSON.stringify(settings));
      } catch (e) {}
    }

    async restoreSession() {
      try {
        const savedFiles = await ToolsIDB.loadToolFiles('img2pdf');
        if (savedFiles && savedFiles.length > 0) {
          await this.handleFiles(savedFiles, true);
          const raw = localStorage.getItem('shipcrop_img2pdf_settings');
          if (raw) {
            const settings = JSON.parse(raw);
            if (settings.pageFit && this.pageFitSelect) this.pageFitSelect.value = settings.pageFit;
          }
        }
      } catch (e) {
        console.warn('ImageToPdfTool restoreSession error:', e);
      }
    }

    async handleFiles(files, isRestoring = false) {
      const validImages = files.filter((f) => f.type.startsWith('image/'));
      if (validImages.length === 0) {
        if (!isRestoring) alert('Please select valid image files (PNG, JPG, JPEG, WebP).');
        return;
      }

      for (const file of validImages) {
        try {
          const dataUrl = await this.readFileAsDataUrl(file);
          const dims = await this.getImageDimensions(dataUrl);
          this.images.push({
            file,
            dataUrl,
            width: dims.width,
            height: dims.height,
            type: file.type,
          });
        } catch (err) {
          console.error('Failed reading image:', file.name, err);
        }
      }

      this.renderList();
      if (!isRestoring && this.images.length > 0) {
        ToolsIDB.saveToolFiles('img2pdf', this.images.map((img) => img.file));
        this.saveSettings();
      }
    }

    readFileAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }

    getImageDimensions(dataUrl) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.src = dataUrl;
      });
    }

    renderList() {
      const step1 = document.getElementById('img2PdfStepPill1');
      const step2 = document.getElementById('img2PdfStepPill2');

      if (this.images.length === 0) {
        this.workspace.style.display = 'none';
        this.dropzone.style.display = 'block';
        if (step1 && step2) {
          step1.classList.add('active');
          step2.classList.remove('active');
        }
        return;
      }

      this.dropzone.style.display = 'none';
      this.workspace.style.display = 'block';
      this.itemsContainer.innerHTML = '';
      this.totalImagesSpan.textContent = this.images.length;

      if (step1 && step2) {
        step1.classList.remove('active');
        step2.classList.add('active');
      }

      const sizingBadge = document.getElementById('img2PdfSizingBadge');
      if (sizingBadge && this.pageFitSelect) {
        const fitMap = {
          exact: 'Fit Image',
          a4_portrait: 'A4 Portrait',
          a4_landscape: 'A4 Landscape'
        };
        sizingBadge.textContent = fitMap[this.pageFitSelect.value] || 'Standard';
      }

      this.images.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = 'img2pdf-item-card';
        row.innerHTML = `
          <div class="img2pdf-item-left">
            <div class="img2pdf-item-order-badge">${index + 1}</div>
            <img src="${item.dataUrl}" class="img2pdf-item-thumb" alt="${item.file.name}">
            <div class="img2pdf-item-info">
              <div class="img2pdf-item-title" title="${item.file.name}">${item.file.name}</div>
              <div class="img2pdf-item-meta">${item.width} × ${item.height} px &bull; ${formatBytes(item.file.size)}</div>
            </div>
          </div>
          <div class="merge-item-actions">
            <button type="button" class="merge-btn-icon" data-action="up" data-index="${index}" title="Move Up" ${index === 0 ? 'disabled' : ''}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 12 9 6 15"></polyline></svg>
            </button>
            <button type="button" class="merge-btn-icon" data-action="down" data-index="${index}" title="Move Down" ${index === this.images.length - 1 ? 'disabled' : ''}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
            <button type="button" class="merge-btn-icon merge-btn-icon-del" data-action="delete" data-index="${index}" title="Remove image">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
        `;

        row.querySelector('[data-action="up"]')?.addEventListener('click', () => this.moveItem(index, -1));
        row.querySelector('[data-action="down"]')?.addEventListener('click', () => this.moveItem(index, 1));
        row.querySelector('[data-action="delete"]')?.addEventListener('click', () => this.removeItem(index));

        this.itemsContainer.appendChild(row);
      });
    }

    moveItem(index, offset) {
      const targetIndex = index + offset;
      if (targetIndex < 0 || targetIndex >= this.images.length) return;
      const temp = this.images[index];
      this.images[index] = this.images[targetIndex];
      this.images[targetIndex] = temp;
      this.renderList();
      ToolsIDB.saveToolFiles('img2pdf', this.images.map((f) => f.file));
    }

    removeItem(index) {
      this.images.splice(index, 1);
      this.renderList();
      if (this.images.length === 0) {
        ToolsIDB.clearToolFiles('img2pdf');
      } else {
        ToolsIDB.saveToolFiles('img2pdf', this.images.map((f) => f.file));
      }
    }

    async executeConvert() {
      if (this.images.length === 0) {
        alert('Please add at least one image to convert.');
        return;
      }

      const originalBtnText = this.downloadBtn.innerHTML;
      this.downloadBtn.disabled = true;
      this.downloadBtn.innerHTML = '⏳ Converting images to PDF...';

      try {
        const pdfDoc = await PDFLib.PDFDocument.create();
        const pageFit = this.pageFitSelect.value;

        for (let idx = 0; idx < this.images.length; idx++) {
          const item = this.images[idx];
          const pct = Math.round(((idx + 1) / this.images.length) * 100);
          this.downloadBtn.innerHTML = `⏳ Converting image ${idx + 1} of ${this.images.length} (${pct}%)...`;
          if (idx % 2 === 0) {
            await new Promise(r => setTimeout(r, 0));
          }
          let embeddedImage;
          const arrayBuffer = await item.file.arrayBuffer();

          if (item.type === 'image/jpeg' || item.file.name.toLowerCase().endsWith('.jpg') || item.file.name.toLowerCase().endsWith('.jpeg')) {
            embeddedImage = await pdfDoc.embedJpg(arrayBuffer);
          } else if (item.type === 'image/png' || item.file.name.toLowerCase().endsWith('.png')) {
            embeddedImage = await pdfDoc.embedPng(arrayBuffer);
          } else {
            const img = new Image();
            img.src = item.dataUrl;
            await new Promise((r) => (img.onload = r));
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            const pngBlob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
            embeddedImage = await pdfDoc.embedPng(await pngBlob.arrayBuffer());
          }

          if (pageFit === 'exact') {
            const ptW = item.width * 0.75;
            const ptH = item.height * 0.75;
            const page = pdfDoc.addPage([ptW, ptH]);
            page.drawImage(embeddedImage, {
              x: 0,
              y: 0,
              width: ptW,
              height: ptH,
            });
          } else if (pageFit === 'a4_portrait') {
            const page = pdfDoc.addPage([595.28, 841.89]);
            const margin = 20;
            const maxW = 595.28 - 2 * margin;
            const maxH = 841.89 - 2 * margin;
            const scale = Math.min(maxW / item.width, maxH / item.height);
            const drawW = item.width * scale;
            const drawH = item.height * scale;
            const x = (595.28 - drawW) / 2;
            const y = (841.89 - drawH) / 2;
            page.drawImage(embeddedImage, { x, y, width: drawW, height: drawH });
          } else if (pageFit === 'a4_landscape') {
            const page = pdfDoc.addPage([841.89, 595.28]);
            const margin = 20;
            const maxW = 841.89 - 2 * margin;
            const maxH = 595.28 - 2 * margin;
            const scale = Math.min(maxW / item.width, maxH / item.height);
            const drawW = item.width * scale;
            const drawH = item.height * scale;
            const x = (841.89 - drawW) / 2;
            const y = (595.28 - drawH) / 2;
            page.drawImage(embeddedImage, { x, y, width: drawW, height: drawH });
          }
        }

        this.downloadBtn.innerHTML = '⏳ Verifying PDF output...';
        await new Promise(r => setTimeout(r, 0));

        const pdfBytes = await pdfDoc.save();

        if (!pdfBytes || pdfBytes.byteLength < 500) {
          throw new Error('Generated PDF is corrupt or empty.');
        }
        const verifyDoc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        if (verifyDoc.getPageCount() !== this.images.length) {
          throw new Error(`Output verification failed: expected ${this.images.length} pages, got ${verifyDoc.getPageCount()}`);
        }

        triggerDownload(pdfBytes, `ShipCrop_Images_${Date.now()}.pdf`);
      } catch (err) {
        console.error('Image to PDF error:', err);
        alert('Error converting images to PDF: ' + err.message);
      } finally {
        this.downloadBtn.disabled = false;
        this.downloadBtn.innerHTML = originalBtnText;
      }
    }
  }

  // ============================================================================
  // INITIALIZE APP SUITE
  // ============================================================================
  function initToolsAppSuite() {
    if (window.__toolsAppSuiteInitialized) return;
    window.__toolsAppSuiteInitialized = true;

    // Guard mobile navigation to only run if unified mobile-nav.js is not present
    if (!window.__shipCropMobileNavInitialized && !document.querySelector('script[src*="mobile-nav.js"]')) {
    // Mobile navigation toggle
    const navToggle = document.getElementById('btnNavToggle');
    const navContainer = document.getElementById('mainNavContainer');
    if (navToggle && navContainer) {
      const setNavOpen = (open) => {
        const isOpen = open !== undefined ? open : !navContainer.classList.contains('open');
        if (isOpen) {
          navContainer.classList.add('open');
          document.body.classList.add('nav-menu-open');
          document.documentElement.classList.add('nav-menu-open');
          navToggle.setAttribute('aria-expanded', 'true');
        } else {
          navContainer.classList.remove('open');
          document.body.classList.remove('nav-menu-open');
          document.documentElement.classList.remove('nav-menu-open');
          navToggle.setAttribute('aria-expanded', 'false');
        }
      };

      navToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        setNavOpen();
      });
      navContainer.querySelectorAll('a:not(#navToolsDropdown)').forEach(link => {
        link.addEventListener('click', () => setNavOpen(false));
      });
      document.addEventListener('click', (e) => {
        if (!navContainer.contains(e.target) && e.target !== navToggle && !navToggle.contains(e.target)) {
          setNavOpen(false);
        }
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && navContainer.classList.contains('open')) {
          setNavOpen(false);
        }
      });
      window.addEventListener('touchmove', (e) => {
        if (navContainer.classList.contains('open') && !navContainer.contains(e.target)) {
          e.preventDefault();
        }
      }, { passive: false });
    }
  }

    // ============================================================================
    // Initialize Navbar PDF Tools Dropdown Hover & Touch Controller
    if (typeof window.initShipCropNavbarDropdown === 'function') {
      window.initShipCropNavbarDropdown();
    }

    // TOOL: EDIT PDF ENGINE (Visual Text Editor, Whiteout/Delete, Rotate, Reorder)
    // ============================================================================
    class EditTool {
      constructor() {
        this.currentBuffer = null;
        this.currentFile = null;
        this.pdfJsDoc = null;
        this.currentPage = 1;
        this.pages = []; // array of { originalIndex, rotation, deleted }
        
        // Annotations map: originalIndex -> array of annotation items
        // item: { id, type: 'text'|'replace'|'whiteout', x, y, w, h, text, fontSize, color, font }
        this.annotations = {};

        // Active state
        this.activeTool = 'text'; // 'text', 'replace', 'whiteout', 'select'
        this.selectedAnnotationId = null;
        this.isInteracting = false;
        this.dragMode = null; // 'create', 'move'
        this.dragStart = { x: 0, y: 0 };
        this.boxStart = { x: 0, y: 0, w: 0, h: 0 };
        this.draftBox = null;
        this.renderScale = 1.0;

        // DOM Elements
        this.dropzone = document.getElementById('editDropzone');
        this.fileInput = document.getElementById('editFileInput');
        this.workspace = document.getElementById('editWorkspaceSection');
        this.thumbnailsGrid = document.getElementById('editThumbnailsGrid');
        this.pageCountBadge = document.getElementById('editPageCountBadge');

        // Toolbar & Mode buttons
        this.toolButtons = document.querySelectorAll('.btn-tool-mode');
        this.btnClearPageEditsBtn = document.getElementById('btnClearPageEditsBtn');
        this.clearSectionTopBtn = document.getElementById('editClearSectionTopBtn');
        this.clearSectionBtn = document.getElementById('editClearSectionBtn');

        // Properties bar
        this.propText = document.getElementById('editAnnotationText');
        this.propSize = document.getElementById('editAnnotationSize');
        this.propColor = document.getElementById('editAnnotationColor');
        this.propFont = document.getElementById('editAnnotationFont');
        this.btnDeleteAnnotation = document.getElementById('editDeleteAnnotationBtn');
        this.tipText = document.getElementById('editTipText');

        // Navigation
        this.prevPageBtn = document.getElementById('editPrevPageBtn');
        this.nextPageBtn = document.getElementById('editNextPageBtn');
        this.currentPageNumSpan = document.getElementById('editCurrentPageNum');
        this.totalPagesNumSpan = document.getElementById('editTotalPagesNum');

        // Interactive Stage
        this.stageContainer = document.getElementById('editViewerContainer');
        this.canvasWrapper = document.getElementById('editCanvasWrapper');
        this.baseCanvas = document.getElementById('editBaseCanvas');
        this.overlay = document.getElementById('editAnnotationsOverlay');

        // Actions
        this.rotateAllBtn = document.getElementById('editRotateAllBtn');
        this.resetBtn = document.getElementById('editResetBtn');
        this.downloadBtn = document.getElementById('editDownloadBtn');

        this.init();
      }

      init() {
        if (!this.dropzone || !this.fileInput) return;

        // Dropzone listeners
        this.dropzone.addEventListener('dragover', (e) => {
          e.preventDefault();
          this.dropzone.classList.add('dragover');
        });
        this.dropzone.addEventListener('dragleave', () => this.dropzone.classList.remove('dragover'));
        this.dropzone.addEventListener('drop', (e) => {
          e.preventDefault();
          this.dropzone.classList.remove('dragover');
          if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            this.handleFile(e.dataTransfer.files[0]);
          }
        });

        this.fileInput.addEventListener('change', (e) => {
          if (e.target.files && e.target.files[0]) {
            this.handleFile(e.target.files[0]);
          }
        });

        if (this.clearSectionBtn) this.clearSectionBtn.addEventListener('click', () => this.clearSection());
        if (this.clearSectionTopBtn) this.clearSectionTopBtn.addEventListener('click', () => this.clearSection());

        // Tool mode buttons
        if (this.toolButtons) {
          this.toolButtons.forEach((btn) => {
            btn.addEventListener('click', () => {
              this.toolButtons.forEach((b) => b.classList.remove('active'));
              btn.classList.add('active');
              this.activeTool = btn.dataset.mode;
              this.updateToolState();
            });
          });
        }

        // Property change listeners (live sync to selected annotation)
        const updateSelected = () => {
          if (!this.selectedAnnotationId) return;
          const currentOrigIdx = this.pages[this.currentPage - 1]?.originalIndex;
          const anns = this.annotations[currentOrigIdx] || [];
          const target = anns.find((a) => a.id === this.selectedAnnotationId);
          if (target) {
            target.text = this.propText.value || '';
            target.fontSize = parseInt(this.propSize.value, 10) || 14;
            target.color = this.propColor.value || '#000000';
            target.font = this.propFont.value || 'Helvetica';
            this.renderAnnotations();
          }
        };

        if (this.propText) {
          this.propText.addEventListener('input', updateSelected);
        }
        if (this.propSize) {
          this.propSize.addEventListener('change', updateSelected);
        }
        if (this.propColor) {
          this.propColor.addEventListener('change', updateSelected);
        }
        if (this.propFont) {
          this.propFont.addEventListener('change', updateSelected);
        }

        // Delete annotation button
        if (this.btnDeleteAnnotation) {
          this.btnDeleteAnnotation.addEventListener('click', () => {
            this.deleteSelectedAnnotation();
          });
        }

        // Clear page edits button
        if (this.btnClearPageEditsBtn) {
          this.btnClearPageEditsBtn.addEventListener('click', () => {
            const currentOrigIdx = this.pages[this.currentPage - 1]?.originalIndex;
            if (currentOrigIdx !== undefined) {
              this.annotations[currentOrigIdx] = [];
              this.selectedAnnotationId = null;
              this.renderAnnotations();
            }
          });
        }

        // Page navigation buttons
        if (this.prevPageBtn) {
          this.prevPageBtn.addEventListener('click', () => {
            if (this.currentPage > 1) {
              this.currentPage--;
              this.renderActiveStage();
            }
          });
        }
        if (this.nextPageBtn) {
          this.nextPageBtn.addEventListener('click', () => {
            if (this.currentPage < this.pages.length) {
              this.currentPage++;
              this.renderActiveStage();
            }
          });
        }

        // Rotate all & Reset all
        if (this.rotateAllBtn) {
          this.rotateAllBtn.addEventListener('click', () => {
            this.pages.forEach((p) => {
              p.rotation = (p.rotation + 90) % 360;
            });
            this.renderActiveStage();
            this.renderThumbnailsGrid();
          });
        }

        if (this.resetBtn) {
          this.resetBtn.addEventListener('click', () => {
            this.pages.forEach((p) => {
              p.rotation = 0;
              p.deleted = false;
            });
            this.pages.sort((a, b) => a.originalIndex - b.originalIndex);
            this.annotations = {};
            this.currentPage = 1;
            this.selectedAnnotationId = null;
            this.renderActiveStage();
            this.renderThumbnailsGrid();
          });
        }

        // Interactive Stage Overlay Pointer Listeners
        this.initStageInteraction();

        // Download
        if (this.downloadBtn) {
          this.downloadBtn.addEventListener('click', () => this.downloadEditedPdf());
        }

        // Window resize repositioning
        window.addEventListener('resize', () => {
          if (this.workspace && this.workspace.style.display !== 'none' && this.baseCanvas.width > 0) {
            const displayedW = this.baseCanvas.clientWidth || this.baseCanvas.width;
            const displayedH = this.baseCanvas.clientHeight || this.baseCanvas.height;
            this.overlay.style.width = `${displayedW}px`;
            this.overlay.style.height = `${displayedH}px`;
            this.renderAnnotations();
          }
        });
      }

      updateToolState() {
        if (!this.overlay) return;
        this.overlay.className = 'edit-annotations-overlay';
        if (this.activeTool === 'select') {
          this.overlay.classList.add('cursor-default');
        }

        if (this.tipText) {
          switch (this.activeTool) {
            case 'text':
              this.tipText.textContent = 'Click anywhere on the document to add text.';
              break;
            case 'replace':
              this.tipText.textContent = 'Drag a box over text to erase it and type replacement.';
              break;
            case 'whiteout':
              this.tipText.textContent = 'Drag a box over any content to permanently delete/erase it.';
              break;
            case 'select':
              this.tipText.textContent = 'Click an item on the page to drag, edit, or delete it.';
              break;
          }
        }
      }

      clearSection() {
        if (this.workspace) this.workspace.style.display = 'none';
        if (this.dropzone) this.dropzone.style.display = 'block';
        if (this.fileInput) this.fileInput.value = '';
        this.currentBuffer = null;
        this.currentFile = null;
        this.pdfJsDoc = null;
        this.pages = [];
        this.annotations = {};
        this.currentPage = 1;
        this.selectedAnnotationId = null;
        if (this.thumbnailsGrid) this.thumbnailsGrid.innerHTML = '';
        if (this.pageCountBadge) this.pageCountBadge.textContent = '0';
        if (this.overlay) this.overlay.innerHTML = '';
      }

      async handleFile(file) {
        if (!file || (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf')) {
          alert('Please select a valid PDF file.');
          return;
        }
        this.currentFile = file;
        this.currentBuffer = await file.arrayBuffer();

        try {
          const loadingTask = pdfjsLib.getDocument({ data: this.currentBuffer.slice(0) });
          this.pdfJsDoc = await loadingTask.promise;
          const numPages = this.pdfJsDoc.numPages;

          this.pages = [];
          this.annotations = {};
          for (let i = 0; i < numPages; i++) {
            this.pages.push({
              originalIndex: i,
              rotation: 0,
              deleted: false,
            });
            this.annotations[i] = [];
          }

          this.currentPage = 1;
          this.selectedAnnotationId = null;

          if (this.pageCountBadge) this.pageCountBadge.textContent = numPages;
          if (this.totalPagesNumSpan) this.totalPagesNumSpan.textContent = numPages;

          this.dropzone.style.display = 'none';
          this.workspace.style.display = 'block';

          await this.renderActiveStage();
          await this.renderThumbnailsGrid();
        } catch (err) {
          console.error('Failed to load PDF for editing:', err);
          alert('Could not open PDF file: ' + err.message);
        }
      }

      async renderActiveStage() {
        if (!this.pdfJsDoc || this.pages.length === 0) return;

        const pageItem = this.pages[this.currentPage - 1];
        if (!pageItem) return;

        if (this.currentPageNumSpan) this.currentPageNumSpan.textContent = this.currentPage;
        if (this.prevPageBtn) this.prevPageBtn.disabled = this.currentPage === 1;
        if (this.nextPageBtn) this.nextPageBtn.disabled = this.currentPage === this.pages.length;

        // Render page to main canvas
        const page = await this.pdfJsDoc.getPage(pageItem.originalIndex + 1);
        const unscaledViewport = page.getViewport({ scale: 1.0, rotation: pageItem.rotation });

        const containerW = Math.max(300, (this.stageContainer.clientWidth || 750) - 50);
        this.renderScale = Math.max(0.4, Math.min(2.0, containerW / unscaledViewport.width));

        const viewport = page.getViewport({ scale: this.renderScale, rotation: pageItem.rotation });
        this.baseCanvas.width = viewport.width;
        this.baseCanvas.height = viewport.height;

        const renderContext = {
          canvasContext: this.baseCanvas.getContext('2d'),
          viewport: viewport,
        };
        await page.render(renderContext).promise;

        // Overlay must match visible canvas client size
        const displayedW = this.baseCanvas.clientWidth || viewport.width;
        const displayedH = this.baseCanvas.clientHeight || viewport.height;
        this.overlay.style.width = `${displayedW}px`;
        this.overlay.style.height = `${displayedH}px`;

        this.renderAnnotations();
        this.highlightActiveThumbnail();
      }

      renderAnnotations() {
        if (!this.overlay) return;
        this.overlay.innerHTML = '';

        const pageItem = this.pages[this.currentPage - 1];
        if (!pageItem) return;

        const anns = this.annotations[pageItem.originalIndex] || [];
        const overlayW = this.overlay.clientWidth || this.baseCanvas.clientWidth || 400;
        const overlayH = this.overlay.clientHeight || this.baseCanvas.clientHeight || 600;

        anns.forEach((ann) => {
          const el = document.createElement('div');
          el.className = 'edit-annotation-item type-' + ann.type;
          el.dataset.id = ann.id;

          const pxX = ann.x * overlayW;
          const pxY = ann.y * overlayH;
          const pxW = ann.w * overlayW;
          const pxH = ann.h * overlayH;

          el.style.left = `${pxX}px`;
          el.style.top = `${pxY}px`;
          el.style.width = `${Math.max(16, pxW)}px`;
          el.style.height = `${Math.max(16, pxH)}px`;

          if (ann.id === this.selectedAnnotationId) {
            el.classList.add('is-selected');
          }

          const fontScale = overlayW / (this.baseCanvas.width / this.renderScale);
          const scaledFontSize = Math.max(9, ann.fontSize * fontScale * this.renderScale);

          if (ann.type === 'text') {
            el.style.fontSize = `${scaledFontSize}px`;
            el.style.color = ann.color || '#000000';
            el.style.fontFamily = ann.font || 'Helvetica, sans-serif';
            el.textContent = ann.text;
          } else if (ann.type === 'replace') {
            el.style.fontSize = `${scaledFontSize}px`;
            el.style.color = ann.color || '#000000';
            el.style.fontFamily = ann.font || 'Helvetica, sans-serif';
            el.textContent = ann.text;
          } else if (ann.type === 'whiteout') {
            // Whiteout block is clean white
          }

          // Delete button
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'annotation-del-btn';
          delBtn.title = 'Delete this item';
          delBtn.textContent = '×';
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.selectedAnnotationId = ann.id;
            this.deleteSelectedAnnotation();
          });
          el.appendChild(delBtn);

          this.overlay.appendChild(el);
        });

        // Sync property bar if an item is selected
        if (this.selectedAnnotationId) {
          const sel = anns.find((a) => a.id === this.selectedAnnotationId);
          if (sel) {
            if (this.propText) this.propText.value = sel.text || '';
            if (this.propSize) this.propSize.value = String(sel.fontSize || 14);
            if (this.propColor) this.propColor.value = sel.color || '#000000';
            if (this.propFont) this.propFont.value = sel.font || 'Helvetica';
            if (this.btnDeleteAnnotation) this.btnDeleteAnnotation.style.display = 'inline-flex';
          }
        } else {
          if (this.btnDeleteAnnotation) this.btnDeleteAnnotation.style.display = 'none';
        }
      }

      deleteSelectedAnnotation() {
        if (!this.selectedAnnotationId) return;
        const pageItem = this.pages[this.currentPage - 1];
        if (!pageItem) return;

        const anns = this.annotations[pageItem.originalIndex] || [];
        this.annotations[pageItem.originalIndex] = anns.filter((a) => a.id !== this.selectedAnnotationId);
        this.selectedAnnotationId = null;
        this.renderAnnotations();
      }

      initStageInteraction() {
        if (!this.overlay) return;

        const handleStart = (e) => {
          if (e.button && e.button !== 0) return;

          const rect = this.overlay.getBoundingClientRect();
          const clientX = e.clientX ?? e.touches?.[0]?.clientX;
          const clientY = e.clientY ?? e.touches?.[0]?.clientY;
          if (clientX === undefined || clientY === undefined) return;

          const clickX = clientX - rect.left;
          const clickY = clientY - rect.top;

          // Check if clicked directly on an existing annotation
          const targetEl = e.target.closest('.edit-annotation-item');
          if (targetEl) {
            e.preventDefault();
            const annId = targetEl.dataset.id;
            this.selectedAnnotationId = annId;
            this.renderAnnotations();

            // Prepare moving
            this.isInteracting = true;
            this.dragMode = 'move';
            this.dragStart = { x: clientX, y: clientY };

            const currentOrigIdx = this.pages[this.currentPage - 1]?.originalIndex;
            const ann = (this.annotations[currentOrigIdx] || []).find((a) => a.id === annId);
            if (ann) {
              this.boxStart = {
                x: ann.x * rect.width,
                y: ann.y * rect.height,
                w: ann.w * rect.width,
                h: ann.h * rect.height,
              };
            }

            const onMove = (moveEvt) => {
              if (!this.isInteracting || this.dragMode !== 'move') return;
              moveEvt.preventDefault();
              const curX = moveEvt.clientX ?? moveEvt.touches?.[0]?.clientX ?? 0;
              const curY = moveEvt.clientY ?? moveEvt.touches?.[0]?.clientY ?? 0;
              const dx = curX - this.dragStart.x;
              const dy = curY - this.dragStart.y;

              const newX = Math.max(0, Math.min(rect.width - this.boxStart.w, this.boxStart.x + dx));
              const newY = Math.max(0, Math.min(rect.height - this.boxStart.h, this.boxStart.y + dy));

              targetEl.style.left = `${newX}px`;
              targetEl.style.top = `${newY}px`;

              if (ann) {
                ann.x = newX / rect.width;
                ann.y = newY / rect.height;
              }
            };

            const onUp = () => {
              this.isInteracting = false;
              this.dragMode = null;
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
              window.removeEventListener('touchmove', onMove);
              window.removeEventListener('touchend', onUp);
            };

            window.addEventListener('pointermove', onMove, { passive: false });
            window.addEventListener('pointerup', onUp);
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            window.addEventListener('touchmove', onMove, { passive: false });
            window.addEventListener('touchend', onUp);
            return;
          }

          // Clicked empty space on overlay:
          if (this.activeTool === 'text') {
            e.preventDefault();
            const currentOrigIdx = this.pages[this.currentPage - 1]?.originalIndex;
            if (currentOrigIdx === undefined) return;

            const textVal = (this.propText?.value || 'Sample Text').trim() || 'Sample Text';
            const fontSize = parseInt(this.propSize?.value, 10) || 14;
            const color = this.propColor?.value || '#000000';
            const font = this.propFont?.value || 'Helvetica';

            const estWidthPx = Math.max(60, textVal.length * (fontSize * 0.6) + 16);
            const estHeightPx = fontSize * 1.5 + 8;

            const normW = Math.min(0.85, estWidthPx / rect.width);
            const normH = Math.min(0.2, estHeightPx / rect.height);
            const normX = Math.max(0, Math.min(1 - normW, clickX / rect.width));
            const normY = Math.max(0, Math.min(1 - normH, clickY / rect.height));

            const newAnn = {
              id: 'ann_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
              type: 'text',
              x: normX,
              y: normY,
              w: normW,
              h: normH,
              text: textVal,
              fontSize: fontSize,
              color: color,
              font: font,
            };

            if (!this.annotations[currentOrigIdx]) this.annotations[currentOrigIdx] = [];
            this.annotations[currentOrigIdx].push(newAnn);
            this.selectedAnnotationId = newAnn.id;
            this.renderAnnotations();
            if (this.propText) this.propText.focus();
          } else if (this.activeTool === 'whiteout' || this.activeTool === 'replace') {
            e.preventDefault();
            this.isInteracting = true;
            this.dragMode = 'create';
            this.dragStart = { x: clientX, y: clientY };

            // Create draft box
            this.draftBox = document.createElement('div');
            this.draftBox.className = 'edit-annotation-item type-' + this.activeTool;
            this.draftBox.style.left = `${clickX}px`;
            this.draftBox.style.top = `${clickY}px`;
            this.draftBox.style.width = '0px';
            this.draftBox.style.height = '0px';
            this.draftBox.style.pointerEvents = 'none';
            this.overlay.appendChild(this.draftBox);

            const onMove = (moveEvt) => {
              if (!this.isInteracting || this.dragMode !== 'create') return;
              moveEvt.preventDefault();
              const curClientX = moveEvt.clientX ?? moveEvt.touches?.[0]?.clientX ?? 0;
              const curClientY = moveEvt.clientY ?? moveEvt.touches?.[0]?.clientY ?? 0;
              const curX = curClientX - rect.left;
              const curY = curClientY - rect.top;

              const boxLeft = Math.max(0, Math.min(clickX, curX));
              const boxTop = Math.max(0, Math.min(clickY, curY));
              const boxW = Math.min(rect.width - boxLeft, Math.abs(curX - clickX));
              const boxH = Math.min(rect.height - boxTop, Math.abs(curY - clickY));

              this.draftBox.style.left = `${boxLeft}px`;
              this.draftBox.style.top = `${boxTop}px`;
              this.draftBox.style.width = `${boxW}px`;
              this.draftBox.style.height = `${boxH}px`;
            };

            const onUp = (upEvt) => {
              if (!this.isInteracting || this.dragMode !== 'create') return;
              this.isInteracting = false;
              this.dragMode = null;
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
              window.removeEventListener('touchmove', onMove);
              window.removeEventListener('touchend', onUp);

              if (this.draftBox) {
                const boxW = parseFloat(this.draftBox.style.width) || 0;
                const boxH = parseFloat(this.draftBox.style.height) || 0;
                const boxLeft = parseFloat(this.draftBox.style.left) || 0;
                const boxTop = parseFloat(this.draftBox.style.top) || 0;
                this.draftBox.remove();
                this.draftBox = null;

                if (boxW >= 8 && boxH >= 6) {
                  const currentOrigIdx = this.pages[this.currentPage - 1]?.originalIndex;
                  if (currentOrigIdx === undefined) return;

                  const textVal = (this.propText?.value || 'Replacement Text').trim() || 'Replacement Text';
                  const fontSize = parseInt(this.propSize?.value, 10) || 14;
                  const color = this.propColor?.value || '#000000';
                  const font = this.propFont?.value || 'Helvetica';

                  const newAnn = {
                    id: 'ann_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                    type: this.activeTool,
                    x: boxLeft / rect.width,
                    y: boxTop / rect.height,
                    w: boxW / rect.width,
                    h: boxH / rect.height,
                    text: this.activeTool === 'replace' ? textVal : '',
                    fontSize: fontSize,
                    color: color,
                    font: font,
                  };

                  if (!this.annotations[currentOrigIdx]) this.annotations[currentOrigIdx] = [];
                  this.annotations[currentOrigIdx].push(newAnn);
                  this.selectedAnnotationId = newAnn.id;
                  this.renderAnnotations();
                  if (this.activeTool === 'replace' && this.propText) {
                    this.propText.focus();
                  }
                }
              }
            };

            window.addEventListener('pointermove', onMove, { passive: false });
            window.addEventListener('pointerup', onUp);
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            window.addEventListener('touchmove', onMove, { passive: false });
            window.addEventListener('touchend', onUp);
          } else if (this.activeTool === 'select') {
            this.selectedAnnotationId = null;
            this.renderAnnotations();
          }
        };

        this.overlay.addEventListener('pointerdown', handleStart);
        this.overlay.addEventListener('mousedown', handleStart);
        this.overlay.addEventListener('touchstart', handleStart, { passive: false });
      }

      async renderThumbnailsGrid() {
        if (!this.thumbnailsGrid || !this.pdfJsDoc) return;
        this.thumbnailsGrid.innerHTML = '';

        for (let idx = 0; idx < this.pages.length; idx++) {
          const pageItem = this.pages[idx];
          const pageIndex = pageItem.originalIndex;

          const card = document.createElement('div');
          card.className = 'edit-page-card' + (pageItem.deleted ? ' page-deleted' : '');
          if (idx + 1 === this.currentPage) {
            card.classList.add('is-active-page');
          }
          card.dataset.pageIndex = idx;

          const header = document.createElement('div');
          header.className = 'edit-card-header';
          header.innerHTML = `<span>Page ${idx + 1}</span><span class="edit-page-badge">${pageItem.rotation}°</span>`;
          card.appendChild(header);

          const wrap = document.createElement('div');
          wrap.className = 'edit-thumb-canvas-wrap';

          const canvas = document.createElement('canvas');
          wrap.appendChild(canvas);
          card.appendChild(wrap);

          // Click thumbnail card to open that page in editor
          wrap.addEventListener('click', () => {
            this.currentPage = idx + 1;
            this.renderActiveStage();
          });

          // Render thumbnail
          const page = await this.pdfJsDoc.getPage(pageIndex + 1);
          const viewport = page.getViewport({ scale: 0.35, rotation: pageItem.rotation });
          canvas.width = viewport.width;
          canvas.height = viewport.height;

          const renderContext = {
            canvasContext: canvas.getContext('2d'),
            viewport: viewport,
          };
          await page.render(renderContext).promise;

          // Toolbar
          const toolbar = document.createElement('div');
          toolbar.className = 'edit-card-toolbar';

          // Rotate button
          const btnRot = document.createElement('button');
          btnRot.type = 'button';
          btnRot.className = 'btn-thumb-icon';
          btnRot.title = 'Rotate 90° Clockwise';
          btnRot.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg> 90°';
          btnRot.addEventListener('click', (e) => {
            e.stopPropagation();
            pageItem.rotation = (pageItem.rotation + 90) % 360;
            header.querySelector('.edit-page-badge').textContent = `${pageItem.rotation}°`;
            if (this.currentPage === idx + 1) {
              this.renderActiveStage();
            }
            this.renderSingleThumbnailCanvas(canvas, page, pageItem.rotation);
          });
          toolbar.appendChild(btnRot);

          // Move left
          if (idx > 0) {
            const btnMoveLeft = document.createElement('button');
            btnMoveLeft.type = 'button';
            btnMoveLeft.className = 'btn-thumb-icon';
            btnMoveLeft.title = 'Move Left';
            btnMoveLeft.innerHTML = '←';
            btnMoveLeft.addEventListener('click', (e) => {
              e.stopPropagation();
              const temp = this.pages[idx - 1];
              this.pages[idx - 1] = this.pages[idx];
              this.pages[idx] = temp;
              this.currentPage = idx;
              this.renderActiveStage();
              this.renderThumbnailsGrid();
            });
            toolbar.appendChild(btnMoveLeft);
          }

          // Move right
          if (idx < this.pages.length - 1) {
            const btnMoveRight = document.createElement('button');
            btnMoveRight.type = 'button';
            btnMoveRight.className = 'btn-thumb-icon';
            btnMoveRight.title = 'Move Right';
            btnMoveRight.innerHTML = '→';
            btnMoveRight.addEventListener('click', (e) => {
              e.stopPropagation();
              const temp = this.pages[idx + 1];
              this.pages[idx + 1] = this.pages[idx];
              this.pages[idx] = temp;
              this.currentPage = idx + 2;
              this.renderActiveStage();
              this.renderThumbnailsGrid();
            });
            toolbar.appendChild(btnMoveRight);
          }

          // Delete / Restore page
          const btnDel = document.createElement('button');
          btnDel.type = 'button';
          btnDel.className = 'btn-thumb-icon danger';
          btnDel.title = pageItem.deleted ? 'Restore Page' : 'Remove Page';
          btnDel.innerHTML = pageItem.deleted
            ? 'Restore'
            : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
          btnDel.addEventListener('click', (e) => {
            e.stopPropagation();
            pageItem.deleted = !pageItem.deleted;
            card.classList.toggle('page-deleted', pageItem.deleted);
            btnDel.innerHTML = pageItem.deleted
              ? 'Restore'
              : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
          });
          toolbar.appendChild(btnDel);

          card.appendChild(toolbar);
          this.thumbnailsGrid.appendChild(card);

          if ((idx + 1) % 3 === 0) {
            await new Promise(r => setTimeout(r, 0));
          }
        }
      }

      async renderSingleThumbnailCanvas(canvas, page, rotation) {
        const viewport = page.getViewport({ scale: 0.35, rotation: rotation });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      }

      highlightActiveThumbnail() {
        if (!this.thumbnailsGrid) return;
        const cards = this.thumbnailsGrid.querySelectorAll('.edit-page-card');
        cards.forEach((card, idx) => {
          card.classList.toggle('is-active-page', idx + 1 === this.currentPage);
        });
      }

      async downloadEditedPdf() {
        const activePages = this.pages.filter((p) => !p.deleted);
        if (activePages.length === 0) {
          alert('All pages are excluded. Please keep at least one page.');
          return;
        }

        const origText = this.downloadBtn.innerHTML;
        this.downloadBtn.disabled = true;
        this.downloadBtn.innerHTML = '<span>Saving & Downloading PDF...</span>';

        try {
          const srcDoc = await PDFLib.PDFDocument.load(this.currentBuffer);
          const outDoc = await PDFLib.PDFDocument.create();

          // Embed fonts
          const fontHelvetica = await outDoc.embedFont(PDFLib.StandardFonts.Helvetica);
          const fontHelveticaBold = await outDoc.embedFont(PDFLib.StandardFonts.HelveticaBold);
          const fontCourier = await outDoc.embedFont(PDFLib.StandardFonts.Courier);
          const fontTimes = await outDoc.embedFont(PDFLib.StandardFonts.TimesRoman);
          const fontMap = {
            Helvetica: fontHelvetica,
            HelveticaBold: fontHelveticaBold,
            Courier: fontCourier,
            TimesRoman: fontTimes,
          };

          const parseRgb = (hex) => {
            if (!hex || hex === '#000000') return PDFLib.rgb(0, 0, 0);
            if (hex === '#FFFFFF' || hex === '#ffffff') return PDFLib.rgb(1, 1, 1);
            let clean = hex.replace('#', '');
            if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
            const num = parseInt(clean, 16);
            if (isNaN(num)) return PDFLib.rgb(0, 0, 0);
            return PDFLib.rgb(((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255);
          };

          for (const item of activePages) {
            const [copiedPage] = await outDoc.copyPages(srcDoc, [item.originalIndex]);

            // Apply rotation
            if (item.rotation > 0) {
              const currentRotation = copiedPage.getRotation().angle;
              copiedPage.setRotation(PDFLib.degrees((currentRotation + item.rotation) % 360));
            }

            const { width, height } = copiedPage.getSize();
            const anns = this.annotations[item.originalIndex] || [];

            for (const ann of anns) {
              const font = fontMap[ann.font] || fontHelvetica;
              const colorRgb = parseRgb(ann.color);

              if (ann.type === 'whiteout' || ann.type === 'replace') {
                const pdfX = Math.max(0, ann.x * width);
                const pdfW = Math.max(4, ann.w * width);
                const pdfH = Math.max(4, ann.h * height);
                // Convert Y: PDF (0,0) is bottom-left
                const pdfY = Math.max(0, height - (ann.y + ann.h) * height);

                // Draw solid white redaction/erasure box
                copiedPage.drawRectangle({
                  x: pdfX,
                  y: pdfY,
                  width: pdfW,
                  height: pdfH,
                  color: PDFLib.rgb(1, 1, 1),
                });

                if (ann.type === 'replace' && ann.text) {
                  const fontSize = ann.fontSize || 14;
                  const textY = pdfY + Math.max(2, (pdfH - fontSize) / 2);
                  copiedPage.drawText(ann.text, {
                    x: pdfX + 2,
                    y: textY,
                    size: fontSize,
                    font: font,
                    color: colorRgb,
                  });
                }
              } else if (ann.type === 'text' && ann.text) {
                const fontSize = ann.fontSize || 14;
                const pdfX = Math.max(0, ann.x * width);
                const pdfY = Math.max(0, height - (ann.y * height) - (fontSize * 0.9));

                copiedPage.drawText(ann.text, {
                  x: pdfX,
                  y: pdfY,
                  size: fontSize,
                  font: font,
                  color: colorRgb,
                });
              }
            }

            outDoc.addPage(copiedPage);
          }

          const pdfBytes = await outDoc.save();
          const baseName = (this.currentFile ? this.currentFile.name : 'document.pdf').replace(/\.pdf$/i, '');
          const outName = `edited_${baseName}.pdf`;
          triggerDownload(pdfBytes, outName, 'application/pdf');
        } catch (err) {
          console.error('Failed to generate edited PDF:', err);
          alert('An error occurred while saving the edited PDF: ' + err.message);
        } finally {
          this.downloadBtn.disabled = false;
          this.downloadBtn.innerHTML = origText;
        }
      }
    }

    // ============================================================================
    // TOOL: SCAN PDF ENGINE (Camera Capture & Scan to PDF)
    // ============================================================================


    
    function initCollapsibleCards() {
      document.querySelectorAll('.mobile-collapsible-card').forEach((card) => {
        if (card.__collapsibleInited) return;
        card.__collapsibleInited = true;
        const header = card.querySelector('.mobile-collapsible-header');
        if (!header) return;
        header.addEventListener('click', (e) => {
          if (window.innerWidth < 1024) {
            e.preventDefault();
            card.classList.toggle('is-expanded');
            const isExp = card.classList.contains('is-expanded');
            header.setAttribute('aria-expanded', isExp ? 'true' : 'false');
          }
        });
      });
    }
    initCollapsibleCards();
  // ============================================================================
  // TOOL: COMPRESS PDF ENGINE (Client-side page render + JPEG re-encode)
  // ============================================================================
  class CompressTool {
    constructor() {
      this.currentFile = null;
      this.currentBuffer = null;
      this.totalPages = 0;
      this.resultBlob = null;
      this.resultName = '';
      this.isProcessing = false;
      this.files = [];
      this.fileSeq = 0;

      this.panel = document.getElementById('panelCompress');
      if (!this.panel) return;
      this.dropzone = document.getElementById('compressDropzone');
      this.fileInput = document.getElementById('compressFileInput');
      this.workspace = document.getElementById('compressWorkspaceSection');
      this.stepPill1 = document.getElementById('compressStepPill1');
      this.stepPill2 = document.getElementById('compressStepPill2');
      this.stepPill3 = document.getElementById('compressStepPill3');
      this.fileNameDisplay = document.getElementById('compressFileNameDisplay');
      this.docTotalPagesSpan = document.getElementById('compressDocTotalPages');
      this.fileSizeBadge = document.getElementById('compressFileSizeBadge');
      this.changeFileBtn = document.getElementById('compressChangeFileBtn');
      this.clearSectionBtn = document.getElementById('compressClearSectionBtn');
      this.startBtn = document.getElementById('compressStartBtn');
      this.btnMainText = document.getElementById('compressBtnMainText');
      this.progressContainer = document.getElementById('compressProgressContainer');
      this.progressLabel = document.getElementById('compressProgressLabel');
      this.progressPct = document.getElementById('compressProgressPct');
      this.progressFill = document.getElementById('compressProgressFill');
      this.resultSection = document.getElementById('compressResultSection');
      this.resultText = document.getElementById('compressResultText');
      this.resultOldSize = document.getElementById('compressResultOldSize');
      this.resultNewSize = document.getElementById('compressResultNewSize');
      this.resultSavedPct = document.getElementById('compressResultSavedPct');
      this.downloadBtn = document.getElementById('compressDownloadBtn');
      this.downloadBtnText = document.getElementById('compressDownloadBtnText');
      this.downloadAllBtn = document.getElementById('compressDownloadAllBtn');
      this.fileList = document.getElementById('compressFileList');
      this.resetBtn = document.getElementById('compressResetBtn');

      this.bindEvents();
    }

    formatFileSize(bytes) {
      return formatBytes(bytes);
    }

    bindEvents() {
      if (this.dropzone) {
        this.dropzone.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          if (this.fileInput) this.fileInput.click();
        });
        this.dropzone.addEventListener('dragover', (e) => {
          e.preventDefault();
          this.dropzone.classList.add('drag-over');
        });
        this.dropzone.addEventListener('dragleave', () => {
          this.dropzone.classList.remove('drag-over');
        });
        this.dropzone.addEventListener('drop', (e) => {
          e.preventDefault();
          this.dropzone.classList.remove('drag-over');
          const files = e.dataTransfer && e.dataTransfer.files;
          if (files && files.length) this.loadFiles(files);
        });
      }
      if (this.fileInput) {
        this.fileInput.addEventListener('change', (e) => {
          const files = e.target.files;
          if (files && files.length) this.loadFiles(files);
          e.target.value = '';
        });
      }
      if (this.changeFileBtn) {
        this.changeFileBtn.addEventListener('click', () => {
          if (this.fileInput) this.fileInput.click();
        });
      }
      if (this.clearSectionBtn) {
        this.clearSectionBtn.addEventListener('click', () => this.reset());
      }
      if (this.resetBtn) {
        this.resetBtn.addEventListener('click', () => this.reset());
      }
      this.panel.querySelectorAll('input[name="compressQuality"]').forEach((radio) => {
        radio.addEventListener('change', () => this.syncQualityCards());
      });
      this.panel.querySelectorAll('.compress-quality-card').forEach((card) => {
        card.addEventListener('click', () => {
          const radio = card.querySelector('input[name="compressQuality"]');
          if (radio) {
            radio.checked = true;
            this.syncQualityCards();
          }
        });
      });
      if (this.startBtn) {
        this.startBtn.addEventListener('click', () => this.compress());
      }
      if (this.downloadBtn) {
        this.downloadBtn.addEventListener('click', () => {
          if (this.resultBlob) triggerDownload(this.resultBlob, this.resultName);
        });
      }
      if (this.downloadAllBtn) {
        this.downloadAllBtn.addEventListener('click', () => this.downloadAllZip());
      }
      this.syncQualityCards();
    }

    syncQualityCards() {
      this.panel.querySelectorAll('.compress-quality-card').forEach((card) => {
        const radio = card.querySelector('input[name="compressQuality"]');
        card.classList.toggle('selected', !!(radio && radio.checked));
      });
    }

    getPreset() {
      const checked = this.panel.querySelector('input[name="compressQuality"]:checked');
      const key = checked ? checked.value : 'balanced';
      const presets = {
        smallest: { dpi: 72, quality: 0.6, label: 'Smallest Size' },
        balanced: { dpi: 110, quality: 0.75, label: 'Balanced' },
        quality: { dpi: 150, quality: 0.88, label: 'High Quality' }
      };
      return presets[key] || presets.balanced;
    }

    setStep(step) {
      [this.stepPill1, this.stepPill2, this.stepPill3].forEach((pill, idx) => {
        if (pill) pill.classList.toggle('active', idx === step - 1);
      });
    }

    async loadFile(file) {
      return this.loadFiles([file]);
    }

    async loadFiles(fileList) {
      const MAX_FILES = 20;
      const picked = Array.from(fileList || []).filter(f => f && (f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'));
      if (picked.length === 0) {
        alert('Please upload a valid PDF document.');
        return;
      }
      if (picked.length > MAX_FILES) {
        alert('You can compress up to ' + MAX_FILES + ' PDFs at a time. Only the first ' + MAX_FILES + ' files were added.');
      }
      const entries = [];
      for (const file of picked.slice(0, MAX_FILES)) {
        try {
          const buffer = await file.arrayBuffer();
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) });
          const pdfJsDoc = await loadingTask.promise;
          const pages = pdfJsDoc.numPages;
          try { await pdfJsDoc.destroy(); } catch (e) {}
          entries.push({
            id: ++this.fileSeq,
            file: file,
            buffer: buffer,
            pages: pages,
            status: 'ready',
            resultBlob: null,
            resultName: '',
            newSize: 0,
            savedPct: 0,
            rowEl: null,
            statusEl: null,
            dlBtn: null
          });
        } catch (err) {
          console.error('CompressTool load error:', err);
          alert('Could not open "' + file.name + '". It may be password-protected or corrupted, so it was skipped.');
        }
      }
      if (entries.length === 0) {
        this.reset();
        return;
      }

      this.files = entries;
      const first = entries[0];
      this.currentFile = first.file;
      this.currentBuffer = first.buffer;
      this.totalPages = first.pages;
      this.resultBlob = null;

      this.renderFileList();
      this.syncFileHeader();
      if (this.dropzone) this.dropzone.style.display = 'none';
      if (this.workspace) this.workspace.style.display = 'block';
      if (this.resultSection) this.resultSection.style.display = 'none';
      if (this.progressContainer) this.progressContainer.style.display = 'none';
      this.setStep(2);
    }

    syncFileHeader() {
      const n = this.files.length;
      const totalPages = this.files.reduce((s, e) => s + e.pages, 0);
      const totalSize = this.files.reduce((s, e) => s + e.file.size, 0);
      if (n === 1) {
        if (this.fileNameDisplay) this.fileNameDisplay.textContent = this.files[0].file.name;
        if (this.docTotalPagesSpan) this.docTotalPagesSpan.textContent = this.files[0].pages;
        if (this.fileSizeBadge) this.fileSizeBadge.textContent = this.formatFileSize(this.files[0].file.size);
      } else {
        if (this.fileNameDisplay) this.fileNameDisplay.textContent = n + ' PDF files selected';
        if (this.docTotalPagesSpan) this.docTotalPagesSpan.textContent = totalPages;
        if (this.fileSizeBadge) this.fileSizeBadge.textContent = this.formatFileSize(totalSize) + ' total';
      }
      if (this.btnMainText) {
        this.btnMainText.textContent = n > 1 ? ('Compress ' + n + ' PDFs') : 'Compress PDF';
      }
    }

    renderFileList() {
      if (!this.fileList) return;
      this.fileList.innerHTML = '';
      if (this.files.length <= 1) {
        this.fileList.style.display = 'none';
        return;
      }
      this.fileList.style.display = 'block';
      this.files.forEach((entry) => {
        const row = document.createElement('div');
        row.className = 'compress-file-row';

        const main = document.createElement('div');
        main.className = 'compress-file-row-main';
        const name = document.createElement('span');
        name.className = 'compress-file-row-name';
        name.textContent = entry.file.name;
        const meta = document.createElement('span');
        meta.className = 'compress-file-row-meta';
        meta.textContent = entry.pages + ' pages • ' + this.formatFileSize(entry.file.size);
        main.appendChild(name);
        main.appendChild(meta);

        const status = document.createElement('span');
        status.className = 'compress-file-row-status';
        status.textContent = 'Ready';

        const dl = document.createElement('button');
        dl.type = 'button';
        dl.className = 'compress-row-btn';
        dl.textContent = 'Download';
        dl.style.display = 'none';
        dl.addEventListener('click', () => {
          if (entry.resultBlob) triggerDownload(entry.resultBlob, entry.resultName);
        });

        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'compress-row-remove';
        rm.setAttribute('aria-label', 'Remove file');
        rm.textContent = '×';
        rm.addEventListener('click', () => this.removeFile(entry.id));

        row.appendChild(main);
        row.appendChild(status);
        row.appendChild(dl);
        row.appendChild(rm);
        this.fileList.appendChild(row);
        entry.rowEl = row;
        entry.statusEl = status;
        entry.dlBtn = dl;
        entry.rmBtn = rm;
      });
    }

    setRowStatus(entry, text, kind) {
      if (!entry.statusEl) return;
      entry.statusEl.textContent = text;
      entry.statusEl.className = 'compress-file-row-status' + (kind ? (' is-' + kind) : '');
    }

    removeFile(id) {
      if (this.isProcessing) return;
      this.files = this.files.filter(e => e.id !== id);
      if (this.files.length === 0) {
        this.reset();
        return;
      }
      const first = this.files[0];
      this.currentFile = first.file;
      this.currentBuffer = first.buffer;
      this.totalPages = first.pages;
      this.renderFileList();
      this.syncFileHeader();
    }

    async downloadAllZip() {
      const done = this.files.filter(e => e.status === 'done' && e.resultBlob);
      if (done.length === 0) return;
      if (typeof JSZip === 'undefined') {
        done.forEach(e => triggerDownload(e.resultBlob, e.resultName));
        return;
      }
      try {
        const zip = new JSZip();
        const usedNames = {};
        done.forEach(e => {
          let name = e.resultName;
          if (usedNames[name]) {
            name = name.replace(/\.pdf$/i, '') + '-' + usedNames[name] + '.pdf';
          }
          usedNames[e.resultName] = (usedNames[e.resultName] || 0) + 1;
          zip.file(name, e.resultBlob);
        });
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        triggerDownload(zipBlob, 'shipcrop-compressed-pdfs.zip');
      } catch (err) {
        console.error('CompressTool zip error:', err);
        done.forEach(e => triggerDownload(e.resultBlob, e.resultName));
      }
    }

    setProgress(pct, label) {
      if (this.progressContainer) this.progressContainer.style.display = 'block';
      if (this.progressFill) this.progressFill.style.width = pct + '%';
      if (this.progressPct) this.progressPct.textContent = pct + '%';
      if (this.progressLabel && label) this.progressLabel.textContent = label;
      window.updateShipCropRing('compressProgressRing', 'compressProgressRingPct', pct);
    }

    async compressBuffer(buffer, originalSize, preset, onPage) {
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) });
      const pdfJsDoc = await loadingTask.promise;
      const numPages = pdfJsDoc.numPages;
      const outDoc = await PDFLib.PDFDocument.create();
      const MAX_PIXELS = 16000000;

      for (let i = 1; i <= numPages; i++) {
        const page = await pdfJsDoc.getPage(i);
        const baseViewport = page.getViewport({ scale: 1 });
        let scale = preset.dpi / 72;
        const rawPixels = baseViewport.width * scale * (baseViewport.height * scale);
        if (rawPixels > MAX_PIXELS) {
          scale = scale * Math.sqrt(MAX_PIXELS / rawPixels);
        }
        const viewport = page.getViewport({ scale: scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: viewport }).promise;

        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', preset.quality));
        if (!blob) throw new Error('Could not render page ' + i);
        const imgBytes = new Uint8Array(await blob.arrayBuffer());
        const img = await outDoc.embedJpg(imgBytes);
        const newPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
        newPage.drawImage(img, { x: 0, y: 0, width: baseViewport.width, height: baseViewport.height });

        canvas.width = 0;
        canvas.height = 0;
        if (onPage) onPage(i, numPages);
      }
      try { await pdfJsDoc.destroy(); } catch (e) {}

      let bestBytes = await outDoc.save();
      let note = '';

      if (bestBytes.length >= originalSize) {
        // Raster output was not smaller: try a structural re-save of the original.
        try {
          const srcDoc = await PDFLib.PDFDocument.load(buffer.slice(0), { ignoreEncryption: true });
          const resaved = await srcDoc.save();
          if (resaved.length < bestBytes.length) {
            bestBytes = resaved;
            note = 'structural';
          }
        } catch (e) {}
      }
      return { bytes: bestBytes, note: note };
    }

    async compress() {
      if (this.isProcessing || this.files.length === 0) return;
      this.isProcessing = true;
      if (this.startBtn) this.startBtn.disabled = true;
      if (this.btnMainText) this.btnMainText.textContent = 'Compressing...';
      if (this.resultSection) this.resultSection.style.display = 'none';
      this.setProgress(2, 'Preparing pages...');
      this.setStep(3);

      const preset = this.getPreset();
      const multi = this.files.length > 1;
      const totalFiles = this.files.length;

      try {
        let totalOld = 0;
        let totalNew = 0;
        let doneCount = 0;
        let failCount = 0;
        let lastNote = '';

        for (let f = 0; f < totalFiles; f++) {
          const entry = this.files[f];
          const originalSize = entry.file.size;
          totalOld += originalSize;
          this.setRowStatus(entry, 'Compressing...', 'working');
          if (entry.dlBtn) entry.dlBtn.style.display = 'none';
          if (entry.rmBtn) entry.rmBtn.style.display = 'none';

          try {
            const result = await this.compressBuffer(entry.buffer, originalSize, preset, (pageIdx, numPages) => {
              const frac = (f + pageIdx / numPages) / totalFiles;
              const label = multi
                ? ('File ' + (f + 1) + ' of ' + totalFiles + ' — ' + entry.file.name + ' (page ' + pageIdx + ' of ' + numPages + ')')
                : ('Compressing page ' + pageIdx + ' of ' + numPages + '...');
              this.setProgress(Math.round(frac * 92) + 2, label);
            });
            const newSize = result.bytes.length;
            entry.newSize = newSize;
            entry.savedPct = originalSize > 0 ? Math.round((1 - newSize / originalSize) * 100) : 0;
            entry.resultName = entry.file.name.replace(/\.pdf$/i, '') + '-compressed.pdf';
            entry.resultBlob = new Blob([result.bytes], { type: 'application/pdf' });
            entry.status = 'done';
            lastNote = result.note;
            totalNew += newSize;
            doneCount++;
            this.setRowStatus(entry, this.formatFileSize(originalSize) + ' → ' + this.formatFileSize(newSize) + ' (' + (entry.savedPct > 0 ? entry.savedPct : 0) + '% saved)', 'done');
            if (entry.dlBtn) entry.dlBtn.style.display = 'inline-block';
          } catch (err) {
            console.error('CompressTool file error:', err);
            entry.status = 'error';
            failCount++;
            totalNew += originalSize;
            this.setRowStatus(entry, 'Failed — file skipped', 'error');
          }
        }

        if (doneCount === 0) throw new Error('Compression failed for all files.');

        this.setProgress(97, 'Building your compressed PDF...');
        const savedPct = totalOld > 0 ? Math.round((1 - totalNew / totalOld) * 100) : 0;

        if (!multi) {
          const entry = this.files[0];
          this.resultBlob = entry.resultBlob;
          this.resultName = entry.resultName;
          if (this.downloadBtnText) {
            this.downloadBtnText.textContent = 'Download Compressed PDF (' + this.formatFileSize(entry.newSize) + ')';
          }
        }
        if (this.downloadBtn) this.downloadBtn.style.display = multi ? 'none' : '';
        if (this.downloadAllBtn) this.downloadAllBtn.style.display = multi ? '' : 'none';

        if (this.resultOldSize) this.resultOldSize.textContent = this.formatFileSize(totalOld);
        if (this.resultNewSize) this.resultNewSize.textContent = this.formatFileSize(totalNew);
        if (this.resultSavedPct) {
          this.resultSavedPct.textContent = savedPct > 0 ? (savedPct + '%') : '0%';
        }
        if (this.resultText) {
          if (multi) {
            this.resultText.innerHTML = '<strong>' + doneCount + ' PDF' + (doneCount > 1 ? 's' : '') + '</strong> compressed from <strong>' + this.formatFileSize(totalOld) + '</strong> to <strong>' + this.formatFileSize(totalNew) + '</strong> (' + (savedPct > 0 ? savedPct : 0) + '% smaller) using the <strong>' + preset.label + '</strong> setting.' + (failCount > 0 ? ' ' + failCount + ' file(s) could not be compressed and were skipped.' : '') + ' Download each file from its row, or get them all together as one ZIP.';
          } else if (savedPct > 0) {
            this.resultText.innerHTML = 'Your PDF was compressed from <strong>' + this.formatFileSize(totalOld) + '</strong> to <strong>' + this.formatFileSize(totalNew) + '</strong> (' + savedPct + '% smaller) using the <strong>' + preset.label + '</strong> setting. It is ready to download and share.';
          } else if (lastNote === 'structural') {
            this.resultText.innerHTML = 'This PDF was already tightly optimized, so only a small structural saving was possible. The re-saved file (<strong>' + this.formatFileSize(totalNew) + '</strong>) is ready to download.';
          } else {
            this.resultText.innerHTML = 'This PDF is already well optimized — no further size reduction was possible at this setting. Try the <strong>Smallest Size</strong> setting, or download the re-processed file (<strong>' + this.formatFileSize(totalNew) + '</strong>) as is.';
          }
        }
        if (this.resultSection) this.resultSection.style.display = 'block';
        this.setProgress(100, 'Done');
        setTimeout(() => {
          if (this.progressContainer) this.progressContainer.style.display = 'none';
        }, 600);
        if (this.resultSection) {
          try { this.resultSection.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
        }
      } catch (err) {
        console.error('CompressTool error:', err);
        alert('Compression failed: ' + (err && err.message ? err.message : 'unknown error'));
        if (this.progressContainer) this.progressContainer.style.display = 'none';
      } finally {
        this.isProcessing = false;
        if (this.startBtn) this.startBtn.disabled = false;
        if (this.btnMainText) this.btnMainText.textContent = this.files.length > 1 ? ('Compress ' + this.files.length + ' PDFs') : 'Compress PDF';
      }
    }
    reset() {
      this.currentFile = null;
      this.currentBuffer = null;
      this.totalPages = 0;
      this.resultBlob = null;
      this.resultName = '';
      this.files = [];
      if (this.fileList) {
        this.fileList.innerHTML = '';
        this.fileList.style.display = 'none';
      }
      if (this.downloadBtn) this.downloadBtn.style.display = '';
      if (this.downloadAllBtn) this.downloadAllBtn.style.display = 'none';
      if (this.btnMainText) this.btnMainText.textContent = 'Compress PDF';
      if (this.fileInput) this.fileInput.value = '';
      if (this.dropzone) this.dropzone.style.display = 'block';
      if (this.workspace) this.workspace.style.display = 'none';
      if (this.resultSection) this.resultSection.style.display = 'none';
      if (this.progressContainer) this.progressContainer.style.display = 'none';
      this.setStep(1);
    }
  }


    // Initialize all components
    window.toolsApp = window.toolsNavController = new ToolsNavController();
    window.mergeTool = new MergeTool();
    window.splitTool = new SplitTool();
    window.cropToolInstance = new CropTool();
    window.removeTool = new RemovePagesTool();
    window.pdf2ImgTool = new PdfToImageTool();
    new ImageToPdfTool();
    window.compressTool = new CompressTool();

    // Live synchronization for PDF tools availability
    function syncLiveTools() {
      try {
        const raw = localStorage.getItem('shipcrop_tools');
        if (raw) {
          const tools = JSON.parse(raw);
          if (Array.isArray(tools)) {
            tools.forEach(t => {
              const links = document.querySelectorAll(`a.mega-item[href*="${t.route}"], a.tool-tab-btn[data-tool="${t.id}"], .tool-card[href*="${t.route}"], .tool-hub-card[data-tool="${t.id}"]`);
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
    syncLiveTools();
    window.addEventListener('storage', syncLiveTools);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initToolsAppSuite);
  } else {
    initToolsAppSuite();
  }
})();
