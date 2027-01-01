/**
 * ShipCrop - Right-Side Panel Component
 * Fully functional controller for:
 * 1. Settings (Output Size, Real-time Orientation 0/90/180/270, Real-time Courier/SKU Sort switches, Auto-Download, High-DPI)
 * 2. Unified PDF Activity (Generated PDF Files & Recent Processing Logs)
 * 3. 1-Click Download, High-Res Open/Preview Modal, Single Clear All with confirmation
 * 4. Responsive Drawer & Collapsible Activity Section for Mobile/Desktop
 */

class ShipCropSidePanel {
  constructor() {
    this.generatedFiles = new Map(); // id -> { id, name, size, count, timestamp, blob, url, pagesData, createdAt }
    this.historyList = []; // Array of { id, name, platform, count, timestamp, status }
    this.isCollapsed = false;

    this.initDOM();
    this.bindEvents();
    this.initSavedPill();
    this.restoreState();
    this.initMobileChipsAndNav();
    this.startAutoCleanupTimer();
    this.hookIntoShipCropApp();
  }

  initDOM() {
    this.panel = document.getElementById('shipcropSidePanel');
    this.btnCollapse = document.getElementById('btnSidePanelCollapse');
    this.btnMobileBack = document.getElementById('btnSidePanelMobileBack');
    this.btnMobileClose = document.getElementById('btnSidePanelMobileClose');
    this.btnFloat = document.getElementById('btnSidePanelFloat');
    this.floatBadge = document.getElementById('floatPanelBadge');

    // Settings elements
    this.sectionSettings = document.getElementById('panelSectionSettings');
    this.settingSize = document.getElementById('panelSettingSize');
    this.defaultPreset = document.getElementById('panelDefaultPreset');
    this.selectCourier = document.getElementById('panelSelectCourier');
    this.rotateBtns = document.querySelectorAll('.panel-mini-btn[data-rotation]');

    this.switchSortCourier = document.getElementById('panelSwitchSortCourier');
    this.switchMergeFiles = document.getElementById('panelSwitchMergeFiles');
    this.switchSortProduct = document.getElementById('panelSwitchSortProduct');
    this.switchDirectDownload = document.getElementById('panelSwitchDirectDownload');
    this.switchHighDPI = document.getElementById('panelSwitchHighDPI');
    this.settingLanguage = document.getElementById('panelSettingLanguage');

    // Unified Activity elements
    this.sectionActivity = document.getElementById('panelSectionActivity');
    this.activityHeader = document.getElementById('panelActivityHeader');
    this.activityCount = document.getElementById('panelActivityCount');
    this.activityList = document.getElementById('panelActivityList');
    this.activityEmpty = document.getElementById('panelActivityEmpty');
    this.btnClearActivity = document.getElementById('btnPanelClearActivity');
    this.btnToggleActivity = document.getElementById('btnToggleActivity');

    // Backward-compatibility elements
    this.generatedList = document.getElementById('panelGeneratedList');
    this.generatedCount = document.getElementById('panelGeneratedCount');
    this.generatedEmpty = document.getElementById('panelGeneratedEmpty');
    this.btnClearGenerated = document.getElementById('btnPanelClearGenerated');
    this.historyListContainer = document.getElementById('panelHistoryList');
    this.historyCount = document.getElementById('panelHistoryCount');
    this.historyEmpty = document.getElementById('panelHistoryEmpty');
    this.btnClearHistory = document.getElementById('btnPanelClearHistory');

    // Modal elements
    this.modal = document.getElementById('sidePanelPreviewModal');
    this.modalTitle = document.getElementById('sidePanelModalTitle');
    this.modalCanvas = document.getElementById('sidePanelModalCanvas');
    this.modalClose = document.getElementById('sidePanelModalClose');
    this.modalDownloadBtn = document.getElementById('sidePanelModalDownloadBtn');
    this.currentModalFile = null;

    // Mobile backdrop
    this.backdrop = document.getElementById('sidePanelBackdrop');
  }

  bindEvents() {
    // 1. Panel collapse / float toggle / mobile back & close
    if (this.btnCollapse) {
      this.btnCollapse.addEventListener('click', () => this.toggleCollapse());
    }

    const handleMobileDrawerClose = (e) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      this.closeMobileDrawer();
    };

    if (this.btnMobileBack) {
      this.btnMobileBack.addEventListener('click', handleMobileDrawerClose);
      this.btnMobileBack.addEventListener('touchend', handleMobileDrawerClose, { passive: false });
    }

    if (this.btnMobileClose) {
      this.btnMobileClose.addEventListener('click', handleMobileDrawerClose);
      this.btnMobileClose.addEventListener('touchend', handleMobileDrawerClose, { passive: false });
    }

    if (this.btnFloat) {
      this.btnFloat.addEventListener('click', () => {
        if (window.innerWidth <= 1120) {
          this.openMobileDrawer();
        } else {
          this.setCollapsed(false);
        }
      });
    }

