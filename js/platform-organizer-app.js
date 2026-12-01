/**
 * ShipCrop – Multi-Platform Shipment Label Organizer App Controller
 * Dedicated Application Controller for platform-organizer.html
 */

(function () {
  'use strict';

  class PlatformOrganizerApp {
    static isAllowedUser() {
      // Live for all users
      return true;
    }

    constructor() {
      this.files = [];
      this.organizer = new ShipCropPlatformOrganizer();
      this.summary = null;
      this.isProcessing = false;
      this.processingStartTime = null;
      this.timerInterval = null;

      this.cacheDOM();
      this.bindEvents();
    }

    cacheDOM() {
      // Main containers
      this.dropzone = document.getElementById('poDropzone');
      this.fileInput = document.getElementById('poFileInput');
      this.btnSelect = document.getElementById('poBtnSelect');
      this.progressSection = document.getElementById('poProgressSection');
      this.resultsSection = document.getElementById('poResultsSection');
      this.emptyState = document.getElementById('poEmptyState');

      // Progress elements
      this.progressBar = document.getElementById('poProgressBar');
      this.progressPercent = document.getElementById('poProgressPercent');
      this.progressMessage = document.getElementById('poProgressMessage');
      this.progressDetail = document.getElementById('poProgressDetail');
      this.progressTimer = document.getElementById('poProgressTimer');
      this.progressFileCount = document.getElementById('poProgressFileCount');
      this.progressPageCount = document.getElementById('poProgressPageCount');

      // Summary metrics
      this.metricTotalPdfs = document.getElementById('poMetricTotalPdfs');
      this.metricTotalLabels = document.getElementById('poMetricTotalLabels');
      this.metricPlatformsFound = document.getElementById('poMetricPlatformsFound');
      this.metricUnidentified = document.getElementById('poMetricUnidentified');

      // Global action buttons
      this.btnDownloadZip = document.getElementById('poBtnDownloadZip');
      this.btnDownloadMaster = document.getElementById('poBtnDownloadMaster');
      this.btnViewMaster = document.getElementById('poBtnViewMaster');
      this.btnClear = document.getElementById('poBtnClear');
      this.btnAddMore = document.getElementById('poBtnAddMore');
      this.addMoreInput = document.getElementById('poAddMoreInput');

      // Platform cards & download / view buttons
      this.cardMeesho = document.getElementById('poCardMeesho');
      this.cardAmazon = document.getElementById('poCardAmazon');
      this.cardFlipkart = document.getElementById('poCardFlipkart');
      this.cardHealthmug = document.getElementById('poCardHealthmug');

      this.countMeesho = document.getElementById('poCountMeesho');
      this.countAmazon = document.getElementById('poCountAmazon');
      this.countFlipkart = document.getElementById('poCountFlipkart');
      this.countHealthmug = document.getElementById('poCountHealthmug');

      this.btnDlMeesho = document.getElementById('poBtnDlMeesho');
      this.btnDlAmazon = document.getElementById('poBtnDlAmazon');
      this.btnDlFlipkart = document.getElementById('poBtnDlFlipkart');
      this.btnDlHealthmug = document.getElementById('poBtnDlHealthmug');

      this.btnViewMeesho = document.getElementById('poBtnViewMeesho');
      this.btnViewAmazon = document.getElementById('poBtnViewAmazon');
      this.btnViewFlipkart = document.getElementById('poBtnViewFlipkart');
      this.btnViewHealthmug = document.getElementById('poBtnViewHealthmug');

      // Unidentified table
      this.unidentifiedSection = document.getElementById('poUnidentifiedSection');
      this.unidentifiedCountBadge = document.getElementById('poUnidentifiedCountBadge');
      this.unidentifiedTableBody = document.getElementById('poUnidentifiedTableBody');
      this.unidentifiedZeroNotice = document.getElementById('poUnidentifiedZeroNotice');
    }

    bindEvents() {
      // Select files button
      if (this.btnSelect && this.fileInput) {
        this.btnSelect.addEventListener('click', () => {
          this.fileInput.value = '';
          this.fileInput.click();
        });
      }

      // Hidden file input change
      if (this.fileInput) {
        this.fileInput.addEventListener('change', (e) => {
          if (e.target.files && e.target.files.length > 0) {
            this.handleFiles(Array.from(e.target.files));
          }
        });
      }

      // Add more files input
      if (this.btnAddMore && this.addMoreInput) {
        this.btnAddMore.addEventListener('click', () => {
          this.addMoreInput.value = '';
          this.addMoreInput.click();
        });
        this.addMoreInput.addEventListener('change', (e) => {
          if (e.target.files && e.target.files.length > 0) {
            this.handleFiles(Array.from(e.target.files), true);
          }
        });
      }

      // Clear all
      if (this.btnClear) {
        this.btnClear.addEventListener('click', () => this.resetAll());
      }

      // Drag and Drop
      if (this.dropzone) {
        ['dragenter', 'dragover'].forEach(evt => {
          this.dropzone.addEventListener(evt, (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.dropzone.classList.add('drag-active');
          });
        });

        ['dragleave', 'drop'].forEach(evt => {
          this.dropzone.addEventListener(evt, (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.dropzone.classList.remove('drag-active');
          });
        });

        this.dropzone.addEventListener('drop', (e) => {
          if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            this.handleFiles(Array.from(e.dataTransfer.files));
          }
        });
      }

      // Download Action Listeners
      if (this.btnDownloadZip) {
        this.btnDownloadZip.addEventListener('click', () => {
          if (this.organizer && this.organizer.zipBytes) {
            ShipCropPlatformOrganizer.downloadBytes(
              this.organizer.zipBytes,
              'ShipCrop_Organized_Shipment_Labels.zip',
              'application/zip'
            );
          }
        });
      }

      if (this.btnDownloadMaster) {
        this.btnDownloadMaster.addEventListener('click', () => {
          if (this.organizer && this.organizer.masterPdfBytes) {
            ShipCropPlatformOrganizer.downloadBytes(
              this.organizer.masterPdfBytes,
              'ShipCrop_Master_Shipment_Labels.pdf',
              'application/pdf'
            );
          }
        });
      }

      if (this.btnViewMaster) {
        this.btnViewMaster.addEventListener('click', () => {
          if (this.organizer && this.organizer.masterPdfBytes) {
            ShipCropPlatformOrganizer.showPreviewModal({
              title: 'Master Shipment Labels Preview (All Platforms)',
              fileName: 'ShipCrop_Master_Shipment_Labels.pdf',
              pdfBytes: this.organizer.masterPdfBytes,
              pdfjsLib: window.pdfjsLib,
              onConfirmDownload: (bytes, name) => {
                ShipCropPlatformOrganizer.downloadBytes(bytes, name, 'application/pdf');
              }
            });
          }
        });
      }

      // Individual Platform Downloads & Previews
      const setupPlatDownload = (btn, platId) => {
        if (!btn) return;
        btn.addEventListener('click', () => {
          const genObj = this.organizer?.generatedPdfs?.[platId];
          if (genObj && genObj.bytes) {
            ShipCropPlatformOrganizer.downloadBytes(
              genObj.bytes,
              genObj.fileName,
              'application/pdf'
            );
          }
        });
      };

      const setupPlatView = (btn, platId, platLabel) => {
        if (!btn) return;
        btn.addEventListener('click', () => {
          const genObj = this.organizer?.generatedPdfs?.[platId];
          if (genObj && genObj.bytes) {
            ShipCropPlatformOrganizer.showPreviewModal({
              title: `${platLabel} Shipment Labels Preview`,
              fileName: genObj.fileName,
              pdfBytes: genObj.bytes,
              pdfjsLib: window.pdfjsLib,
              onConfirmDownload: (bytes, name) => {
                ShipCropPlatformOrganizer.downloadBytes(bytes, name, 'application/pdf');
              }
            });
          }
        });
      };

      setupPlatDownload(this.btnDlMeesho, 'meesho');
      setupPlatDownload(this.btnDlAmazon, 'amazon');
      setupPlatDownload(this.btnDlFlipkart, 'flipkart');
      setupPlatDownload(this.btnDlHealthmug, 'healthmug');

      setupPlatView(this.btnViewMeesho, 'meesho', 'Meesho');
      setupPlatView(this.btnViewAmazon, 'amazon', 'Amazon');
      setupPlatView(this.btnViewFlipkart, 'flipkart', 'Flipkart');
      setupPlatView(this.btnViewHealthmug, 'healthmug', 'Healthmug');
    }

    async handleFiles(newFiles, isAppend = false) {
      const validPdfs = newFiles.filter(f => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf');
      if (validPdfs.length === 0) {
        alert('Please select valid PDF shipping document(s).');
        return;
      }

      if (isAppend) {
        this.files = [...this.files, ...validPdfs];
      } else {
        this.files = [...validPdfs];
      }

      await this.processBatch();
    }

    async processBatch() {
      if (this.files.length === 0) return;
      this.isProcessing = true;

      // Update UI state
      if (this.emptyState) this.emptyState.style.display = 'none';
      if (this.resultsSection) this.resultsSection.style.display = 'none';
      if (this.progressSection) this.progressSection.style.display = 'block';

      this.startTimer();
      this.updateProgress(5, `Reading ${this.files.length} uploaded PDF file(s)...`, 'Preparing batch scanner');

      try {
        const filePayloads = [];
        for (let i = 0; i < this.files.length; i++) {
          const f = this.files[i];
          const buffer = await f.arrayBuffer();
          filePayloads.push({
            name: f.name,
            buffer: buffer
          });
        }

        this.summary = await this.organizer.processMultiplePdfs(
          filePayloads,
          (pct, msg, details) => {
            this.updateProgress(pct, msg, details);
          },
          {
            pdfjsLib: window.pdfjsLib,
            PDFLib: window.PDFLib,
            JSZip: window.JSZip,
            LabelDetector: (typeof window !== 'undefined' ? window.LabelDetector : null),
            pdfEngine: (typeof window !== 'undefined' ? window.pdfEngine : null),
            forceBlob: true
          }
        );

        this.stopTimer();
        if (this.progressSection) this.progressSection.style.display = 'none';
        this.renderResults();
      } catch (err) {
        console.error('[ShipCrop Organizer] Batch processing error:', err);
        alert('Error processing PDF files: ' + (err.message || err));
        this.stopTimer();
        if (this.progressSection) this.progressSection.style.display = 'none';
        if (this.emptyState) this.emptyState.style.display = 'block';
      } finally {
        this.isProcessing = false;
      }
    }

    renderResults() {
      if (!this.summary || !this.resultsSection) return;

      const { totalUploadedPdfs, totalLabelsDetected, counts, generatedPdfs, unidentifiedItems, hasZip, hasMasterPdf } = this.summary;

      // Update Top Metrics
      if (this.metricTotalPdfs) this.metricTotalPdfs.textContent = totalUploadedPdfs;
      if (this.metricTotalLabels) this.metricTotalLabels.textContent = totalLabelsDetected;
      if (this.metricPlatformsFound) this.metricPlatformsFound.textContent = `${Object.keys(generatedPdfs).length} / 4`;
      if (this.metricUnidentified) {
        this.metricUnidentified.textContent = counts.unidentified;
        this.metricUnidentified.style.color = counts.unidentified > 0 ? '#d97706' : '#16a34a';
      }

      // Update Global Action Buttons
      if (this.btnDownloadZip) this.btnDownloadZip.disabled = !hasZip;
      if (this.btnDownloadMaster) this.btnDownloadMaster.disabled = !hasMasterPdf;
      if (this.btnViewMaster) this.btnViewMaster.disabled = !hasMasterPdf;

      // Helper to update each platform card
      const updateCard = (card, countEl, btnDl, btnView, count, platName) => {
        if (!card) return;
        const isFound = count > 0;
        card.classList.toggle('detected', isFound);
        card.classList.toggle('not-detected', !isFound);

        const pill = card.querySelector('.sc-po-plat-status-pill');
        if (pill) {
          pill.textContent = isFound ? 'Detected' : 'None';
          pill.className = `sc-po-plat-status-pill ${isFound ? 'found' : 'none'}`;
        }

        if (countEl) countEl.textContent = count;
        if (btnView) {
          btnView.disabled = !isFound;
        }
        if (btnDl) {
          btnDl.disabled = !isFound;
          btnDl.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            <span>Download PDF (${count})</span>
          `;
        }
      };

      updateCard(this.cardMeesho, this.countMeesho, this.btnDlMeesho, this.btnViewMeesho, counts.meesho, 'Meesho');
      updateCard(this.cardAmazon, this.countAmazon, this.btnDlAmazon, this.btnViewAmazon, counts.amazon, 'Amazon');
      updateCard(this.cardFlipkart, this.countFlipkart, this.btnDlFlipkart, this.btnViewFlipkart, counts.flipkart, 'Flipkart');
      updateCard(this.cardHealthmug, this.countHealthmug, this.btnDlHealthmug, this.btnViewHealthmug, counts.healthmug, 'Healthmug');

      // Update or render Courier-Wise breakdown grid in platform organizer results
      let courierSection = this.resultsSection.querySelector('.sc-po-courier-section');
      if (!courierSection && this.summary.courierCounts && Object.keys(this.summary.courierCounts).length > 0) {
        courierSection = document.createElement('div');
        courierSection.className = 'sc-po-courier-section';
        courierSection.style.cssText = 'padding: 1.25rem 1.5rem; border-top: 1px solid #e2e8f0; background: #fafbfc;';
        const platGrid = this.resultsSection.querySelector('.sc-po-platform-grid');
        if (platGrid && platGrid.parentNode) {
          platGrid.parentNode.insertBefore(courierSection, platGrid.nextSibling);
        }
      }

      if (courierSection && this.summary.courierCounts) {
        courierSection.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.85rem; flex-wrap: wrap; gap: 8px;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
              <h4 style="margin: 0; font-size: 1rem; font-weight: 700; color: #0f172a;">Courier-Wise Output</h4>
              <span style="font-size: 0.75rem; background: #eff6ff; color: #1d4ed8; padding: 2px 8px; border-radius: 12px; font-weight: 700;">${Object.keys(this.summary.courierCounts).length} Couriers</span>
            </div>
            <span style="font-size: 0.78rem; color: #64748b;">Sorted &amp; ready for courier hub handover</span>
          </div>

          <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px;">
            ${Object.entries(this.summary.courierCounts).map(([cName, cCount]) => `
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
        `;

        courierSection.querySelectorAll('.sc-po-btn-view-courier').forEach(btn => {
          btn.addEventListener('click', () => {
            const cName = btn.getAttribute('data-courier');
            const cObj = this.summary?.generatedCourierPdfs?.[cName];
            if (cObj && cObj.bytes) {
              ShipCropPlatformOrganizer.showPreviewModal({
                title: `${cName} Shipment Labels (${cObj.count} Labels)`,
                pdfBytes: cObj.bytes,
                pdfjsLib: window.pdfjsLib,
                fileName: cObj.fileName
              });
            }
          });
        });

        courierSection.querySelectorAll('.sc-po-btn-dl-courier').forEach(btn => {
          btn.addEventListener('click', () => {
            const cName = btn.getAttribute('data-courier');
            const cObj = this.summary?.generatedCourierPdfs?.[cName];
            if (cObj && cObj.bytes) {
              ShipCropPlatformOrganizer.downloadBytes(cObj.bytes, cObj.fileName, 'application/pdf');
            }
          });
        });
      }

      // Update Unidentified / Invoices Table
      if (this.unidentifiedCountBadge) {
        this.unidentifiedCountBadge.textContent = `${counts.unidentified} pages`;
      }

      if (counts.unidentified > 0 && this.unidentifiedTableBody) {
        if (this.unidentifiedSection) this.unidentifiedSection.style.display = 'block';
        if (this.unidentifiedZeroNotice) this.unidentifiedZeroNotice.style.display = 'none';
        const tableWrap = this.unidentifiedSection.querySelector('.sc-po-unidentified-table-wrap');
        if (tableWrap) tableWrap.style.display = 'block';

        this.unidentifiedTableBody.innerHTML = unidentifiedItems.map((item, idx) => `
          <tr>
            <td><strong>#${idx + 1}</strong></td>
            <td><strong>${item.fileName || 'Unknown PDF'}</strong></td>
            <td style="text-align: center;"><span class="sc-po-page-badge">Page ${item.pageNumber || 1}</span></td>
            <td>
              <span class="sc-po-doctype-badge ${item.isInvoice ? 'invoice' : 'unsupported'}">
                ${item.docType || (item.isInvoice ? 'Tax Invoice' : 'Unsupported Document')}
              </span>
              <div class="sc-po-reason-text">${item.reason || ''}</div>
              ${item.snippet ? `<pre class="sc-po-snippet">"${(item.snippet || '').replace(/</g, '&lt;')}"</pre>` : ''}
            </td>
            <td style="text-align: center;">
              <button type="button" class="sc-po-btn-view-unidentified" data-idx="${idx}">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                <span>View Page</span>
              </button>
            </td>
          </tr>
        `).join('');

        // Bind click events on unidentified preview buttons
        const viewButtons = this.unidentifiedTableBody.querySelectorAll('.sc-po-btn-view-unidentified');
        viewButtons.forEach(btn => {
          btn.addEventListener('click', (e) => {
            const idx = parseInt(btn.getAttribute('data-idx'), 10);
            const item = unidentifiedItems[idx];
            if (!item || !item.fileBuffer) return;

            ShipCropPlatformOrganizer.showPreviewModal({
              title: `Review Excluded Page: ${item.fileName} (P.${item.pageNumber})`,
              fileName: item.fileName,
              pageNumber: item.pageNumber,
              pdfBytes: item.fileBuffer,
              pdfjsLib: window.pdfjsLib,
              exclusionReason: `${item.docType || 'Document'} - ${item.reason || 'Not classified as thermal label'}`
            });
          });
        });
      } else {
        if (this.unidentifiedSection) this.unidentifiedSection.style.display = 'none';
      }

      this.resultsSection.style.display = 'block';
      this.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    startTimer() {
      this.processingStartTime = performance.now();
      if (this.progressTimer) this.progressTimer.textContent = '⏱️ 0.0s';
      if (this.timerInterval) clearInterval(this.timerInterval);
      this.timerInterval = setInterval(() => {
        if (this.processingStartTime && this.progressTimer) {
          const sec = ((performance.now() - this.processingStartTime) / 1000).toFixed(1);
          this.progressTimer.textContent = `⏱️ ${sec}s`;
        }
      }, 100);
    }

    stopTimer() {
      if (this.timerInterval) {
        clearInterval(this.timerInterval);
        this.timerInterval = null;
      }
    }

    updateProgress(pct, msg, detail = '') {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      if (this.progressBar) this.progressBar.style.width = `${p}%`;
      if (this.progressPercent) this.progressPercent.textContent = `${p}%`;
      if (this.progressMessage) this.progressMessage.textContent = msg || 'Processing...';
      if (this.progressDetail) this.progressDetail.textContent = detail || '';
    }

    resetAll() {
      this.files = [];
      this.summary = null;
      this.organizer.reset();
      if (this.fileInput) this.fileInput.value = '';
      if (this.addMoreInput) this.addMoreInput.value = '';
      if (this.progressSection) this.progressSection.style.display = 'none';
      if (this.resultsSection) this.resultsSection.style.display = 'none';
      if (this.emptyState) this.emptyState.style.display = 'block';
    }
  }

  // Initialize on DOM load
  document.addEventListener('DOMContentLoaded', () => {
    window.platformOrganizerApp = new PlatformOrganizerApp();
  });
})();
