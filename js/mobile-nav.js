/**
 * ShipCrop — Unified Mobile Navigation & Drawer Controller
 * Handles smooth open/close, backdrop animations, active indicators,
 * expandable tools accordion, and settings drawer triggering on mobile.
 */

(function () {
  'use strict';

  function initMobileNav() {
    const btnNavToggle = document.getElementById('btnNavToggle');
    const mainNav = document.getElementById('mainNavContainer');
    let backdrop = document.getElementById('mobileNavBackdrop');
    const panel = document.getElementById('mobileNavMenuPanel');
    const btnClose = document.getElementById('btnMobileNavClose');
    const accordionBtn = document.getElementById('mobBtnToolsAccordion');
    const accordion = document.getElementById('mobMenuAccordionTools');
    const btnSettings = document.getElementById('mobMenuItemSettings');

    // Avoid double initialization
    if (window.__shipCropMobileNavInitialized) return;
    window.__shipCropMobileNavInitialized = true;

    // Ensure backdrop exists and is attached directly to document.body
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'mobileNavBackdrop';
      backdrop.className = 'mobile-nav-backdrop';
      document.body.appendChild(backdrop);
    } else if (backdrop.parentElement !== document.body) {
      document.body.appendChild(backdrop);
    }

    // Ensure mobile drawer panel is attached directly to document.body
    // (Prevents sticky header / backdrop-filter from trapping fixed viewport positioning)
    if (panel && panel.parentElement !== document.body) {
      document.body.appendChild(panel);
    }

    function setMobileMenuOpen(open) {
      const isCurrentlyOpen = document.body.classList.contains('mobile-nav-open') || 
                              (mainNav && mainNav.classList.contains('open')) ||
                              (panel && panel.classList.contains('open'));
      const isOpen = open !== undefined ? open : !isCurrentlyOpen;

      if (isOpen) {
        // If settings side panel is open, close it first
        const sp = window.sidePanel || window.ShipCropSidePanelInstance;
        if (sp && typeof sp.closeMobileDrawer === 'function') {
          sp.closeMobileDrawer();
        }

        if (mainNav) mainNav.classList.add('open');
        if (panel) panel.classList.add('open', 'is-open');
        if (backdrop) {
          backdrop.classList.add('active');
          backdrop.style.display = 'block';
          backdrop.style.opacity = '1';
          backdrop.style.pointerEvents = 'auto';
        }
        document.body.classList.add('mobile-nav-open');
        document.documentElement.classList.add('mobile-nav-open');
        if (btnNavToggle) {
          btnNavToggle.setAttribute('aria-expanded', 'true');
          btnNavToggle.classList.add('is-active');
        }
      } else {
        if (mainNav) mainNav.classList.remove('open');
        if (panel) panel.classList.remove('open', 'is-open');
        if (backdrop) {
          backdrop.classList.remove('active');
          backdrop.style.display = 'none';
          backdrop.style.opacity = '0';
          backdrop.style.pointerEvents = 'none';
        }
        document.body.classList.remove('mobile-nav-open');
        document.documentElement.classList.remove('mobile-nav-open');
        if (btnNavToggle) {
          btnNavToggle.setAttribute('aria-expanded', 'false');
          btnNavToggle.classList.remove('is-active');
        }
      }
    }

    // Global overlay closer
    window.closeAllMobileOverlays = function (opts = {}) {
      if (mainNav) mainNav.classList.remove('open');
      if (panel) panel.classList.remove('open', 'is-open');
      if (backdrop) {
        backdrop.classList.remove('active');
        backdrop.style.display = 'none';
        backdrop.style.opacity = '0';
        backdrop.style.pointerEvents = 'none';
      }
      if (btnNavToggle) {
        btnNavToggle.setAttribute('aria-expanded', 'false');
        btnNavToggle.classList.remove('is-active');
      }

      document.body.classList.remove('mobile-nav-open');
      document.documentElement.classList.remove('mobile-nav-open');

      if (!opts.keepSidePanel) {
        const sp = window.sidePanel || window.ShipCropSidePanelInstance;
        if (sp && typeof sp.closeMobileDrawer === 'function') {
          sp.closeMobileDrawer();
        } else {
          const sPanel = document.getElementById('shipcropSidePanel');
          const sideBackdrop = document.getElementById('sidePanelBackdrop');
          if (sPanel) {
            sPanel.classList.remove('is-open');
            sPanel.style.visibility = '';
            sPanel.style.pointerEvents = '';
          }
          if (sideBackdrop) {
            sideBackdrop.classList.remove('active', 'is-active');
            sideBackdrop.style.display = 'none';
            sideBackdrop.style.opacity = '0';
            sideBackdrop.style.pointerEvents = 'none';
          }
          document.body.classList.remove('panel-drawer-open');
          document.documentElement.classList.remove('panel-drawer-open');
        }
      }
    };

    // Toggle menu button (debounced to eliminate touch+click duplicate toggles)
    if (btnNavToggle) {
      let lastToggleTime = 0;
      const handleToggle = (e) => {
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        const now = Date.now();
        if (now - lastToggleTime < 320) return;
        lastToggleTime = now;
        setMobileMenuOpen();
      };
      btnNavToggle.addEventListener('click', handleToggle);
      btnNavToggle.addEventListener('touchend', handleToggle, { passive: false });
    }

    // Close icon button
    if (btnClose) {
      const handleClose = (e) => {
        if (e) e.preventDefault();
        setMobileMenuOpen(false);
      };
      btnClose.addEventListener('click', handleClose);
      btnClose.addEventListener('touchend', handleClose, { passive: false });
    }

    // Backdrop click / touch (debounced)
    if (backdrop) {
      let lastBackdropTime = 0;
      const handleBackdrop = (e) => {
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        const now = Date.now();
        if (now - lastBackdropTime < 320) return;
        lastBackdropTime = now;
        setMobileMenuOpen(false);
      };
      backdrop.addEventListener('click', handleBackdrop);
      backdrop.addEventListener('touchend', handleBackdrop, { passive: false });
    }

    // Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const isOpen = document.body.classList.contains('mobile-nav-open') || 
                       (mainNav && mainNav.classList.contains('open')) ||
                       (panel && panel.classList.contains('open'));
        if (isOpen) {
          setMobileMenuOpen(false);
        }
      }
    });

    // Close when clicking internal page links
    const menuContainer = panel || mainNav;
    if (menuContainer) {
      menuContainer.querySelectorAll('.mobile-menu-item:not(.mobile-accordion-trigger), .mob-subtool-pill, .mob-subtool-all-btn').forEach(link => {
        link.addEventListener('click', (e) => {
          // If it is the settings button or accordion trigger, handled separately
          if (link.id === 'mobMenuItemSettings' || link.id === 'mobBtnToolsAccordion') return;
          setMobileMenuOpen(false);
        });
      });
    }

    // Expandable PDF Tools Accordion
    if (accordionBtn && accordion) {
      accordionBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isExpanded = accordion.classList.contains('is-expanded');
        accordion.classList.toggle('is-expanded', !isExpanded);
        accordionBtn.setAttribute('aria-expanded', (!isExpanded).toString());
      });
    }

    // Settings trigger
    if (btnSettings) {
      btnSettings.addEventListener('click', (e) => {
        e.preventDefault();
        setMobileMenuOpen(false);

        // Check if side panel exists on this page
        const sp = window.sidePanel || window.ShipCropSidePanelInstance;
        if (sp && typeof sp.openMobileDrawer === 'function') {
          setTimeout(() => {
            sp.openMobileDrawer();
          }, 120);
        } else {
          // Navigate to index.html with drawer=settings parameter
          const targetUrl = window.location.pathname.includes('index.html') || window.location.pathname === '/' 
            ? 'index.html?drawer=settings' 
            : 'index.html?drawer=settings';
          window.location.href = targetUrl;
        }
      });
    }

    // Shipping Labels trigger
    const btnShippingLabels = document.getElementById('mobMenuItemShippingLabels');
    if (btnShippingLabels) {
      btnShippingLabels.addEventListener('click', (e) => {
        const isHome = window.location.pathname.endsWith('index.html') || window.location.pathname === '/' || window.location.pathname.endsWith('/');
        if (isHome) {
          e.preventDefault();
          setMobileMenuOpen(false);
          const target = document.getElementById('ecommerceSection') || document.getElementById('platformTabButtons');
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      });
    }

    // Mobile Bottom Bar Files / PDF Tools trigger
    const mobNavFiles = document.getElementById('mobNavFiles');
    if (mobNavFiles) {
      mobNavFiles.addEventListener('click', (e) => {
        if (!mobNavFiles.getAttribute('href')) {
          e.preventDefault();
          window.location.href = 'tools.html';
        }
      });
    }

    // Mobile Bottom Bar Profile trigger
    const mobNavProfile = document.getElementById('mobNavProfile');
    if (mobNavProfile) {
      mobNavProfile.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (window.shipCropMobileAuth && typeof window.shipCropMobileAuth.openAuthModal === 'function') {
          const u = window.shipCropMobileAuth.currentUser;
          window.shipCropMobileAuth.openAuthModal(u ? 'account' : 'login');
        } else {
          const deskAuth = document.getElementById('btnDesktopHeaderAuth') || document.getElementById('btnMobileHeaderAuth');
          if (deskAuth) deskAuth.click();
        }
      });
    }

    // Active page highlighter — delegated to unified ShipCropHeader controller
    if (window.ShipCropHeader && typeof window.ShipCropHeader.updateActiveNavigation === 'function') {
      window.ShipCropHeader.updateActiveNavigation();
    }
  }

  // Auto-init on DOMContentLoaded or immediate if loaded
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMobileNav);
  } else {
    initMobileNav();
  }

  
    // Auto-close mobile overlays if viewport expands to desktop
    window.addEventListener('resize', () => {
      if (window.innerWidth > 768) {
        if (typeof window.closeAllMobileOverlays === 'function') {
          window.closeAllMobileOverlays();
        }
      }
    }, { passive: true });

    window.initShipCropMobileNav = initMobileNav;
})();
