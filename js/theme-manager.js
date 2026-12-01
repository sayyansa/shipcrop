/**
 * ShipCrop — Unified Theme & Settings Manager
 * Locked to Clean Light SaaS Theme (Light Mode Fixed, Optional Theme Selection Removed)
 */

(function () {
  'use strict';

  class ShipCropThemeManager {
    constructor() {
      this.themeStorageKey = 'shipcrop_theme';
      this.langStorageKey = 'shipcrop_language';
      this.highDpiStorageKey = 'shipcrop_high_dpi';
      this.presetStorageKey = 'shipcrop_default_platform';

      this.currentTheme = 'light';
      this.currentLang = localStorage.getItem(this.langStorageKey) || 'en';
      this.highDpi = localStorage.getItem(this.highDpiStorageKey) === 'true';

      this.init();
    }

    getStoredTheme() {
      return 'light';
    }

    init() {
      this.applyTheme('light');
      this.setupStorageLock();

      const bindAll = () => {
        this.removeThemeControls();
        this.bindLangUI();
        this.bindSettingsUI();
      };

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindAll);
      } else {
        bindAll();
      }
    }

    applyTheme(_theme) {
      this.currentTheme = 'light';
      try {
        localStorage.setItem(this.themeStorageKey, 'light');
      } catch (e) {}

      document.documentElement.setAttribute('data-theme', 'light');
      document.documentElement.setAttribute('data-color-mode', 'light');

      // Update meta theme-color for browser headers
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', '#2563EB');
      }

      this.removeThemeControls();

      try {
        window.dispatchEvent(new CustomEvent('shipcrop-theme-change', {
          detail: { theme: 'light', effectiveTheme: 'light' }
        }));
      } catch (e) {}
    }

    toggleTheme() {
      // Intentionally locked to light mode
      this.applyTheme('light');
    }

    setupStorageLock() {
      window.addEventListener('storage', (e) => {
        if (e.key === this.themeStorageKey && e.newValue !== 'light') {
          this.applyTheme('light');
        }
      });
    }

    removeThemeControls() {
      // Remove or hide any theme switcher controls so theme is non-optional
      document.querySelectorAll('.theme-switcher-grid, [data-theme-choice], [data-theme-toggle]').forEach(el => {
        const parentItem = el.closest('.setting-item');
        if (parentItem && parentItem.textContent.includes('Appearance Theme')) {
          parentItem.remove();
        } else {
          el.remove();
        }
      });
    }

    bindLangUI() {
      const langSelect = document.getElementById('panelSettingLanguage');
      if (langSelect && !langSelect.__bound) {
        langSelect.__bound = true;
        langSelect.value = this.currentLang;
        langSelect.addEventListener('change', (e) => {
          this.currentLang = e.target.value;
          localStorage.setItem(this.langStorageKey, this.currentLang);
        });
      }
    }

    bindSettingsUI() {
      // High-DPI Toggle
      const highDpiSwitch = document.getElementById('panelSwitchHighDPI');
      if (highDpiSwitch && !highDpiSwitch.__bound) {
        highDpiSwitch.__bound = true;
        highDpiSwitch.checked = this.highDpi;
        highDpiSwitch.addEventListener('change', (e) => {
          this.highDpi = e.target.checked;
          localStorage.setItem(this.highDpiStorageKey, this.highDpi ? 'true' : 'false');
        });
      }

      // Default Platform Preset Selector
      const platformSelect = document.getElementById('panelDefaultPreset');
      if (platformSelect && !platformSelect.__bound) {
        platformSelect.__bound = true;
        const savedPreset = localStorage.getItem(this.presetStorageKey) || 'auto';
        platformSelect.value = savedPreset;
        platformSelect.addEventListener('change', (e) => {
          localStorage.setItem(this.presetStorageKey, e.target.value);
        });
      }
    }
  }

  // Pre-paint immediate lock to prevent dark mode or white flashes
  try {
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.setAttribute('data-color-mode', 'light');
    localStorage.setItem('shipcrop_theme', 'light');
  } catch (e) {}

  // Initialize theme manager instance
  window.shipCropTheme = new ShipCropThemeManager();
  window.applyShipCropTheme = () => window.shipCropTheme.applyTheme('light');
})();
