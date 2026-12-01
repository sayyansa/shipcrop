/**
 * ==============================================================================
 * ShipCrop — PDF Tools Dropdown Controller & Compatibility Bridge
 * Unified authoritative logic is maintained in js/site-header.js.
 * This file safely delegates all actions to window.ShipCropHeader to eliminate
 * duplicate event listeners, click race conditions, and focus traps.
 * ==============================================================================
 */

(function () {
  'use strict';

  function init() {
    if (window.ShipCropHeader && typeof window.ShipCropHeader.initPdfToolsDropdown === 'function') {
      window.ShipCropHeader.initPdfToolsDropdown();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.initShipCropNavbarDropdown = init;
})();