    if (this.backdrop) {
      this.backdrop.addEventListener('click', handleMobileDrawerClose);
      this.backdrop.addEventListener('touchend', handleMobileDrawerClose, { passive: false });
    }

    // Close mobile panel on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.panel && this.panel.classList.contains('is-open')) {
        this.closeMobileDrawer();
      }
    });

    // 2. Synchronized Switches with workspace options & Real-time Re-sorting
    this._bindSwitchSync(this.switchSortCourier, 'optSortCourier', 'shipcrop_opt_sort_courier', () => {
      if (window.shipCropApp && typeof window.shipCropApp.reSortPages === 'function') {
        window.shipCropApp.reSortPages();
      }
    });

    this._bindSwitchSync(this.switchMergeFiles, 'optMergeFiles', 'shipcrop_opt_merge_files');

    this._bindSwitchSync(this.switchSortProduct, 'optSortProduct', 'shipcrop_opt_sort_product', () => {
      if (window.shipCropApp && typeof window.shipCropApp.reSortPages === 'function') {
        window.shipCropApp.reSortPages();
      }
    });

    this._bindSwitchSync(this.switchDirectDownload, 'optDirectDownload', 'shipcrop_opt_direct_download', () => {
      if (this.switchDirectDownload && this.switchDirectDownload.checked && window.shipCropApp && window.shipCropApp.pagesData && window.shipCropApp.pagesData.length > 0) {
        window.shipCropApp.downloadCroppedPDF();
      }
    });

    // Invoice ON/OFF toggles (Ship, 2026-12-09) — per platform, localStorage
    // mein save hote hain. ON ho to workspace mein alag "Download Invoice"
    // button dikhta hai (invoice label PDF mein NAHI judta); app.js /
    // platform-organizer.js 'shipcrop_invoice_<platform>' key padhte hain.
    [
      ['panelSwitchInvoiceAmazon', 'amazon'],
      ['panelSwitchInvoiceFlipkart', 'flipkart'],
      ['panelSwitchInvoiceHealthmug', 'healthmug'],
      ['panelSwitchInvoiceMeesho', 'meesho'],
      ['panelSwitchInvoiceMulti', 'multi']
    ].forEach(([elId, key]) => {
      const el = document.getElementById(elId);
      if (!el) return;
      try { el.checked = localStorage.getItem('shipcrop_invoice_' + key) === 'true'; } catch (e) {}
      el.addEventListener('change', () => {
        try { localStorage.setItem('shipcrop_invoice_' + key, el.checked ? 'true' : 'false'); } catch (e) {}
        // Workspace khula ho to invoice button turant refresh karo
        try {
          if (window.shipCropApp && typeof window.shipCropApp.refreshInvoiceButton === 'function') {
            window.shipCropApp.refreshInvoiceButton();
          }
        } catch (e) {}
      });
    });

    // Healthmug Label Format + SKU controls (Ship, TASK 2, 2026-12-09) —
    // format: 'full' (115 × 163, purana) ya 'small' (sirf dotted border);
    // SKU toggle sirf Small format par lagu. Dono localStorage mein save;
    // badalte hi khule hue Healthmug pages dobara ban jate hain.
    const hmFormatRadios = document.querySelectorAll('input[name="panelHealthmugFormat"]');
    if (hmFormatRadios.length > 0) {
      let savedFormat = 'full';
      try { savedFormat = localStorage.getItem('shipcrop_hm_format') === 'small' ? 'small' : 'full'; } catch (e) {}
      hmFormatRadios.forEach(radio => {
        radio.checked = radio.value === savedFormat;
        radio.addEventListener('change', () => {
          if (!radio.checked) return;
          try { localStorage.setItem('shipcrop_hm_format', radio.value); } catch (e) {}
          try {
            if (window.shipCropApp && typeof window.shipCropApp.refreshHealthmugFormat === 'function') {
              window.shipCropApp.refreshHealthmugFormat();
            }
          } catch (e) {}
        });
      });
    }
    const hmSkuSwitch = document.getElementById('panelSwitchHealthmugSku');
    if (hmSkuSwitch) {
      try { hmSkuSwitch.checked = localStorage.getItem('shipcrop_hm_sku') !== 'false'; } catch (e) {}
      hmSkuSwitch.addEventListener('change', () => {
        try { localStorage.setItem('shipcrop_hm_sku', hmSkuSwitch.checked ? 'true' : 'false'); } catch (e) {}
        try {
          if (window.shipCropApp && typeof window.shipCropApp.refreshHealthmugFormat === 'function') {
            window.shipCropApp.refreshHealthmugFormat();
          }
        } catch (e) {}
      });
    }

    // High-DPI 300+ Rendering toggle
    if (this.switchHighDPI) {
      this.switchHighDPI.addEventListener('change', () => {
        const isChecked = this.switchHighDPI.checked;
        localStorage.setItem('shipcrop_opt_high_dpi', isChecked ? 'true' : 'false');
        localStorage.setItem('shipcrop_high_dpi', isChecked ? 'true' : 'false');
      });
    }

    // 3. Real-time Rotation controls (0°, 90°, 180°, 270°)
    this.rotateBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const deg = parseInt(btn.getAttribute('data-rotation'), 10) || 0;
        this.applyRotation(deg);
      });
    });

    // 4. Output size change
    if (this.settingSize) {
      this.settingSize.addEventListener('change', (e) => {
        const val = e.target.value;
        localStorage.setItem('shipcrop_panel_output_size', val);
        this.applyOutputSize(val);
      });
    }

    // 5. Courier Filter change
    if (this.selectCourier) {
      const savedCourier = localStorage.getItem('shipcrop_selected_courier') || 'all';
      this.selectCourier.value = savedCourier;
      this.selectCourier.addEventListener('change', (e) => {
        const val = e.target.value;
        localStorage.setItem('shipcrop_selected_courier', val);
        if (window.shipCropApp && typeof window.shipCropApp.setCourierFilter === 'function') {
          window.shipCropApp.setCourierFilter(val);
        }
      });
    }

    // 6. Unified Activity: Clear All Button (with confirmation)
    if (this.btnClearActivity) {
      this.btnClearActivity.addEventListener('click', (e) => {
        e.stopPropagation();
        this.clearAllActivity();
      });
    }

    // Legacy clear buttons routing to unified clear
    if (this.btnClearGenerated) {
      this.btnClearGenerated.addEventListener('click', () => this.clearAllActivity());
    }
    if (this.btnClearHistory) {
      this.btnClearHistory.addEventListener('click', () => this.clearAllActivity());
    }

    // 7. Unified Activity: Collapse / Expand Header Toggle
    if (this.btnToggleActivity) {
      this.btnToggleActivity.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleActivityCollapse();
      });
    }
    if (this.activityHeader) {
      this.activityHeader.addEventListener('click', (e) => {
        if (e.target.closest('#btnPanelClearActivity') || e.target.closest('#btnToggleActivity')) {
          return;
        }
        this.toggleActivityCollapse();
      });
    }

    // 8. Modal close & download
    if (this.modalClose) {
      this.modalClose.addEventListener('click', () => this.closePreviewModal());
    }
    if (this.modal) {
      this.modal.addEventListener('click', (e) => {
        if (e.target === this.modal) this.closePreviewModal();
      });
    }
    if (this.modalDownloadBtn) {
      this.modalDownloadBtn.addEventListener('click', () => {
        if (this.currentModalFile) {
          this.downloadFile(this.currentModalFile.id);
        }
      });
    }
  }

  _bindSwitchSync(panelSwitch, workspaceOptionId, storageKey, onChangeCallback) {
    if (!panelSwitch) return;
    const mainOption = document.getElementById(workspaceOptionId);

    // Initial sync from persistent storage
    if (storageKey) {
      const saved = localStorage.getItem(storageKey);
      if (saved !== null) {
        const isChecked = (saved === 'true');
        panelSwitch.checked = isChecked;
        if (mainOption) mainOption.checked = isChecked;
      } else if (mainOption) {
        panelSwitch.checked = mainOption.checked;
      }
    } else if (mainOption) {
      panelSwitch.checked = mainOption.checked;
    }

    // Listen to panel switch changes
    panelSwitch.addEventListener('change', () => {
      if (storageKey) {
        localStorage.setItem(storageKey, panelSwitch.checked ? 'true' : 'false');
      }
      const mOpt = document.getElementById(workspaceOptionId);
      if (mOpt) {
        mOpt.checked = panelSwitch.checked;
        mOpt.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (typeof onChangeCallback === 'function') {
        onChangeCallback();
      }
    });

    // Listen to main workspace option changes
    if (mainOption) {
      mainOption.addEventListener('change', () => {
        if (storageKey) {
          localStorage.setItem(storageKey, mainOption.checked ? 'true' : 'false');
        }
        panelSwitch.checked = mainOption.checked;
      });
    }
  }

  getSelectedOutputSize() {
    return this.settingSize ? this.settingSize.value : '4x6';
  }

  applyOutputSize(val) {
    let sizeText = '100 × 150 mm (4×6" Thermal)';
    if (val === 'a4') sizeText = '210 × 297 mm (A4 Full Sheet)';
    else if (val === '4x4') sizeText = '100 × 100 mm (4×4" Square)';
    else if (val === '3x5') sizeText = '75 × 125 mm (3×5" Label)';
    else if (val === '115x163') sizeText = '115 × 163 mm (Healthmug Standard)';
    else if (val === 'auto') sizeText = 'Auto-fit (Meesho Standard)';

    if (window.shipCropApp) {
      window.shipCropApp.customOutputSize = val;
      if (window.shipCropApp.previewCroppedSize) {
        window.shipCropApp.previewCroppedSize.textContent = `Cropped: ${sizeText}`;
      }
    }
  }

  applyRotation(deg) {
    this.updateActiveRotationBtn(deg);

    if (window.shipCropApp && window.shipCropApp.pagesData && window.shipCropApp.pagesData.length > 0) {
      const cur = window.shipCropApp.pagesData[window.shipCropApp.currentPageIndex];
      if (cur) {
        cur.rotation = deg;
        if (window.shipCropApp.cropperUI) {
          window.shipCropApp.cropperUI.rotation = deg;
          window.shipCropApp.cropperUI.loadPage(cur.canvas, cur.box, deg);
        }
        if (typeof window.shipCropApp.updateCroppedPreviewImage === 'function') {
          window.shipCropApp.updateCroppedPreviewImage();
        }
        if (window.saveLayoutState) {
          window.saveLayoutState(window.shipCropApp.pagesData);
        }
      }
    }
  }

  updateActiveRotationBtn(deg) {
    this.rotateBtns.forEach(b => {
      const bDeg = parseInt(b.getAttribute('data-rotation'), 10) || 0;
      b.classList.toggle('active', bDeg === (deg % 360));
    });
  }

  toggleCollapse() {
    if (window.innerWidth <= 1120) {
      this.closeMobileDrawer();
    } else {
      this.setCollapsed(!this.isCollapsed);
    }
  }

  setCollapsed(collapsed) {
    this.isCollapsed = collapsed;
    if (this.panel) {
      this.panel.classList.toggle('is-collapsed', collapsed);
    }
    if (this.btnFloat) {
      this.btnFloat.style.display = collapsed ? 'flex' : (window.innerWidth <= 1120 ? 'flex' : 'none');
    }
    localStorage.setItem('shipcrop_side_panel_collapsed', collapsed ? 'true' : 'false');
  }

  openMobileDrawer() {
    // Cleanly close any open mobile navigation or menus first
    if (typeof window.closeAllMobileOverlays === 'function') {
      window.closeAllMobileOverlays({ keepSidePanel: true });
    } else {
      const mainNav = document.getElementById('mainNavContainer');
      const mobBackdrop = document.getElementById('mobileNavBackdrop');
      if (mainNav) mainNav.classList.remove('open');
      if (mobBackdrop) {
        mobBackdrop.classList.remove('active');
        mobBackdrop.style.display = 'none';
        mobBackdrop.style.opacity = '0';
        mobBackdrop.style.pointerEvents = 'none';
      }
      document.body.classList.remove('mobile-nav-open');
      document.documentElement.classList.remove('mobile-nav-open');
    }

    if (this.panel) {
      this.panel.classList.add('is-open', 'mobile-drawer-open', 'is-mobile-open');
      this.panel.style.visibility = 'visible';
      this.panel.style.pointerEvents = 'auto';
    }

    if (this.settingSize && window.shipCropApp) {
      const activePlat = window.shipCropApp.selectedPlatformId || localStorage.getItem('shipcrop_active_platform');
      if (activePlat === 'healthmug') {
        this.settingSize.value = '115x163';
      } else if (activePlat === 'flipkart') {
        this.settingSize.value = '3x5';
      } else if (activePlat === 'amazon') {
        this.settingSize.value = '4x6';
      } else if (activePlat === 'meesho') {
        this.settingSize.value = 'auto';
      }
    }
    if (this.backdrop) {
      this.backdrop.classList.add('active', 'is-active');
      this.backdrop.style.display = 'block';
      this.backdrop.style.opacity = '1';
      this.backdrop.style.pointerEvents = 'auto';
    }
    document.body.classList.add('panel-drawer-open');
    document.documentElement.classList.add('panel-drawer-open');
  }

  closeMobileDrawer() {
    if (this.panel) {
      this.panel.classList.remove('is-open', 'mobile-drawer-open', 'is-mobile-open');
      this.panel.style.visibility = '';
      this.panel.style.pointerEvents = '';
    }
    if (this.backdrop) {
      this.backdrop.classList.remove('active', 'is-active');
      this.backdrop.style.display = 'none';
      this.backdrop.style.opacity = '0';
      this.backdrop.style.pointerEvents = 'none';
    }
    document.body.classList.remove('panel-drawer-open');
    document.documentElement.classList.remove('panel-drawer-open');
  }

  restoreState() {
    // 1. Collapsed state — the panel now starts OFF on desktop so the workspace
    // always gets the full width (it was squeezing the cropper on laptop/MacBook
    // screens). It opens only when the user clicks the floating
    // "Settings & Activity" button. (User requirement, 2026-12-08.)
    if (window.innerWidth > 1120) {
      this.setCollapsed(true);
    }

    // 2. Output size
    const savedSize = localStorage.getItem('shipcrop_panel_output_size');
    if (savedSize && this.settingSize) {
      this.settingSize.value = savedSize;
      this.applyOutputSize(savedSize);
    }

    // 3. High-DPI Rendering state
    const savedHighDpi = localStorage.getItem('shipcrop_opt_high_dpi') || localStorage.getItem('shipcrop_high_dpi');
    if (savedHighDpi !== null && this.switchHighDPI) {
      this.switchHighDPI.checked = (savedHighDpi === 'true');
    }

    // 4. Activity section collapsed state
    const activityCollapsed = localStorage.getItem('shipcrop_activity_collapsed');
    if (activityCollapsed === 'true' && this.sectionActivity) {
      this.sectionActivity.classList.add('is-collapsed');
    }

    // 5. Restore History
    try {
      const savedHistory = localStorage.getItem('shipcrop_panel_history');
      if (savedHistory) {
        this.historyList = JSON.parse(savedHistory) || [];
      }
    } catch (e) {
      this.historyList = [];
    }

    // 6. Restore Generated files list metadata (pruning any older than 30 minutes)
    try {
      const savedGen = localStorage.getItem('shipcrop_panel_generated_meta');
      if (savedGen) {
        const list = JSON.parse(savedGen) || [];
        const now = Date.now();
        const MAX_AGE = 30 * 60 * 1000; // 30 minutes in milliseconds
        list.forEach(item => {
          const itemAge = now - (item.createdAt || now);
          if (itemAge < MAX_AGE) {
            this.generatedFiles.set(item.id, item);
          }
        });
      }
    } catch (e) {}

    // 7. Render Unified Activity
    this.renderActivity();
  }

  /* ==========================================================================
     UNIFIED PDF ACTIVITY (GENERATED FILES + PROCESSING HISTORY)
     ========================================================================== */
  toggleActivityCollapse() {
    if (!this.sectionActivity) return;
    const isCollapsed = this.sectionActivity.classList.toggle('is-collapsed');
    localStorage.setItem('shipcrop_activity_collapsed', isCollapsed ? 'true' : 'false');
    if (this.btnToggleActivity) {
      this.btnToggleActivity.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    }
  }

  // "Saved" pill (Sayyan, 2027-01-01): koi bhi setting badle to header
  // mein chhota sa Saved dikhta hai, taaki pata chale setting save ho gayi.
  initSavedPill() {
    if (!this.panel) return;
    const actions = this.panel.querySelector('.panel-header-actions');
    if (!actions || actions.querySelector('.panel-saved-pill')) return;
    const pill = document.createElement('span');
    pill.className = 'panel-saved-pill';
    pill.setAttribute('aria-live', 'polite');
    pill.textContent = '✓ Saved';
    actions.insertBefore(pill, actions.firstChild);
    let hideTimer = null;
    this.panel.addEventListener('change', (e) => {
      if (!e.target.matches('input[type="checkbox"], input[type="radio"], select')) return;
      pill.classList.add('is-visible');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => pill.classList.remove('is-visible'), 1600);
    });
  }

  clearAllActivity() {
    const totalCount = this.generatedFiles.size + this.historyList.length;
    if (totalCount === 0) return;

    const confirmed = window.confirm(
      'Are you sure you want to clear your PDF Activity? This will remove generated files and processing history. Your original uploaded files will not be deleted.'
    );
    if (!confirmed) return;

    // 1. Revoke object URLs and release memory
    for (const [fileId, item] of this.generatedFiles.entries()) {
      if (item && item.url) {
        try {
          URL.revokeObjectURL(item.url);
        } catch (e) {}
      }
      item.blob = null;
      item.pagesData = null;
    }
    this.generatedFiles.clear();

    // 2. Clear history
    this.historyList = [];

    // 3. Clear localStorage
    try {
      localStorage.removeItem('shipcrop_panel_generated_meta');
      localStorage.removeItem('shipcrop_panel_history');
    } catch (e) {}

    // 4. Update UI
    this.renderActivity();
  }

  renderActivity() {
    const files = Array.from(this.generatedFiles.values()).reverse();
    const history = this.historyList || [];
    const totalCount = files.length + history.length;

    if (this.activityCount) this.activityCount.textContent = totalCount;
    if (this.floatBadge) {
      this.floatBadge.textContent = files.length;
      this.floatBadge.classList.toggle('hidden', files.length === 0);
    }

    // Compatibility count badges
    if (this.generatedCount) this.generatedCount.textContent = files.length;
    if (this.historyCount) this.historyCount.textContent = history.length;

    if (this.btnClearActivity) {
      this.btnClearActivity.disabled = (totalCount === 0);
    }

    if (!this.activityList) return;

    if (totalCount === 0) {
      this.activityList.innerHTML = `
        <div class="panel-empty-state" id="panelActivityEmpty">
          <div class="empty-icon-subtle">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
            </svg>
          </div>
          <p class="empty-title">No PDF activity yet</p>
          <span class="empty-desc">Cropped labels and batch processing history will appear here for instant download and review.</span>
        </div>
      `;
      return;
    }

    let html = '';

    // 1. Render Generated Files section
    if (files.length > 0) {
      if (history.length > 0) {
        html += `<div class="activity-subhead">Generated PDF Files (${files.length})</div>`;
      }
      files.forEach(it => {
        html += `
          <div class="activity-card-file" id="file_card_${it.id}">
            <div class="activity-file-header">
              <span class="activity-pdf-pill">PDF</span>
              <span class="activity-file-title" title="${this.escapeHtml(it.name)}">${this.escapeHtml(it.name)}</span>
            </div>
            <div class="activity-file-meta">
              <span>${it.count} Label${it.count > 1 ? 's' : ''}</span>
              <span>&bull;</span>
              <span>${this.escapeHtml(it.size || 'Ready')}</span>
              <span>&bull;</span>
              <span>${this.escapeHtml(it.timestamp || '')}</span>
            </div>
            <div class="activity-file-actions">
              <button type="button" class="btn-activity-download" onclick="window.sidePanel.downloadFile('${it.id}')" title="Download PDF">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                <span>Download</span>
              </button>
              <button type="button" class="btn-activity-open" onclick="window.sidePanel.openFilePreview('${it.id}')" title="Preview PDF">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z"></path></svg>
                <span>Preview</span>
              </button>
              <button type="button" class="btn-activity-delete" onclick="window.sidePanel.removeGeneratedFile('${it.id}')" title="Delete file" aria-label="Delete file">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
              </button>
            </div>
          </div>
        `;
      });
    }

    // 2. Render Processing History section
    if (history.length > 0) {
      if (files.length > 0) {
        html += `<div class="activity-subhead" style="margin-top: 6px;">Recent Activity (${history.length})</div>`;
      }
      history.slice(0, 15).forEach(item => {
        html += `
          <div class="activity-row-log">
            <div class="activity-log-info">
              <span class="activity-log-title" title="${this.escapeHtml(item.name)}">${this.escapeHtml(item.name)}</span>
              <span class="activity-log-sub">${this.escapeHtml(item.platform || 'Batch')} &bull; ${item.count} label${item.count > 1 ? 's' : ''} &bull; ${this.escapeHtml(item.timestamp || '')}</span>
            </div>
            <span class="activity-status-tag">${this.escapeHtml(item.status || 'Ready')}</span>
          </div>
        `;
      });
    }

    this.activityList.innerHTML = html;
  }

  // Backwards compatibility wrappers
  renderGeneratedFiles() {
    this.renderActivity();
  }

  renderHistory() {
    this.renderActivity();
  }

  clearAllGeneratedFiles() {
    this.clearAllActivity();
  }

  async registerReadyBatch({ name, count, pagesData }) {
    const fileId = `batch_${Date.now()}`;
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const createdAt = Date.now();
    const item = {
      id: fileId,
      name: name || 'Cropped_Labels.pdf',
      size: 'Processing...',
      count: count || 1,
      timestamp,
      createdAt,
      pagesData: pagesData ? pagesData.slice(0) : null,
      blob: null,
      url: null
    };

    // Prepend to files map
    this.generatedFiles.set(fileId, item);
    this.renderActivity();

    // Background generation so download & preview are instant
    try {
      if (window.pdfEngine && pagesData && pagesData.length > 0) {
        const croppedBytes = await window.pdfEngine.cropAndMergeLossless(pagesData);
        const blob = new Blob([croppedBytes], { type: 'application/pdf' });
        item.blob = blob;
        item.url = URL.createObjectURL(blob);
        item.size = this.formatBytes(blob.size);
        this.saveGeneratedFilesMeta();
        this.renderActivity();
      }
    } catch (err) {
      console.warn('Batch generation background notice:', err);
      item.size = 'Ready';
      this.renderActivity();
    }
  }

  addGeneratedFile({ id, name, size, count, blob, url }) {
    const fileId = id || `pdf_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const formattedSize = this.formatBytes(size || (blob ? blob.size : 0));

    const createdAt = Date.now();
    const item = {
      id: fileId,
      name: name || 'Cropped_Labels.pdf',
      size: formattedSize,
      rawBytesSize: blob ? blob.size : 0,
      count: count || 1,
      timestamp,
      createdAt,
      blob,
      url: url || (blob ? URL.createObjectURL(blob) : null)
    };

    this.generatedFiles.set(fileId, item);
    this.saveGeneratedFilesMeta();

    // Also add to processing history
    this.addHistoryEntry({
      name: item.name,
      platform: 'Thermal 4x6',
      count: item.count,
      status: 'Ready'
    });

    this.renderActivity();
  }

  saveGeneratedFilesMeta() {
    const list = Array.from(this.generatedFiles.values()).map(it => ({
      id: it.id,
      name: it.name,
      size: it.size,
      count: it.count,
      timestamp: it.timestamp,
      createdAt: it.createdAt || Date.now(),
      url: it.url
    }));
    try {
      localStorage.setItem('shipcrop_panel_generated_meta', JSON.stringify(list.slice(0, 20)));
    } catch(e) {}
  }

  async downloadFile(fileId) {
    const file = this.generatedFiles.get(fileId);
    if (!file) return;

    if (file.url) {
      this._triggerDownload(file.url, file.name);
      return;
    }

    if (file.blob) {
      const url = URL.createObjectURL(file.blob);
      this._triggerDownload(url, file.name);
      URL.revokeObjectURL(url);
      return;
    }

    // If still pending, generate now
    if (file.pagesData && window.pdfEngine) {
      try {
        const croppedBytes = await window.pdfEngine.cropAndMergeLossless(file.pagesData);
        const blob = new Blob([croppedBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        file.blob = blob;
        file.url = url;
        file.size = this.formatBytes(blob.size);
        this.renderActivity();
        this._triggerDownload(url, file.name);
      } catch (err) {
        alert('Could not download file: ' + err.message);
      }
    }
  }

  _triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  async openFilePreview(fileId) {
    const file = this.generatedFiles.get(fileId);
    if (!file) return;

    this.currentModalFile = file;
    if (this.modalTitle) {
      this.modalTitle.textContent = `${file.name} (${file.count} Label${file.count > 1 ? 's' : ''})`;
    }

    if (this.modal) this.modal.classList.remove('hidden');

    try {
      let arrayBuffer = null;
      if (file.blob) {
        arrayBuffer = await file.blob.arrayBuffer();
      } else if (file.url) {
        const resp = await fetch(file.url);
        arrayBuffer = await resp.arrayBuffer();
      } else if (file.pagesData && window.pdfEngine) {
        const croppedBytes = await window.pdfEngine.cropAndMergeLossless(file.pagesData);
        const blob = new Blob([croppedBytes], { type: 'application/pdf' });
        file.blob = blob;
        file.url = URL.createObjectURL(blob);
        file.size = this.formatBytes(blob.size);
        arrayBuffer = await blob.arrayBuffer();
        this.renderActivity();
      }

      if (arrayBuffer && window.pdfjsLib && this.modalCanvas) {
        const pdfDoc = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        const page = await pdfDoc.getPage(1);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = this.modalCanvas;
        const ctx = canvas.getContext('2d');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
      }
    } catch (err) {
      console.error('Error rendering preview modal:', err);
    }
  }

  removeGeneratedFile(fileId) {
    const file = this.generatedFiles.get(fileId);
    if (file && file.url && file.blob) {
      try { URL.revokeObjectURL(file.url); } catch(e) {}
    }
    this.generatedFiles.delete(fileId);
    this.saveGeneratedFilesMeta();
    this.renderActivity();
  }

  startAutoCleanupTimer() {
    if (this.autoCleanupInterval) clearInterval(this.autoCleanupInterval);
    this.autoCleanupInterval = setInterval(() => {
      this.cleanupExpiredFiles();
    }, 60000); // Check every minute
  }

  cleanupExpiredFiles() {
    const now = Date.now();
    const MAX_AGE = 30 * 60 * 1000; // 30 minutes in milliseconds
    let removedAny = false;

    for (const [fileId, item] of this.generatedFiles.entries()) {
      const createdAt = item.createdAt || now;
      if (now - createdAt >= MAX_AGE) {
        if (item.url) {
          try { URL.revokeObjectURL(item.url); } catch (e) {}
        }
        item.blob = null;
        item.pagesData = null;
        this.generatedFiles.delete(fileId);
        removedAny = true;
      }
    }

    if (removedAny) {
      this.saveGeneratedFilesMeta();
      this.renderActivity();
    }
  }

  /* ==========================================================================
     PROCESSING HISTORY LOGGING
     ========================================================================== */
  addHistoryEntry({ name, platform, count, status }) {
    const entry = {
      id: `hist_${Date.now()}`,
      name: name || 'Batch PDF',
      platform: platform || 'Shipping Label',
      count: count || 1,
      status: status || 'Ready',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    this.historyList.unshift(entry);
    if (this.historyList.length > 25) {
      this.historyList = this.historyList.slice(0, 25);
    }

    try {
      localStorage.setItem('shipcrop_panel_history', JSON.stringify(this.historyList));
    } catch(e) {}

    this.renderActivity();
  }

  closePreviewModal() {
    if (this.modal) this.modal.classList.add('hidden');
    this.currentModalFile = null;
  }

  /* ==========================================================================
     HOOK INTO SHIPCROP CORE CONTROLLER
     ========================================================================== */
  hookIntoShipCropApp() {
    const checkApp = setInterval(() => {
      if (window.shipCropApp) {
        clearInterval(checkApp);
        this._patchShipCropApp(window.shipCropApp);
      }
    }, 200);
  }

  _patchShipCropApp(app) {
    // 1. NOTE (2026-12-09): downloadCroppedPDF ko ab override NAHI karte.
    // Purana override hamesha saare pages ko ek merged PDF bana deta tha —
    // usi wajah se "Merge Multiple Files OFF" kabhi kaam nahi karta tha
    // (app.js ka asal ZIP branch chal hi nahi pata tha). Ab app.js khud
    // download ke baad window.sidePanel.addGeneratedFile() se Activity
    // mein register karta hai; download ka pura control app.js ke paas hai.

    // 2. Intercept page selection / rotation to sync rotation buttons
    const originalLoadPage = app.loadCurrentPageIntoUI ? app.loadCurrentPageIntoUI.bind(app) : null;
    if (originalLoadPage) {
      app.loadCurrentPageIntoUI = async () => {
        await originalLoadPage();
        const p = app.pagesData[app.currentPageIndex];
        if (p) {
          const rot = p.rotation || 0;
          this.updateActiveRotationBtn(rot);
        }
      };
    }

    // 3. Intercept showPreview to register activity right on upload
    const originalShowPreview = app.showPreview ? app.showPreview.bind(app) : null;
    if (originalShowPreview) {
      app.showPreview = (isRestore) => {
        originalShowPreview(isRestore);

        if (app.pagesData && app.pagesData.length > 0) {
          const curPlat = app.pagesData[0]?.platform?.name || 'Shipping Label';
          const cleanPlat = curPlat.replace(/[^a-zA-Z0-9]/g, '_');
          const filename = app.currentFile?.name || `ShipCrop_${cleanPlat}_Labels.pdf`;

          this.addHistoryEntry({
            name: filename,
            platform: curPlat,
            count: app.pageCount,
            status: 'Ready'
          });

          this.registerReadyBatch({
            name: `ShipCrop_${cleanPlat}_Labels.pdf`,
            count: app.pageCount,
            pagesData: app.pagesData
          });
        }
      };
    }

    // 4. Intercept platform selection to sync output size dropdown
    const originalSelectPlatform = app.selectPlatform ? app.selectPlatform.bind(app) : null;
    if (originalSelectPlatform) {
      app.selectPlatform = (platformId, shouldReset = true) => {
        originalSelectPlatform(platformId, shouldReset);
        if (this.settingSize) {
          if (platformId === "flipkart") {
            this.settingSize.value = "3x5";
            this.applyOutputSize("3x5");
          } else if (platformId === "amazon") {
            this.settingSize.value = "4x6";
            this.applyOutputSize("4x6");
          } else if (platformId === "healthmug") {
            this.settingSize.value = "115x163";
            this.applyOutputSize("115x163");
          } else if (platformId === "meesho") {
            this.settingSize.value = "auto";
            this.applyOutputSize("auto");
          }
        }
      };
    }
  }

  formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 KB';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  initMobileChipsAndNav() {
    const chipCourier = document.getElementById('chipSortCourier');
    const chipProduct = document.getElementById('chipSortProduct');
    const chipMerge = document.getElementById('chipMergeFiles');

    const updateChip = (chip, isChecked) => {
      if (!chip) return;
      chip.classList.toggle('active', isChecked);
      chip.setAttribute('aria-pressed', isChecked ? 'true' : 'false');
    };

    const bindChip = (chip, storageKey, checkboxId, defaultVal, onChange) => {
      if (!chip) return;
      const chk = document.getElementById(checkboxId);
      const saved = localStorage.getItem(storageKey);
      const initialVal = (saved !== null) ? (saved === 'true') : defaultVal;
      
      updateChip(chip, initialVal);
      if (chk) chk.checked = initialVal;

      chip.addEventListener('click', (e) => {
        e.preventDefault();
        const current = chip.classList.contains('active');
        const newVal = !current;
        updateChip(chip, newVal);
        localStorage.setItem(storageKey, newVal ? 'true' : 'false');
        if (chk) {
          chk.checked = newVal;
          chk.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (typeof onChange === 'function') onChange(newVal);
      });

      if (chk) {
        chk.addEventListener('change', () => {
          updateChip(chip, chk.checked);
        });
      }
    };

    bindChip(chipCourier, 'shipcrop_opt_sort_courier', 'optSortCourier', true, () => {
      if (window.shipCropApp && typeof window.shipCropApp.reSortPages === 'function') {
        window.shipCropApp.reSortPages();
      }
    });

    bindChip(chipProduct, 'shipcrop_opt_sort_product', 'optSortProduct', false, () => {
      if (window.shipCropApp && typeof window.shipCropApp.reSortPages === 'function') {
        window.shipCropApp.reSortPages();
      }
    });

    bindChip(chipMerge, 'shipcrop_opt_merge_files', 'optMergeFiles', true);

    // Mobile Bottom Nav Hooks
    const btnNavTools = document.getElementById('mobNavTools') || document.getElementById('mobNavFiles');
    if (btnNavTools) {
      btnNavTools.addEventListener('click', (e) => {
        if (!btnNavTools.getAttribute('href')) {
          e.preventDefault();
          const toolsTrigger = document.getElementById('navToolsDropdown');
          if (toolsTrigger) {
            toolsTrigger.click();
          } else {
            window.location.href = 'tools.html';
          }
        }
      });
    }

    const btnNavSettings = document.getElementById('mobNavSettings');
    if (btnNavSettings) {
      btnNavSettings.addEventListener('click', (e) => {
        e.preventDefault();
        this.openMobileDrawer();
      });
    }

    // Auto-open settings drawer if URL requests it
    if (window.location.search.includes('drawer=settings') || window.location.hash === '#settings') {
      setTimeout(() => {
        this.openMobileDrawer();
      }, 250);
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
}

// Global initialization
document.addEventListener('DOMContentLoaded', () => {
  window.sidePanel = new ShipCropSidePanel();
  window.ShipCropSidePanelInstance = window.sidePanel;
});

