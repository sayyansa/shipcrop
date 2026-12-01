/**
 * ShipCrop Tracking Center - Main UI Controller
 * Manages state, interactions, desktop table, mobile cards, search/filter,
 * PDF preview modal, manual correction modal, and clipboard actions.
 */

(function () {
  'use strict';

  class TrackingApp {
    constructor() {
      this.service = window.trackingService;
      this.extractor = window.ShipCropTrackingExtractor;

      // State
      this.selectedCourier = 'Shipmozo'; // Dedicated courier: Shipmozo
      this.searchQuery = '';
      this.filterStatus = 'all';
      this.filterCourier = 'all';
      this.currentPage = 1;
      const savedPageSize = parseInt(localStorage.getItem('shipcrop_tracking_items_per_page'), 10);
      this.itemsPerPage = [10, 20, 50, 100, 200].includes(savedPageSize) ? savedPageSize : 200;
      this.currentShipments = [];
      this.editingShipmentId = null;
      this.selectedShipmentIds = new Set();

      // PDF Preview State
      this.previewPdfDoc = null;
      this.previewCurrentPage = 1;
      this.previewTotalPages = 1;
      this.previewZoom = 1.0;
      this.previewBlob = null;
      this.previewFileName = 'label.pdf';

      this.initDOM();
      this.bindEvents();
      this.loadShipments();
    }

    initDOM() {
      // Sidebar elements
      this.sidebar = document.getElementById('trackingSidebar');
      this.sidebarBackdrop = document.getElementById('sidebarBackdrop');
      this.btnToggleSidebarDesktop = document.getElementById('btnToggleSidebarDesktop');
      this.btnCloseSidebarMobile = document.getElementById('btnCloseSidebarMobile');
      this.btnHamburger = document.getElementById('btnHamburger');

      // Courier selection
      this.courierPills = document.querySelectorAll('.tc-courier-pill-btn');
      this.badgeTotalShipmentsNav = document.getElementById('badgeTotalShipmentsNav');

      // Upload elements
      this.dropzone = document.getElementById('pdfDropzone');
      this.fileInput = document.getElementById('pdfFileInput');
      this.btnBrowse = document.getElementById('btnBrowseFiles');
      this.progressWrap = document.getElementById('uploadProgressWrap');
      this.progressBarFill = document.getElementById('progressBarFill');
      this.progressText = document.getElementById('progressText');
      this.progressPercent = document.getElementById('progressPercent');

      // Compact Status Dashboard
      this.compactStatusDashboard = document.getElementById('compactStatusDashboard');

      // Selection & Batch Action Bar
      this.selectAllCheckbox = document.getElementById('selectAllCheckbox');
      this.selectionBar = document.getElementById('selectionBar');
      this.selectionCountText = document.getElementById('selectionCountText');
      this.btnSelectedCount = document.getElementById('btnSelectedCount');
      this.btnDownloadSelected = document.getElementById('btnDownloadSelected');
      this.btnDeselectAll = document.getElementById('btnDeselectAll');

      // Toolbar & Filters
      this.searchInput = document.getElementById('tableSearchInput');
      this.statusFilterSelect = document.getElementById('statusFilterSelect');
      this.courierFilterSelect = document.getElementById('courierFilterSelect');
      this.btnExportCSV = document.getElementById('btnExportCSV');
      this.btnClearAll = document.getElementById('btnClearAll');
      this.btnSyncLive = document.getElementById('btnSyncLive');

      // Live Sync Banner
      this.liveSyncBanner = document.getElementById('liveSyncBanner');
      this.liveSyncStatusText = document.getElementById('liveSyncStatusText');
      this.liveSyncProgressFill = document.getElementById('liveSyncProgressFill');

      // Table & Mobile Cards
      this.tableResponsive = document.getElementById('tableResponsive');
      this.tableBody = document.getElementById('shipmentsTableBody');
      this.mobileCardsList = document.getElementById('mobileCardsList');
      this.emptyState = document.getElementById('emptyState');
      this.paginationInfo = document.getElementById('paginationInfo');
      this.btnPrevPage = document.getElementById('btnPrevPage');
      this.btnNextPage = document.getElementById('btnNextPage');
      this.paginationControls = document.getElementById('paginationControls');
      this.pageSizeSelect = document.getElementById('pageSizeSelect');

      // Edit Modal elements
      this.modalEdit = document.getElementById('modalEditShipment');
      this.btnModalEditClose = document.getElementById('btnModalEditClose');
      this.btnModalEditCancel = document.getElementById('btnModalEditCancel');
      this.btnModalEditSave = document.getElementById('btnModalEditSave');
      this.editInputAwb = document.getElementById('editInputAwb');
      this.editInputOrderId = document.getElementById('editInputOrderId');
      this.editSelectCourier = document.getElementById('editSelectCourier');
      this.editSelectPartnerCourier = document.getElementById('editSelectPartnerCourier');
      this.editSelectStatus = document.getElementById('editSelectStatus');

      // PDF Preview Modal elements
      this.modalPreview = document.getElementById('modalPdfPreview');
      this.btnModalPreviewClose = document.getElementById('btnModalPreviewClose');
      this.previewCanvas = document.getElementById('previewCanvas');
      this.previewPageIndicator = document.getElementById('previewPageIndicator');
      this.btnPrevPreviewPage = document.getElementById('btnPrevPreviewPage');
      this.btnNextPreviewPage = document.getElementById('btnNextPreviewPage');
      this.btnZoomInPreview = document.getElementById('btnZoomInPreview');
      this.btnZoomOutPreview = document.getElementById('btnZoomOutPreview');
      this.btnDownloadPreviewPdf = document.getElementById('btnDownloadPreviewPdf');

      // Live Tracking Timeline Modal elements
      this.modalTracking = document.getElementById('modalTrackingTimeline');
      this.btnModalTrackingClose = document.getElementById('btnModalTrackingClose');
      this.btnModalTrackingCloseBottom = document.getElementById('btnModalTrackingCloseBottom');
      this.trackModalCourier = document.getElementById('trackModalCourier');
      this.trackModalAwb = document.getElementById('trackModalAwb');
      this.btnTrackModalCopyAwb = document.getElementById('btnTrackModalCopyAwb');
      this.trackModalStatusBadge = document.getElementById('trackModalStatusBadge');
      this.trackModalOrderId = document.getElementById('trackModalOrderId');
      this.trackModalLatestDate = document.getElementById('trackModalLatestDate');
      this.btnTrackModalCarrierLink = document.getElementById('btnTrackModalCarrierLink');
      this.btnTrackModalCarrierLabel = document.getElementById('btnTrackModalCarrierLabel');
      this.btnTrackModalMozoLink = document.getElementById('btnTrackModalMozoLink');
      this.trackModalScansCount = document.getElementById('trackModalScansCount');
      this.trackModalTimelineContainer = document.getElementById('trackModalTimelineContainer');

      // Toast Container
      this.toastContainer = document.getElementById('tcToastContainer');
    }

    bindEvents() {
      // 1. Sidebar Toggle
      if (this.btnToggleSidebarDesktop) {
        this.btnToggleSidebarDesktop.addEventListener('click', () => {
          this.sidebar.classList.toggle('collapsed');
        });
      }

      if (this.btnHamburger) {
        this.btnHamburger.addEventListener('click', () => {
          this.sidebar.classList.add('mobile-open');
          this.sidebarBackdrop.classList.add('active');
        });
      }

      const closeMobileDrawer = () => {
        this.sidebar.classList.remove('mobile-open');
        this.sidebarBackdrop.classList.remove('active');
      };

      if (this.btnCloseSidebarMobile) {
        this.btnCloseSidebarMobile.addEventListener('click', closeMobileDrawer);
      }
      if (this.sidebarBackdrop) {
        this.sidebarBackdrop.addEventListener('click', closeMobileDrawer);
      }

      // 2. Courier Selection (Strictly Manual)
      this.courierPills.forEach(pill => {
        pill.addEventListener('click', () => {
          const courier = pill.getAttribute('data-courier');
          this.setCourier(courier);
        });
      });

      // 3. File Upload / Dropzone
      if (this.btnBrowse && this.fileInput) {
        this.btnBrowse.addEventListener('click', (e) => {
          e.stopPropagation();
          this.fileInput.click();
        });
      }

      if (this.dropzone && this.fileInput) {
        this.dropzone.addEventListener('click', () => this.fileInput.click());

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
          if (e.dataTransfer.files && e.dataTransfer.files.length) {
            this.handleUploadedFiles(e.dataTransfer.files);
          }
        });

        this.fileInput.addEventListener('change', () => {
          if (this.fileInput.files && this.fileInput.files.length) {
            this.handleUploadedFiles(this.fileInput.files);
            this.fileInput.value = ''; // Reset input
          }
        });
      }

      // 4. Search & Filters
      if (this.searchInput) {
        this.searchInput.addEventListener('input', (e) => {
          this.searchQuery = e.target.value.toLowerCase().trim();
          this.currentPage = 1;
          this.render();
        });
      }

      if (this.statusFilterSelect) {
        this.statusFilterSelect.addEventListener('change', (e) => {
          this.filterStatus = e.target.value;
          this.currentPage = 1;
          this.render();
        });
      }

      if (this.courierFilterSelect) {
        this.courierFilterSelect.addEventListener('change', (e) => {
          this.filterCourier = e.target.value;
          this.currentPage = 1;
          this.render();
        });
      }

      // 6. Selection & Batch Actions
      if (this.selectAllCheckbox) {
        this.selectAllCheckbox.addEventListener('change', (e) => {
          const filtered = this.getFilteredShipments();
          if (e.target.checked) {
            filtered.forEach(s => this.selectedShipmentIds.add(s.id));
          } else {
            this.selectedShipmentIds.clear();
          }
          this.updateSelectionUI();
          this.renderSelectionChecks();
        });
      }

      if (this.btnDeselectAll) {
        this.btnDeselectAll.addEventListener('click', () => {
          this.selectedShipmentIds.clear();
          this.updateSelectionUI();
          this.renderSelectionChecks();
        });
      }

      if (this.btnDownloadSelected) {
        this.btnDownloadSelected.addEventListener('click', () => {
          this.downloadSelectedPDFs();
        });
      }

      // 7. Pagination
      if (this.btnPrevPage) {
        this.btnPrevPage.addEventListener('click', () => {
          if (this.currentPage > 1) {
            this.currentPage--;
            this.render();
          }
        });
      }

      if (this.btnNextPage) {
        this.btnNextPage.addEventListener('click', () => {
          const filtered = this.getFilteredShipments();
          const totalPages = Math.ceil(filtered.length / this.itemsPerPage);
          if (this.currentPage < totalPages) {
            this.currentPage++;
            this.render();
          }
        });
      }

      if (this.pageSizeSelect) {
        this.pageSizeSelect.value = String(this.itemsPerPage);
        this.pageSizeSelect.addEventListener('change', (e) => {
          const newSize = parseInt(e.target.value, 10);
          if (!isNaN(newSize) && newSize > 0) {
            this.itemsPerPage = newSize;
            this.currentPage = 1;
            try {
              localStorage.setItem('shipcrop_tracking_items_per_page', String(newSize));
            } catch (err) {}
            this.render();
          }
        });
      }

      // 7. Actions: Live Sync, CSV Export & Clear All
      if (this.btnSyncLive) {
        this.btnSyncLive.addEventListener('click', () => {
          this.syncAllLiveStatuses(true);
        });
      }

      if (this.btnExportCSV) {
        this.btnExportCSV.addEventListener('click', () => {
          const list = this.getFilteredShipments();
          if (!list.length) {
            this.showToast('No shipments to export', 'info');
            return;
          }
          this.service.exportCSV(list);
          this.showToast(`Exported ${list.length} shipments to CSV`, 'success');
        });
      }

      if (this.btnClearAll) {
        this.btnClearAll.addEventListener('click', async () => {
          if (this.currentShipments.length === 0) return;
          if (confirm('Are you sure you want to delete all shipments from the Tracking Center?')) {
            await this.service.clearAll();
            await this.loadShipments();
            this.showToast('All tracking records cleared', 'info');
          }
        });
      }

      // 8. Edit Modal
      if (this.btnModalEditClose) this.btnModalEditClose.addEventListener('click', () => this.closeEditModal());
      if (this.btnModalEditCancel) this.btnModalEditCancel.addEventListener('click', () => this.closeEditModal());
      if (this.btnModalEditSave) this.btnModalEditSave.addEventListener('click', () => this.saveEditModal());

      // 9. PDF Preview Modal Controls
      if (this.btnModalPreviewClose) this.btnModalPreviewClose.addEventListener('click', () => this.closePreviewModal());
      if (this.btnPrevPreviewPage) {
        this.btnPrevPreviewPage.addEventListener('click', () => {
          if (this.previewCurrentPage > 1) {
            this.previewCurrentPage--;
            this.renderPreviewPage();
          }
        });
      }
      if (this.btnNextPreviewPage) {
        this.btnNextPreviewPage.addEventListener('click', () => {
          if (this.previewCurrentPage < this.previewTotalPages) {
            this.previewCurrentPage++;
            this.renderPreviewPage();
          }
        });
      }
      if (this.btnZoomInPreview) {
        this.btnZoomInPreview.addEventListener('click', () => {
          this.previewZoom = Math.min(2.5, this.previewZoom + 0.25);
          this.renderPreviewPage();
        });
      }
      if (this.btnZoomOutPreview) {
        this.btnZoomOutPreview.addEventListener('click', () => {
          this.previewZoom = Math.max(0.5, this.previewZoom - 0.25);
          this.renderPreviewPage();
        });
      }
      if (this.btnDownloadPreviewPdf) {
        this.btnDownloadPreviewPdf.addEventListener('click', () => {
          if (this.previewBlob) {
            this.downloadBlob(this.previewBlob, this.previewFileName);
          }
        });
      }

      // 10. Live Tracking Timeline Modal Controls
      if (this.btnModalTrackingClose) {
        this.btnModalTrackingClose.addEventListener('click', () => this.closeTrackingModal());
      }
      if (this.btnModalTrackingCloseBottom) {
        this.btnModalTrackingCloseBottom.addEventListener('click', () => this.closeTrackingModal());
      }
      if (this.btnTrackModalCopyAwb) {
        this.btnTrackModalCopyAwb.addEventListener('click', () => {
          if (this.activeTrackingAwb) {
            this.copyToClipboard(this.activeTrackingAwb, 'AWB copied to clipboard');
          }
        });
      }
      if (this.modalTracking) {
        this.modalTracking.addEventListener('click', (e) => {
          if (e.target === this.modalTracking) this.closeTrackingModal();
        });
      }

      // Close modal on Escape
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          this.closeEditModal();
          this.closePreviewModal();
          this.closeTrackingModal();
        }
      });
    }

    setCourier(courier) {
      this.selectedCourier = 'Shipmozo';
      this.courierPills.forEach(pill => {
        if (pill.getAttribute('data-courier') === this.selectedCourier) {
          pill.classList.add('active');
        } else {
          pill.classList.remove('active');
        }
      });
      this.showToast(`Active courier: ShipCrop`, 'info');
    }

    async loadShipments() {
      this.currentShipments = await this.service.getShipments();

      let migrated = false;
      for (const s of this.currentShipments) {
        // 1. Normalize any raw or unmapped status (e.g. REACHED_DESTINATION_HUB -> In Transit)
        const norm = this.service.normalizeStatus(s.status);
        if (s.status !== norm) {
          s.status = norm;
          migrated = true;
        }

        // 2. Strictly enforce Shipmozo tracking URL for all shipments
        const mozoUrl = this.service.getShipmozoTrackingUrl(s.awb);
        if (s.trackingUrl !== mozoUrl || s.carrierTrackingUrl !== mozoUrl || s.shipmozoTrackingUrl !== mozoUrl) {
          s.trackingUrl = mozoUrl;
          s.carrierTrackingUrl = mozoUrl;
          s.shipmozoTrackingUrl = mozoUrl;
          migrated = true;
        }

        // 3. Strictly sanitize 'Active' status (never show Active)
        if (!s.status || s.status.toLowerCase() === 'active') {
          s.status = 'Tracking Not Available';
          s.statusNote = 'Tracking Not Available - Click Open Tracking to check';
          s.isVerifiedLive = false;
          migrated = true;
        }
      }

      if (migrated) {
        await this.service.db.saveShipmentsBatch(this.currentShipments);
      }

      this.updateSummaryCounts();
      this.render();

      // Auto-sync unverified shipments on initial load or reload so proper status is displayed immediately
      const hasUnverified = this.currentShipments.some(s => s.awb && (!s.isVerifiedLive || s.status === 'Tracking Not Available'));
      if (hasUnverified && !this._isCurrentlySyncing) {
        setTimeout(() => {
          this.syncAllLiveStatuses(false);
        }, 800);
      }
    }

    /**
     * Handle multiple uploaded PDFs
     */
    async handleUploadedFiles(files) {
      const pdfFiles = Array.from(files).filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));

      if (pdfFiles.length === 0) {
        this.showToast('Please upload valid PDF files (.pdf)', 'error');
        return;
      }

      this.progressWrap.style.display = 'block';
      this.progressBarFill.style.width = '0%';
      this.progressText.textContent = `Processing 0 of ${pdfFiles.length} files...`;
      this.progressPercent.textContent = '0%';

      const allExtracted = [];
      let filesProcessed = 0;

      for (let i = 0; i < pdfFiles.length; i++) {
        const file = pdfFiles[i];
        this.progressText.textContent = `Processing file ${i + 1} of ${pdfFiles.length}: ${file.name}`;

        try {
          const shipments = await this.extractor.processPDFFile(file, this.selectedCourier, (pageProgress) => {
            const overallPercent = Math.round(((i + (pageProgress.currentPage / pageProgress.totalPages)) / pdfFiles.length) * 100);
            this.progressBarFill.style.width = `${overallPercent}%`;
            this.progressPercent.textContent = `${overallPercent}%`;
          });

          allExtracted.push(...shipments);
        } catch (err) {
          console.error('[TrackingApp] Error extracting PDF:', err);
          this.showToast(`Failed to parse ${file.name}: ${err.message}`, 'error');
        }

        filesProcessed++;
      }

      this.progressBarFill.style.width = '100%';
      this.progressPercent.textContent = '100%';
      this.progressText.textContent = `Saving ${allExtracted.length} extracted shipment record(s)...`;

      // Save extracted shipments with strict duplicate prevention
      const result = await this.service.addShipments(allExtracted);

      // If duplicate records were found, update any previously unverified duplicates with the new live data
      if (result.duplicates.length > 0) {
        const existingShipments = await this.service.getShipments();
        let updatedExisting = false;
        for (const ext of allExtracted) {
          if (!ext.awb) continue;
          const match = existingShipments.find(e => (e.awb || '').toLowerCase() === ext.awb.toLowerCase() || (ext.pdfName && e.pdfName === ext.pdfName && e.pdfPage === ext.pdfPage));
          if (match) {
            if (ext.awb && match.awb !== ext.awb) match.awb = ext.awb;
            if (ext.partnerCourier && match.partnerCourier !== ext.partnerCourier) match.partnerCourier = ext.partnerCourier;
            if (ext.orderId && match.orderId !== ext.orderId) match.orderId = ext.orderId;
            if (ext.pdfBlobId) match.pdfBlobId = ext.pdfBlobId;
            if (ext.pdfName) match.pdfName = ext.pdfName;
            if (ext.pdfPage) match.pdfPage = ext.pdfPage;
            match.updatedAt = new Date().toISOString();
            updatedExisting = true;
          }
        }
        if (updatedExisting) {
          await this.service.db.saveShipmentsBatch(existingShipments);
        }
      }

      setTimeout(() => {
        this.progressWrap.style.display = 'none';
      }, 500);

      await this.loadShipments();

      let msg = `Extracted ${result.added.length} shipment(s) with live verified status.`;
      if (result.duplicates.length > 0) {
        msg += ` (${result.duplicates.length} duplicate record(s) synced).`;
      }
      this.showToast(msg, 'success');

      // ALWAYS fetch/refresh live delivery statuses across shipments so proper live status is shown immediately
      setTimeout(() => {
        this.syncAllLiveStatuses(false);
      }, 300);
    }

    /**
     * Sync verified live statuses across all shipments
     */
    async syncAllLiveStatuses(userInitiated = false) {
      if (!this.currentShipments || this.currentShipments.length === 0) {
        if (userInitiated) this.showToast('No shipments available to sync', 'info');
        return;
      }

      if (this.btnSyncLive) {
        this.btnSyncLive.classList.add('loading');
        this.btnSyncLive.disabled = true;
      }

      if (this.liveSyncBanner) {
        this.liveSyncBanner.style.display = 'block';
        if (this.liveSyncStatusText) {
          this.liveSyncStatusText.textContent = `Connecting to courier live network for ${this.currentShipments.length} shipment(s)...`;
        }
        if (this.liveSyncProgressFill) {
          this.liveSyncProgressFill.style.width = '5%';
        }
      }

      this._isCurrentlySyncing = true;
      try {
        const result = await this.service.syncAllLiveStatuses((progress) => {
          if (this.liveSyncStatusText) {
            this.liveSyncStatusText.textContent = `Fetching live delivery status: ${progress.current} of ${progress.total} (${progress.percent}%)...`;
          }
          if (this.liveSyncProgressFill) {
            this.liveSyncProgressFill.style.width = `${progress.percent}%`;
          }
          // Incrementally update current shipments and counts in real-time
          this.updateSummaryCounts();
          this.render();
        });

        if (result && Array.isArray(result.shipments)) {
          this.currentShipments = result.shipments;
          this.updateSummaryCounts();
          this.render();
        }

        if (this.liveSyncProgressFill) {
          this.liveSyncProgressFill.style.width = '100%';
        }

        setTimeout(() => {
          if (this.liveSyncBanner) this.liveSyncBanner.style.display = 'none';
        }, 1200);

        if (userInitiated || result.updatedCount > 0) {
          this.showToast(`Updated ${result.updatedCount} shipment(s) with live verified delivery status`, 'success');
        }
      } catch (err) {
        console.error('[TrackingApp] Error during live status sync:', err);
        if (this.liveSyncBanner) this.liveSyncBanner.style.display = 'none';
        if (userInitiated) {
          this.showToast('Could not sync with courier network. Please verify connection.', 'error');
        }
      } finally {
        this._isCurrentlySyncing = false;
        if (this.btnSyncLive) {
          this.btnSyncLive.classList.remove('loading');
          this.btnSyncLive.disabled = false;
        }
      }
    }

    updateSummaryCounts() {
      this.renderCompactStatusDashboard();
    }

    /**
     * Render compact SaaS status dashboard chips with real-time counts
     * Shows zero when status has no shipments, preserves separate RTO In Transit vs RTO Delivered
     */
    renderCompactStatusDashboard() {
      if (!this.compactStatusDashboard) return;

      const summary = this.service.computeSummary(this.currentShipments);

      // Clean UX: If no shipments uploaded yet, hide the status chips completely
      if (!summary || summary.total === 0) {
        this.compactStatusDashboard.style.display = 'none';
        this.compactStatusDashboard.innerHTML = '';
        return;
      }
      this.compactStatusDashboard.style.display = '';

      // Logical status sequence according to specifications
      const statusOrder = [
        { label: 'All Shipments', shortLabel: 'All Shipments', filterKey: 'all', count: summary.total, dotClass: 'dot-all' },
        { label: 'Delivered', shortLabel: 'Delivered', filterKey: 'Delivered', count: summary.statuses['Delivered'] || 0, dotClass: 'dot-delivered' },
        { label: 'In Transit', shortLabel: 'In Transit', filterKey: 'In Transit', count: summary.statuses['In Transit'] || 0, dotClass: 'dot-intransit' },
        { label: 'Out for Delivery', shortLabel: 'Out for Delivery', filterKey: 'Out for Delivery', count: summary.statuses['Out for Delivery'] || 0, dotClass: 'dot-outfordelivery' },
        { label: 'Pending', shortLabel: 'Pending', filterKey: 'Pending', count: summary.statuses['Pending'] || 0, dotClass: 'dot-pending' },
        { label: 'Tracking Not Available', shortLabel: 'Unavailable', filterKey: 'Tracking Not Available', count: summary.statuses['Tracking Not Available'] || 0, dotClass: 'dot-unavailable' },
        { label: 'RTO In Transit', shortLabel: 'RTO In Transit', filterKey: 'RTO In Transit', count: summary.statuses['RTO In Transit'] || 0, dotClass: 'dot-rtotransit' },
        { label: 'RTO Delivered', shortLabel: 'RTO Delivered', filterKey: 'RTO Delivered', count: summary.statuses['RTO Delivered'] || 0, dotClass: 'dot-rtodelivered' },
        { label: 'NDR', shortLabel: 'NDR', filterKey: 'NDR', count: summary.statuses['NDR'] || 0, dotClass: 'dot-ndr' },
        { label: 'Undelivered', shortLabel: 'Undelivered', filterKey: 'Undelivered', count: summary.statuses['Undelivered'] || 0, dotClass: 'dot-undelivered' },
        { label: 'Cancelled', shortLabel: 'Cancelled', filterKey: 'Cancelled', count: summary.statuses['Cancelled'] || 0, dotClass: 'dot-cancelled' },
        { label: 'Lost', shortLabel: 'Lost', filterKey: 'Lost', count: summary.statuses['Lost'] || 0, dotClass: 'dot-lost' },
        { label: 'Other / Unknown', shortLabel: 'Other', filterKey: 'Other / Unknown', count: summary.statuses['Other / Unknown'] || 0, dotClass: 'dot-other' }
      ];

      // Dynamically include any additional courier statuses
      Object.keys(summary.statuses).forEach(st => {
        if (!statusOrder.some(s => s.filterKey.toLowerCase() === st.toLowerCase())) {
          statusOrder.push({
            label: st,
            shortLabel: st,
            filterKey: st,
            count: summary.statuses[st] || 0,
            dotClass: 'dot-other'
          });
        }
      });

      // Show All Shipments chip, and only show status chips that actually have count > 0!
      const activeStatuses = statusOrder.filter(item => item.filterKey === 'all' || item.count > 0);

      this.compactStatusDashboard.innerHTML = activeStatuses.map(item => {
        const isActive = this.filterStatus === item.filterKey || (this.filterStatus === 'all' && item.filterKey === 'all');
        const displayLabel = item.shortLabel || item.label;
        return `
          <button type="button" class="tc-compact-stat-chip tc-stat-box ${isActive ? 'active-filter' : ''}" data-filter="${this.escapeHtml(item.filterKey)}" title="Click to filter by ${this.escapeHtml(item.label)} (${item.count})">
            <div class="tc-stat-box-left">
              <span class="tc-stat-dot ${item.dotClass}"></span>
              <span class="tc-stat-box-title">${this.escapeHtml(displayLabel)}</span>
            </div>
            <span class="tc-stat-box-value ${item.count > 0 ? 'has-count' : ''}">${item.count}</span>
          </button>
        `;
      }).join('');

      // Chip click handlers
      this.compactStatusDashboard.querySelectorAll('.tc-compact-stat-chip').forEach(chip => {
        chip.addEventListener('click', () => {
          const filter = chip.getAttribute('data-filter');
          this.filterStatus = filter;
          if (this.statusFilterSelect) {
            this.statusFilterSelect.value = filter;
          }
          this.currentPage = 1;
          this.render();
        });
      });

      if (this.badgeTotalShipmentsNav) {
        this.badgeTotalShipmentsNav.textContent = summary.total;
      }
    }

    getFilteredShipments() {
      return this.currentShipments.filter(s => {
        // 1. Status Filter
        if (this.filterStatus !== 'all') {
          const norm = this.service.normalizeStatus(s.status);
          const filterNorm = this.service.normalizeStatus(this.filterStatus);
          if (norm.toLowerCase() !== filterNorm.toLowerCase()) return false;
        }

        // 2. Courier Filter
        if (this.filterCourier !== 'all') {
          const f = this.filterCourier.toLowerCase();
          const c = (s.courier || '').toLowerCase();
          const p = (s.partnerCourier || '').toLowerCase();
          if (c !== f && p !== f && !p.includes(f)) return false;
        }

        // 3. Search Query
        if (this.searchQuery) {
          const q = this.searchQuery;
          const matchAwb = (s.awb || '').toLowerCase().includes(q);
          const matchOrder = (s.orderId || '').toLowerCase().includes(q);
          const matchCourier = (s.courier || '').toLowerCase().includes(q) || (s.partnerCourier || '').toLowerCase().includes(q);
          const matchPdf = (s.pdfName || '').toLowerCase().includes(q);
          if (!matchAwb && !matchOrder && !matchCourier && !matchPdf) return false;
        }

        return true;
      });
    }

    render() {
      const shipmentsContainer = document.getElementById('shipmentsContainer');

      // Clean UX: When no shipments are uploaded at all, hide dashboard & table container completely
      if (this.currentShipments.length === 0) {
        if (this.compactStatusDashboard) {
          this.compactStatusDashboard.style.display = 'none';
          this.compactStatusDashboard.innerHTML = '';
        }
        if (shipmentsContainer) {
          shipmentsContainer.style.display = 'none';
        }
        return;
      }

      if (shipmentsContainer) {
        shipmentsContainer.style.display = '';
      }

      const filtered = this.getFilteredShipments();
      const totalCount = filtered.length;

      // Handle Filter Empty State (when user searches/filters but no matches)
      if (totalCount === 0) {
        this.tableBody.innerHTML = '';
        this.mobileCardsList.innerHTML = '';
        this.emptyState.style.display = 'block';
        this.paginationInfo.textContent = 'Showing 0 shipments';
        if (this.btnPrevPage) this.btnPrevPage.disabled = true;
        if (this.btnNextPage) this.btnNextPage.disabled = true;
        this.updateSelectionUI();
        return;
      }

      this.emptyState.style.display = 'none';

      // Pagination math
      const totalPages = Math.ceil(totalCount / this.itemsPerPage) || 1;
      if (this.currentPage > totalPages) this.currentPage = totalPages;
      const startIndex = (this.currentPage - 1) * this.itemsPerPage;
      const endIndex = Math.min(startIndex + this.itemsPerPage, totalCount);
      const pageItems = filtered.slice(startIndex, endIndex);

      this.paginationInfo.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalCount} shipments`;
      if (this.btnPrevPage) this.btnPrevPage.disabled = this.currentPage <= 1;
      if (this.btnNextPage) this.btnNextPage.disabled = this.currentPage >= totalPages;
      if (this.pageSizeSelect && this.pageSizeSelect.value !== String(this.itemsPerPage)) {
        this.pageSizeSelect.value = String(this.itemsPerPage);
      }

      // 1. Render Desktop Table Rows
      this.tableBody.innerHTML = pageItems.map(item => this.renderTableRow(item)).join('');

      // 2. Render Dedicated Mobile Cards
      this.mobileCardsList.innerHTML = pageItems.map(item => this.renderMobileCard(item)).join('');

      // Reset horizontal scroll so left-most columns are never cut off
      if (this.tableResponsive) {
        this.tableResponsive.scrollLeft = 0;
      }

      // Sync selection bar and checkbox states
      this.updateSelectionUI();

      // Bind dynamic row & card buttons
      this.bindDynamicRowActions();
    }

    renderTableRow(item) {
      const statusConfig = this.service.getStatusConfig(item.status);
      const effectiveCarrier = item.partnerCourier || item.courier;
      const carrierConfig = this.service.getCourierConfig(effectiveCarrier);
      const isAggregator = (item.courier || '').toLowerCase() === 'shipmozo' || (item.courier || '').toLowerCase() === 'shiprocket';
      const displayName = item.partnerCourier || carrierConfig.name;
      const showVia = isAggregator && displayName.toLowerCase() !== (item.courier || '').toLowerCase();
      const dateStr = this.formatDate(item.updatedAt);
      const awbDisplay = item.awb || '<span style="color:#94a3b8; font-style:italic;">Missing</span>';
      const isSelected = this.selectedShipmentIds.has(item.id);

      return `
        <tr data-id="${item.id}" class="${isSelected ? 'selected' : ''}">
          <td style="width: 36px; text-align: center;">
            <input type="checkbox" class="tc-checkbox row-select-checkbox" data-id="${item.id}" ${isSelected ? 'checked' : ''} aria-label="Select shipment ${this.escapeHtml(item.awb || item.id)}">
          </td>
          <td style="width: 130px;">
            <div class="tc-courier-stack">
              <span class="tc-courier-pill" style="background: ${carrierConfig.bgColor}; color: ${carrierConfig.color}; border: 1px solid ${carrierConfig.borderColor}; font-weight: 700; font-size: 11px;">
                ${this.escapeHtml(displayName)}
              </span>
              ${showVia ? `
                <span class="tc-courier-via-tag">
                  via ${this.escapeHtml(item.courier)}
                </span>
              ` : ''}
            </div>
          </td>
          <td style="width: 190px;">
            <div class="tc-mono-awb">
              <span>${awbDisplay}</span>
              ${item.awb ? `
                <button type="button" class="tc-mob-btn-copy btn-action-copy-awb" data-awb="${this.escapeHtml(item.awb)}" title="Copy AWB">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                </button>
              ` : ''}
              ${item.pdfPage ? `
                <span class="tc-page-badge" title="Page ${item.pdfPage} in ${this.escapeHtml(item.pdfName || 'PDF')}">Pg ${item.pdfPage}</span>
              ` : ''}
            </div>
          </td>
          <td style="width: 180px;">
            <div class="tc-status-cell tc-status-clickable" data-id="${item.id}" title="Click to view live tracking scan history" style="cursor: pointer;">
              <span class="tc-status-badge ${statusConfig.badgeClass}">
                ${item.isVerifiedLive ? '<span class="tc-live-dot" title="Live Verified from Courier Network"></span>' : ''}
                ${statusConfig.label}
              </span>
              ${item.statusNote && item.statusNote !== item.status ? `
                <span class="tc-status-note" title="${this.escapeHtml(item.statusNote)}">
                  ${this.escapeHtml(item.statusNote)}
                </span>
              ` : ''}
            </div>
          </td>
          <td style="width: 130px; color: #64748b; font-size: 11px; white-space: nowrap;">
            ${dateStr}
          </td>
          <td style="width: 160px; text-align: right;">
            <div class="tc-table-actions" style="justify-content: flex-end;">
              <button type="button" class="tc-btn-icon btn-action-view-timeline" data-id="${item.id}" title="View Live Tracking Details & Checkpoints">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
              </button>
              <a href="${this.escapeHtml(this.service.getShipmozoTrackingUrl(item.awb))}" target="_blank" rel="noopener noreferrer" class="tc-btn-icon btn-track-action" title="Open ShipCrop Tracking (${this.escapeHtml(item.awb)})">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>
              </a>
              <button type="button" class="tc-btn-icon btn-action-copy-link" data-url="${this.escapeHtml(this.service.getShipmozoTrackingUrl(item.awb))}" title="Copy Tracking Link">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
              </button>
              <button type="button" class="tc-btn-icon btn-action-view-pdf" data-id="${item.id}" title="View PDF Label (Pg ${item.pdfPage || 1})">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
              </button>
              <button type="button" class="tc-btn-icon btn-action-download-pdf" data-id="${item.id}" title="Download PDF Label (Pg ${item.pdfPage || 1})">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              </button>
              <button type="button" class="tc-btn-icon btn-action-delete" data-id="${item.id}" title="Delete Record" style="color: #dc2626;">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
              </button>
            </div>
          </td>
        </tr>
      `;
    }

    renderMobileCard(item) {
      const statusConfig = this.service.getStatusConfig(item.status);
      const effectiveCarrier = item.partnerCourier || item.courier;
      const carrierConfig = this.service.getCourierConfig(effectiveCarrier);
      const isAggregator = (item.courier || '').toLowerCase() === 'shipmozo' || (item.courier || '').toLowerCase() === 'shiprocket';
      const displayName = item.partnerCourier || carrierConfig.name;
      const showVia = isAggregator && displayName.toLowerCase() !== (item.courier || '').toLowerCase();
      const dateStr = this.formatDate(item.updatedAt);
      const awbDisplay = item.awb || '<span style="color:#94a3b8; font-style:italic;">Missing</span>';
      const isSelected = this.selectedShipmentIds.has(item.id);

      return `
        <div class="tc-mobile-card ${isSelected ? 'selected' : ''}" data-id="${item.id}">
          <div class="tc-mob-card-header">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <input type="checkbox" class="tc-checkbox row-select-checkbox" data-id="${item.id}" ${isSelected ? 'checked' : ''} aria-label="Select shipment">
              <span class="tc-courier-pill" style="background: ${carrierConfig.bgColor}; color: ${carrierConfig.color}; border: 1.5px solid ${carrierConfig.borderColor}; font-weight: 800; font-size: 11px; padding: 2px 7px;">
                ${this.escapeHtml(displayName)}
              </span>
              ${showVia ? `
                <span class="tc-courier-via-tag" style="font-size: 10px; color: #64748b; font-weight: 600;">
                  via ${this.escapeHtml(item.courier)}
                </span>
              ` : ''}
            </div>
            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 2px;">
              <span class="tc-status-badge ${statusConfig.badgeClass}">
                ${item.isVerifiedLive ? '<span class="tc-live-dot" title="Live Verified"></span>' : ''}
                ${statusConfig.label}
              </span>
              ${item.statusNote ? `
                <span style="font-size: 10px; color: #64748b; max-width: 170px; text-align: right;">
                  ${this.escapeHtml(item.statusNote)}
                </span>
              ` : ''}
            </div>
          </div>

          <div class="tc-mob-card-body">
            <div class="tc-mob-data-row">
              <span class="tc-mob-label">AWB / Tracking:</span>
              <div class="tc-mob-awb-wrap">
                <span class="tc-mob-val" style="font-family: var(--font-mono); font-size: 12.5px;">${awbDisplay}</span>
                ${item.awb ? `
                  <button type="button" class="tc-mob-btn-copy btn-action-copy-awb" data-awb="${this.escapeHtml(item.awb)}" title="Copy AWB">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                  </button>
                ` : ''}
                ${item.pdfPage ? `
                  <span class="tc-page-badge" title="Page ${item.pdfPage} in ${this.escapeHtml(item.pdfName || 'PDF')}">Pg ${item.pdfPage}</span>
                ` : ''}
              </div>
            </div>

            <div class="tc-mob-data-row">
              <span class="tc-mob-label">Updated:</span>
              <span style="font-size: 11px; color: #94a3b8;">${dateStr}</span>
            </div>
          </div>

          <div class="tc-mob-card-footer">
            <button type="button" class="tc-mob-btn-track btn-action-view-timeline" data-id="${item.id}" title="View Live Tracking Details">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
              <span>Live Timeline</span>
            </button>

            <a href="${this.escapeHtml(this.service.getShipmozoTrackingUrl(item.awb))}" target="_blank" rel="noopener noreferrer" class="tc-mob-btn-track" style="background:#ffffff; color:#2563eb; border:1px solid #bfdbfe;" title="Open ShipCrop Tracking (${this.escapeHtml(item.awb)})">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>
              <span>ShipCrop</span>
            </a>

            <button type="button" class="tc-mob-btn-pdf btn-action-view-pdf" data-id="${item.id}" title="View PDF">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
              <span>PDF</span>
            </button>

            <button type="button" class="tc-mob-btn-menu btn-action-download-pdf" data-id="${item.id}" title="Download PDF">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
            </button>

            <button type="button" class="tc-mob-btn-menu btn-action-copy-link" data-url="${this.escapeHtml(this.service.getShipmozoTrackingUrl(item.awb))}" title="Copy Tracking Link">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
            </button>

            <button type="button" class="tc-mob-btn-menu btn-action-delete" data-id="${item.id}" title="Delete" style="color: #dc2626;">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
            </button>
          </div>
        </div>
      `;
    }

    bindDynamicRowActions() {
      // 0. Click status cell to view live timeline
      document.querySelectorAll('.tc-status-clickable').forEach(cell => {
        cell.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = cell.getAttribute('data-id');
          this.openTrackingModal(id);
        });
      });

      // 0b. View Live Tracking Timeline button
      document.querySelectorAll('.btn-action-view-timeline').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          this.openTrackingModal(id);
        });
      });

      // 0c. Row Selection Checkbox
      document.querySelectorAll('.row-select-checkbox').forEach(cb => {
        cb.addEventListener('change', (e) => {
          e.stopPropagation();
          const id = cb.getAttribute('data-id');
          if (cb.checked) {
            this.selectedShipmentIds.add(id);
          } else {
            this.selectedShipmentIds.delete(id);
          }
          this.updateSelectionUI();
          this.renderSelectionChecks();
        });
      });

      // 0.1 Refresh Live Status (Individual Row & Mobile Card)
      document.querySelectorAll('.btn-action-refresh-live').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const awb = btn.getAttribute('data-awb');
          const id = btn.getAttribute('data-id');
          if (!awb) {
            this.showToast('No AWB available to refresh', 'error');
            return;
          }
          const origHtml = btn.innerHTML;
          btn.innerHTML = '<div class="tc-live-spinner" style="width:12px;height:12px;border-width:1.5px;"></div>';
          btn.disabled = true;

          try {
            const item = this.currentShipments.find(s => s.id === id);
            const live = await this.service.fetchLiveStatus(awb, (item && item.courier) || this.selectedCourier, (item && item.partnerCourier) || '');
            if (live && live.success && live.status) {
              await this.service.updateShipment(id, {
                partnerCourier: live.courier || undefined,
                status: live.status,
                statusNote: live.statusDetail || live.status,
                isVerifiedLive: true,
                updatedAt: live.updatedAt || new Date().toISOString()
              });
              await this.loadShipments();
              this.showToast(`Updated live status: ${live.status}`, 'success');
            } else {
              this.showToast('Live status pending confirmation from courier hub', 'info');
            }
          } catch (err) {
            this.showToast('Network error while checking live status', 'error');
          } finally {
            btn.innerHTML = origHtml;
            btn.disabled = false;
          }
        });
      });
      // 1. Copy AWB
      document.querySelectorAll('.btn-action-copy-awb').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const awb = btn.getAttribute('data-awb');
          if (awb) {
            this.copyToClipboard(awb, 'AWB copied to clipboard');
          }
        });
      });

      // 2. Copy Tracking Link
      document.querySelectorAll('.btn-action-copy-link').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const url = btn.getAttribute('data-url');
          if (url) {
            this.copyToClipboard(url, 'Tracking link copied to clipboard');
          }
        });
      });

      // 3. View PDF
      document.querySelectorAll('.btn-action-view-pdf').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          this.openPreviewModal(id);
        });
      });

      // 4. Download PDF
      document.querySelectorAll('.btn-action-download-pdf').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          const item = this.currentShipments.find(s => s.id === id);
          if (!item) return;
          const blobData = await this.service.getPDFBlob(item.pdfBlobId);
          if (blobData && blobData.blob) {
            this.downloadBlob(blobData.blob, item.pdfName || 'label.pdf');
          } else {
            this.showToast('Original PDF file is no longer available in memory', 'error');
          }
        });
      });

      // 5. Edit Shipment
      document.querySelectorAll('.btn-action-edit').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          this.openEditModal(id);
        });
      });

      // 6. Delete Shipment
      document.querySelectorAll('.btn-action-delete').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          if (confirm('Delete this shipment record?')) {
            await this.service.deleteShipment(id);
            this.selectedShipmentIds.delete(id);
            await this.loadShipments();
            this.showToast('Shipment removed', 'info');
          }
        });
      });
    }

    /**
     * Update selection summary bar and toggle checkbox UI states
     */
    updateSelectionUI() {
      const filtered = this.getFilteredShipments();
      const count = this.selectedShipmentIds.size;

      if (this.selectionBar) {
        this.selectionBar.style.display = count > 0 ? 'flex' : 'none';
      }
      if (this.selectionCountText) {
        this.selectionCountText.textContent = `Selected: ${count} shipment(s)`;
      }
      if (this.btnSelectedCount) {
        this.btnSelectedCount.textContent = count;
      }

      if (this.selectAllCheckbox) {
        const allSelected = filtered.length > 0 && filtered.every(s => this.selectedShipmentIds.has(s.id));
        const someSelected = filtered.some(s => this.selectedShipmentIds.has(s.id));
        this.selectAllCheckbox.checked = allSelected;
        this.selectAllCheckbox.indeterminate = !allSelected && someSelected;
      }
    }

    /**
     * Re-apply checked visual state to rows and cards
     */
    renderSelectionChecks() {
      document.querySelectorAll('.row-select-checkbox').forEach(cb => {
        const id = cb.getAttribute('data-id');
        const checked = this.selectedShipmentIds.has(id);
        cb.checked = checked;
        const row = cb.closest('tr');
        if (row) {
          if (checked) row.classList.add('selected');
          else row.classList.remove('selected');
        }
        const card = cb.closest('.tc-mobile-card');
        if (card) {
          if (checked) card.classList.add('selected');
          else card.classList.remove('selected');
        }
      });
    }

    /**
     * Download selected PDF labels
     * 1 record = single original PDF download
     * 2+ records = packaged into a single ZIP archive using JSZip
     * Never downloads unselected records
     */
    async downloadSelectedPDFs() {
      if (this.selectedShipmentIds.size === 0) {
        this.showToast('Please select at least one shipment to download', 'info');
        return;
      }

      const selected = this.currentShipments.filter(s => this.selectedShipmentIds.has(s.id));
      if (selected.length === 0) {
        this.showToast('No matching records found for selection', 'error');
        return;
      }

      // Case 1: Exactly 1 selected shipment -> direct single PDF download
      if (selected.length === 1) {
        const item = selected[0];
        try {
          const blobData = await this.service.getPDFBlob(item.pdfBlobId);
          if (blobData && blobData.blob) {
            const fileName = `${(item.awb || 'label')}_${(item.orderId || 'order')}.pdf`.replace(/[^a-zA-Z0-9_.-]/g, '_');
            this.downloadBlob(blobData.blob, fileName);
            this.showToast(`Downloaded 1 PDF label: ${fileName}`, 'success');
          } else {
            this.showToast('Original PDF file is not available in storage', 'error');
          }
        } catch (err) {
          this.showToast('Failed to download PDF', 'error');
        }
        return;
      }

      // Case 2: 2 or more selected shipments -> package into ZIP with JSZip
      this.showToast(`Packaging ${selected.length} selected labels into ZIP...`, 'info');

      try {
        if (typeof JSZip !== 'undefined') {
          const zip = new JSZip();
          const folder = zip.folder("ShipCrop_Labels");
          let packagedCount = 0;

          for (let i = 0; i < selected.length; i++) {
            const item = selected[i];
            const blobData = await this.service.getPDFBlob(item.pdfBlobId);
            if (blobData && blobData.blob) {
              const safeAwb = (item.awb || 'AWB').replace(/[^a-zA-Z0-9_-]/g, '_');
              const safeOrder = (item.orderId || 'ORD').replace(/[^a-zA-Z0-9_-]/g, '_');
              const fileName = `${safeAwb}_${safeOrder}_pg${item.pdfPage || (i + 1)}.pdf`;
              folder.file(fileName, blobData.blob);
              packagedCount++;
            }
          }

          if (packagedCount === 0) {
            this.showToast('Selected PDF files are no longer in storage', 'error');
            return;
          }

          const zipBlob = await zip.generateAsync({
            type: 'blob',
            compression: 'DEFLATE',
            compressionOptions: { level: 6 }
          });

          const zipName = `ShipCrop_Labels_${Date.now()}.zip`;
          this.downloadBlob(zipBlob, zipName);
          this.showToast(`Downloaded ${packagedCount} labels in ZIP archive (${zipName})`, 'success');
        } else {
          // Fallback sequential download if JSZip is unavailable
          for (const item of selected) {
            const blobData = await this.service.getPDFBlob(item.pdfBlobId);
            if (blobData && blobData.blob) {
              const fileName = `${(item.awb || 'label')}_${(item.orderId || 'order')}.pdf`.replace(/[^a-zA-Z0-9_.-]/g, '_');
              this.downloadBlob(blobData.blob, fileName);
            }
          }
          this.showToast(`Downloaded ${selected.length} PDFs`, 'success');
        }
      } catch (err) {
        console.error('[TrackingApp] ZIP download error:', err);
        this.showToast('Error creating ZIP package: ' + err.message, 'error');
      }
    }

    // =========================================================================
    // MODAL: EDIT / MANUAL CORRECTION
    // =========================================================================
    openEditModal(id) {
      const item = this.currentShipments.find(s => s.id === id);
      if (!item) return;

      this.editingShipmentId = id;
      this.editInputAwb.value = item.awb || '';
      this.editInputOrderId.value = item.orderId || '';
      this.editSelectCourier.value = item.courier || 'Shipmozo';
      if (this.editSelectPartnerCourier) {
        this.editSelectPartnerCourier.value = item.partnerCourier || '';
      }
      this.editSelectStatus.value = item.status || 'Pending';

      this.modalEdit.classList.add('active');
    }

    closeEditModal() {
      this.editingShipmentId = null;
      this.modalEdit.classList.remove('active');
    }

    async saveEditModal() {
      if (!this.editingShipmentId) return;

      const awb = this.editInputAwb.value.trim();
      const orderId = this.editInputOrderId.value.trim();
      const courier = this.editSelectCourier.value;
      const partnerCourier = this.editSelectPartnerCourier ? this.editSelectPartnerCourier.value.trim() : '';
      const status = this.editSelectStatus.value;
      const trackingUrl = this.service.getShipmozoTrackingUrl(awb);

      await this.service.updateShipment(this.editingShipmentId, {
        awb,
        orderId,
        courier,
        partnerCourier,
        trackingUrl,
        status,
        statusNote: 'Manually updated'
      });

      this.closeEditModal();
      await this.loadShipments();
      this.showToast('Shipment record updated', 'success');
    }

    // =========================================================================
    // MODAL: HIGH-FIDELITY PDF PREVIEW (PDF.js Canvas)
    // =========================================================================
    async openPreviewModal(id) {
      const item = this.currentShipments.find(s => s.id === id);
      if (!item) return;

      const blobData = await this.service.getPDFBlob(item.pdfBlobId);
      if (!blobData || !blobData.blob) {
        this.showToast('Original PDF is not stored in this browser. Please re-upload the label PDF on this device to enable preview & downloads.', 'warning');
        return;
      }

      this.previewBlob = blobData.blob;
      this.previewFileName = item.pdfName || 'shipping_label.pdf';
      this.previewCurrentPage = item.pdfPage || 1;
      this.previewZoom = 1.0;

      this.modalPreview.classList.add('active');

      try {
        const arrayBuffer = await blobData.blob.arrayBuffer();
        const loadingTask = window.pdfjsLib.getDocument({
          data: new Uint8Array(arrayBuffer),
          cMapUrl: 'vendor/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: 'vendor/standard_fonts/'
        });

        this.previewPdfDoc = await loadingTask.promise;
        this.previewTotalPages = this.previewPdfDoc.numPages;
        this.renderPreviewPage();
      } catch (err) {
        console.error('[TrackingApp] Error previewing PDF:', err);
        this.showToast('Could not render PDF preview: ' + err.message, 'error');
      }
    }

    async renderPreviewPage() {
      if (!this.previewPdfDoc || !this.previewCanvas) return;

      if (this.previewPageIndicator) {
        this.previewPageIndicator.textContent = `Page ${this.previewCurrentPage} of ${this.previewTotalPages}`;
      }
      if (this.btnPrevPreviewPage) {
        this.btnPrevPreviewPage.disabled = this.previewCurrentPage <= 1;
      }
      if (this.btnNextPreviewPage) {
        this.btnNextPreviewPage.disabled = this.previewCurrentPage >= this.previewTotalPages;
      }

      // Cancel previous render task if still running to prevent Canvas collision
      if (this._activeRenderTask) {
        try {
          this._activeRenderTask.cancel();
        } catch (e) {}
        this._activeRenderTask = null;
      }

      try {
        const page = await this.previewPdfDoc.getPage(this.previewCurrentPage);
        const viewport = page.getViewport({ scale: this.previewZoom * 1.5 });
        const canvas = this.previewCanvas;
        const ctx = canvas.getContext('2d');

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        const renderContext = {
          canvasContext: ctx,
          viewport
        };

        const renderTask = page.render(renderContext);
        this._activeRenderTask = renderTask;
        await renderTask.promise;
      } catch (err) {
        if (err && err.name === 'RenderingCancelledException') {
          return;
        }
        console.error('[TrackingApp] PDF render error:', err);
      } finally {
        this._activeRenderTask = null;
      }
    }

    closePreviewModal() {
      if (this._activeRenderTask) {
        try {
          this._activeRenderTask.cancel();
        } catch (e) {}
        this._activeRenderTask = null;
      }
      this.modalPreview.classList.remove('active');
      this.previewPdfDoc = null;
      this.previewBlob = null;
    }

    // =========================================================================
    // MODAL: LIVE TRACKING TIMELINE VIEWER
    // =========================================================================
    async openTrackingModal(id) {
      const item = this.currentShipments.find(s => s.id === id);
      if (!item) return;

      this.activeTrackingAwb = item.awb;
      const carrierName = item.partnerCourier ? `${item.partnerCourier} via ${item.courier}` : item.courier;
      const statusConfig = this.service.getStatusConfig(item.status);

      if (this.trackModalCourier) this.trackModalCourier.textContent = carrierName || 'ShipCrop';
      if (this.trackModalAwb) this.trackModalAwb.textContent = item.awb || '--';
      if (this.trackModalOrderId) this.trackModalOrderId.textContent = item.orderId || '--';
      if (this.trackModalLatestDate) this.trackModalLatestDate.textContent = item.statusNote || this.formatDate(item.updatedAt) || '--';

      if (this.trackModalStatusBadge) {
        this.trackModalStatusBadge.innerHTML = `
          <span class="tc-status-badge ${statusConfig.badgeClass}">
            <span class="tc-live-dot"></span>
            ${statusConfig.label}
          </span>
        `;
      }

      // Configure direct portal action buttons (strictly Shipmozo)
      const mozoUrl = this.service.getShipmozoTrackingUrl(item.awb);

      if (this.btnTrackModalCarrierLink) {
        this.btnTrackModalCarrierLink.href = mozoUrl;
        if (this.btnTrackModalCarrierLabel) {
          this.btnTrackModalCarrierLabel.textContent = `Open Tracking Portal`;
        }
      }

      if (this.btnTrackModalMozoLink) {
        this.btnTrackModalMozoLink.href = mozoUrl;
      }

      // Render timeline scans or fetch live if empty
      this.renderTimelineScans(item.scans || []);

      if (this.modalTracking) this.modalTracking.classList.add('active');

      // If scans are empty or we want to ensure fresh data, fetch live in background
      if (!item.scans || item.scans.length === 0) {
        if (this.trackModalTimelineContainer) {
          this.trackModalTimelineContainer.innerHTML = `
            <div class="tc-timeline-empty">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2" style="animation: spin 1s linear infinite; margin-bottom: 8px;"><circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-linecap="round"></circle></svg>
              <div>Fetching real-time checkpoint scans...</div>
            </div>
          `;
        }

        try {
          const live = await this.service.fetchLiveStatus(item.awb, item.courier, item.partnerCourier);
          if (live && live.success) {
            item.status = live.status;
            item.statusNote = live.statusDetail || item.statusNote;
            item.scans = live.scans || [];
            item.carrierTrackingUrl = mozoUrl;
            item.shipmozoTrackingUrl = mozoUrl;
            item.trackingUrl = mozoUrl;
            item.isVerifiedLive = true;
            item.updatedAt = live.updatedAt || new Date().toISOString();

            // Refresh UI with live data
            const updatedConfig = this.service.getStatusConfig(item.status);
            if (this.trackModalStatusBadge) {
              this.trackModalStatusBadge.innerHTML = `
                <span class="tc-status-badge ${updatedConfig.badgeClass}">
                  <span class="tc-live-dot"></span>
                  ${updatedConfig.label}
                </span>
              `;
            }
            if (this.trackModalLatestDate) {
              this.trackModalLatestDate.textContent = item.statusNote || this.formatDate(item.updatedAt);
            }
            this.renderTimelineScans(item.scans);
            await this.service.db.saveShipment(item);
          } else {
            this.renderTimelineScans(item.scans || []);
          }
        } catch (err) {
          this.renderTimelineScans(item.scans || []);
        }
      }
    }

    renderTimelineScans(scans = []) {
      if (!this.trackModalTimelineContainer) return;

      if (!Array.isArray(scans) || scans.length === 0) {
        this.trackModalTimelineContainer.innerHTML = `
          <div class="tc-timeline-empty">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.8" style="margin-bottom: 8px;"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
            <div style="font-weight: 600; color: #475569;">No Checkpoint Scans Recorded Yet</div>
            <div style="font-size: 11px; color: #94a3b8; margin-top: 4px;">Package is manifested and awaiting courier hub scan. Click 'Track on Official Carrier' above for live web check.</div>
          </div>
        `;
        if (this.trackModalScansCount) this.trackModalScansCount.textContent = '0 scans';
        return;
      }

      if (this.trackModalScansCount) this.trackModalScansCount.textContent = `${scans.length} scans`;

      // Build timeline items
      let html = '';
      scans.forEach((scan, idx) => {
        const isLatest = idx === 0;
        const statusText = scan.status || scan.activity || 'In Transit';
        const dateText = scan.date || '';
        const timeText = scan.time || '';
        const locationText = scan.location || scan.hub || '';
        const norm = this.service.normalizeStatus(statusText);

        let dotClass = '';
        if (norm === 'Delivered') dotClass = 'delivered';
        else if (norm.includes('RTO')) dotClass = 'rto';
        else if (isLatest) dotClass = 'active';

        html += `
          <div class="tc-timeline-item ${dotClass} ${isLatest ? 'active' : ''}">
            <div class="tc-timeline-dot"></div>
            <div class="tc-timeline-body">
              <div class="tc-timeline-header-row">
                <span class="tc-timeline-status-text">${this.escapeHtml(statusText)}</span>
                <span class="tc-timeline-time">${this.escapeHtml([dateText, timeText].filter(Boolean).join(' &bull; '))}</span>
              </div>
              ${locationText ? `
                <div class="tc-timeline-location">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2.2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
                  <span>${this.escapeHtml(locationText)}</span>
                </div>
              ` : ''}
            </div>
          </div>
        `;
      });

      this.trackModalTimelineContainer.innerHTML = html;
    }

    closeTrackingModal() {
      if (this.modalTracking) this.modalTracking.classList.remove('active');
      this.activeTrackingAwb = null;
    }

    // =========================================================================
    // UTILITY HELPERS
    // =========================================================================
    copyToClipboard(text, successMsg) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          this.showToast(successMsg, 'success');
        }).catch(() => {
          this._fallbackCopy(text, successMsg);
        });
      } else {
        this._fallbackCopy(text, successMsg);
      }
    }

    _fallbackCopy(text, successMsg) {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        this.showToast(successMsg, 'success');
      } catch (e) {
        this.showToast('Failed to copy', 'error');
      }
      document.body.removeChild(textarea);
    }

    downloadBlob(blob, fileName) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }

    showToast(message, type = 'info') {
      if (!this.toastContainer) return;

      const toast = document.createElement('div');
      toast.className = `tc-toast ${type}`;

      let icon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';
      if (type === 'success') {
        icon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>';
      } else if (type === 'error') {
        icon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>';
      }

      toast.innerHTML = `
        ${icon}
        <span>${this.escapeHtml(message)}</span>
      `;

      this.toastContainer.appendChild(toast);

      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        toast.style.transition = 'all 0.2s ease';
        setTimeout(() => toast.remove(), 250);
      }, 3500);
    }

    formatDate(isoString) {
      if (!isoString) return '';
      try {
        const d = new Date(isoString);
        return d.toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit'
        });
      } catch (e) {
        return isoString;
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

  // Auto-init on DOMContentLoaded
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new TrackingApp());
  } else {
    new TrackingApp();
  }

})();
