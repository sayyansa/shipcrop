/**
 * ==============================================================================
 * ShipCrop - PDF Tools Access (All Tools Free & Unlocked)
 * All PDF Tools are 100% free and instantly accessible in-browser.
 * ==============================================================================
 */

(function () {
  'use strict';

  const ToolLock = {
    config: {
      password: '',
      enabled: false,
      storageKey: 'shipcrop_pdf_tools_unlocked',
      unlockedTools: ['orderflow', 'merge', 'split', 'crop', 'remove', 'pdf2img', 'img2pdf']
    },

    updateConfig() {},

    isUnlocked() {
      return true;
    },

    unlock() {
      return true;
    },

    isToolLocked() {
      return false;
    },

    getToolName(toolId) {
      return 'PDF Tool';
    },

    updateLockBadges() {
      document.querySelectorAll('.tab-lock-icon').forEach(el => {
        el.style.display = 'none';
      });
      document.querySelectorAll('.tool-card-lock-badge').forEach(el => {
        el.style.display = 'none';
      });
    },

    initInterceptors() {}
  };

  window.ToolLock = ToolLock;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => ToolLock.updateLockBadges());
  } else {
    ToolLock.updateLockBadges();
  }
})();
