/**
 * ==============================================================================
 * ShipCrop — Shared Header & Navigation Component Controller
 * Single unified controller for:
 * 1. Automatic active section highlight across desktop & mobile
 * 2. Real-time scroll & hash synchronization for Shipping Labels & PDF Tools
 * 3. Consistent auth button event routing
 * 4. PDF Tools dropdown stability, accessibility, hover bridge & click interactions
 * ==============================================================================
 */

(function () {
  'use strict';

  function setActiveNavKey(key) {
    // 1. Update Desktop Nav Links
    const navLinks = document.querySelectorAll('.site-header .nav-links > li > a');
    navLinks.forEach((link) => {
      link.classList.remove('active', 'nav-pill-active');
    });

    const homeLink = document.querySelector('.site-header .nav-links a[href="index.html"], .site-header .nav-links a[href="/"]');
    const toolsLink = document.getElementById('navToolsDropdown') || document.querySelector('.site-header .nav-links a[href*="tools"]');
    const shipLink = document.querySelector('.site-header .nav-links .nav-ecommerce-highlight, .site-header .nav-links a[href*="ecommerceSection"]');
    const trackingLink = document.querySelector('.site-header .nav-links a[href*="tracking"]');
    const orderflowLink = document.querySelector('.site-header .nav-links > li > a[href="orderflow.html"]');
    const contactLink = document.querySelector('.site-header .nav-links a[href*="contact"]');

    if (key === 'home' && homeLink) {
      homeLink.classList.add('active', 'nav-pill-active');
    } else if (key === 'tools' && toolsLink) {
      toolsLink.classList.add('active', 'nav-pill-active');
    } else if (key === 'shipping' && shipLink) {
      shipLink.classList.add('active', 'nav-pill-active');
    } else if (key === 'tracking' && trackingLink) {
      trackingLink.classList.add('active', 'nav-pill-active');
    } else if (key === 'orderflow' && orderflowLink) {
      orderflowLink.classList.add('active', 'nav-pill-active');
    } else if (key === 'contact' && contactLink) {
      contactLink.classList.add('active', 'nav-pill-active');
    }

    // 2. Update Mobile Menu Drawer Items
    const mobItems = document.querySelectorAll('#mobileNavMenuPanel .mobile-menu-item');
    mobItems.forEach((item) => {
      item.classList.remove('active-page');
    });

    const mobHome = document.getElementById('mobMenuItemHome');
    const mobTools = document.getElementById('mobMenuItemTools') || document.getElementById('mobBtnToolsAccordion');
    const mobOF = document.getElementById('mobMenuItemOrderFlow');
    const mobTrack = document.getElementById('mobMenuItemTracking');
    const mobShip = document.getElementById('mobMenuItemShippingLabels');
    const mobContact = document.getElementById('mobMenuItemContact');

    const rawPath = window.location.pathname.toLowerCase();
    const file = (rawPath.split('/').pop() || 'index').replace(/\.html$/, '');

    if (key === 'home' && mobHome) mobHome.classList.add('active-page');
    else if (key === 'tracking' && mobTrack) mobTrack.classList.add('active-page');
    else if (key === 'orderflow' && mobOF) mobOF.classList.add('active-page');
    else if (key === 'tools' && mobTools) mobTools.classList.add('active-page'); else if (key === 'shipping' && mobShip) mobShip.classList.add('active-page');
    else if (key === 'contact' && mobContact) mobContact.classList.add('active-page');
  }

  function updateActiveNavigation() {
    const rawPath = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const file = (rawPath.split('/').pop() || 'index').replace(/\.html$/, '');

    // 1. Identify active category from URL & Hash
    let activeKey = null;

    if (file === '' || file === 'index') {
      if (hash === '#ecommercesection' || hash.includes('ecommerce')) {
        activeKey = 'shipping';
      } else if (hash === '#pdftoolssection' || hash.includes('pdftool') || hash.includes('tools')) {
        activeKey = 'tools';
      } else if (hash === '#contact' || hash.includes('contact')) {
        activeKey = 'contact';
      } else {
        activeKey = 'home';
      }
    } else if (file === 'tracking') {
      activeKey = 'tracking';
    } else if (file === 'orderflow') {
      activeKey = 'orderflow';
    } else if (
      file.includes('amazon') ||
      file.includes('flipkart') ||
      file.includes('meesho') ||
      file.includes('healthmug') ||
      file.includes('shipping-label') ||
      file.includes('platform-organizer')
    ) {
      activeKey = 'shipping';
    } else if (
      file === 'tools' ||
      file.includes('merge') ||
      file.includes('split') ||
      file.includes('compress') ||
      file.includes('remove') ||
      file.includes('image-to-pdf') ||
      file.includes('pdf-to-image')
    ) {
      activeKey = 'tools';
    } else if (file === 'contact') {
      activeKey = 'contact';
    }

    setActiveNavKey(activeKey);
  }

  // ScrollSpy for homepage between Home, Shipping Labels, PDF Tools, and Contact
  function initHomeScrollSpy() {
    const rawPath = window.location.pathname.toLowerCase();
    const file = (rawPath.split('/').pop() || 'index').replace(/\.html$/, '');
    if (file !== 'index' && file !== '') return;

    const ecomSection = document.getElementById('ecommerceSection');
    const pdfSection = document.getElementById('pdfToolsSection');
    const contactSection = document.getElementById('contactSection') || document.querySelector('footer');

    let ticking = false;
    window.addEventListener('scroll', function () {
      if (!ticking) {
        window.requestAnimationFrame(function () {
          const trigger = window.innerHeight * 0.4;
          const scrollY = window.scrollY;

          // Check if scrolled near the bottom (Contact / Footer)
          if (contactSection && (window.innerHeight + scrollY >= (document.documentElement.scrollHeight - 160))) {
            setActiveNavKey('contact');
          } else if (pdfSection && pdfSection.getBoundingClientRect().top <= trigger && pdfSection.getBoundingClientRect().bottom >= 120) {
            // PDF Tools section on homepage
            setActiveNavKey('tools');
          } else if (ecomSection && ecomSection.getBoundingClientRect().top <= trigger && ecomSection.getBoundingClientRect().bottom >= 120) {
            // Shipping Labels section on homepage
            setActiveNavKey('shipping');
          } else if (scrollY < 400) {
            // Top Hero / Home section
            setActiveNavKey('home');
          }

          ticking = false;
        });
        ticking = true;
      }
    }, { passive: true });
  }

  // Desktop PDF Tools Mega Dropdown Controller
  function initPdfToolsDropdown() {
    const dropdownItem = document.querySelector('.site-header .nav-dropdown-item');
    const trigger = document.getElementById('navToolsDropdown');
    const megaMenu = document.getElementById('navMegaMenu');
    if (!dropdownItem || !trigger || !megaMenu) return;

    // Avoid double initialization
    if (dropdownItem.__scDropdownInitialized) return;
    dropdownItem.__scDropdownInitialized = true;

    let hoverTimer = null;

    function openDropdown() {
      if (hoverTimer) clearTimeout(hoverTimer);
      dropdownItem.classList.add('is-open', 'open');
      trigger.setAttribute('aria-expanded', 'true');
    }

    function closeDropdown() {
      if (hoverTimer) clearTimeout(hoverTimer);
      dropdownItem.classList.remove('is-open', 'open');
      trigger.setAttribute('aria-expanded', 'false');
      if (document.activeElement && (dropdownItem.contains(document.activeElement) || document.activeElement === trigger)) {
        document.activeElement.blur();
      }
    }

    function toggleDropdown(e) {
      if (window.innerWidth <= 768) return; // handled by mobile drawer
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      const isOpen = dropdownItem.classList.contains('is-open') || dropdownItem.classList.contains('open');
      if (isOpen) {
        closeDropdown();
      } else {
        openDropdown();
      }
    }

    // Click toggle on trigger
    trigger.addEventListener('click', toggleDropdown);

    // Mouseenter / Mouseleave with grace period
    dropdownItem.addEventListener('mouseenter', function () {
      if (window.innerWidth <= 768) return;
      openDropdown();
    });

    dropdownItem.addEventListener('mouseleave', function () {
      if (window.innerWidth <= 768) return;
      hoverTimer = setTimeout(closeDropdown, 180);
    });

    // Close on outside click
    document.addEventListener('click', function (e) {
      if (!dropdownItem.contains(e.target)) {
        closeDropdown();
      }
    });

    // Close on Escape key
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' || e.keyCode === 27) {
        if (dropdownItem.classList.contains('is-open') || dropdownItem.classList.contains('open')) {
          closeDropdown();
          trigger.focus();
        }
      }
    });

    // Tool click handling (seamless tab switching on tools.html, navigation on other pages)
    megaMenu.querySelectorAll('.mega-item').forEach(function (link) {
      link.addEventListener('click', function (e) {
        const toolId = link.getAttribute('data-tool-id');
        const isToolsPage = window.location.pathname.endsWith('tools.html') || window.location.pathname.includes('/tools');

        if (isToolsPage && toolId && window.toolsApp && typeof window.toolsApp.switchTab === 'function') {
          e.preventDefault();
          window.toolsApp.switchTab(toolId);
          closeDropdown();

          const targetPanel = document.querySelector('.tool-workspace-card:not([style*="display: none"])');
          if (targetPanel) {
            targetPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        } else {
          closeDropdown();
        }
      });
    });

    // View-all link closes dropdown
    const viewAllLink = megaMenu.querySelector('.mega-view-all-link');
    if (viewAllLink) {
      viewAllLink.addEventListener('click', function () {
        closeDropdown();
      });
    }
  }

  // Ensure header backdrop and mobile nav panel exist and are attached to body
  function ensureBackdrop() {
    let backdrop = document.getElementById('mobileNavBackdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'mobileNavBackdrop';
      backdrop.className = 'mobile-nav-backdrop';
      document.body.appendChild(backdrop);
    } else if (backdrop.parentElement !== document.body) {
      document.body.appendChild(backdrop);
    }

    const panel = document.getElementById('mobileNavMenuPanel');
    if (panel && panel.parentElement !== document.body) {
      document.body.appendChild(panel);
    }
  }

  // =========================================================================
  // Tracking Center Access Control
  // Only granted if:
  // 1. Admin session is active, OR
  // 2. Tracking Center accessMode is 'public', OR
  // 3. User is logged in with an allowed email (default: imsayyan@gmail.com)
  // =========================================================================
  function checkTrackingAccess() {
    try {
      const rawUser = localStorage.getItem('shipcrop_auth_user') || localStorage.getItem('shipcrop_user_cache');
      const user = rawUser ? JSON.parse(rawUser) : null;
      const userEmail = (user && user.email) ? user.email.toLowerCase().trim() : '';

      let tc = {};
      try {
        const rawSettings = localStorage.getItem('shipcrop_site_settings');
        if (rawSettings) {
          const s = JSON.parse(rawSettings);
          if (s && s.trackingCenter) tc = s.trackingCenter;
        }
      } catch (e) {}

      const mode = tc.accessMode || 'public';
      let allowed = Array.isArray(tc.allowedEmails) && tc.allowedEmails.length > 0
        ? tc.allowedEmails.map(e => (e || '').toLowerCase().trim())
        : ['imsayyan@gmail.com'];

      if (!allowed.includes('imsayyan@gmail.com')) {
        allowed.push('imsayyan@gmail.com');
      }

      // Strictly check: public mode OR customer is logged in with an allowed email
      const isGranted = (mode === 'public') || (userEmail && allowed.includes(userEmail));
      if (isGranted) {
        document.documentElement.classList.add('tc-access-granted');
        document.body.classList.add('tc-access-granted');
      } else {
        document.documentElement.classList.remove('tc-access-granted');
        document.body.classList.remove('tc-access-granted');
      }
      return isGranted;
    } catch (e) {
      return false;
    }
  }

  // Initialize
  function init() {
    ensureBackdrop();
    checkTrackingAccess();
    updateActiveNavigation();
    initHomeScrollSpy();
    initPdfToolsDropdown();

    // Global telemetry tracking for tool link clicks
    document.addEventListener('click', function(e) {
      const target = e.target.closest('a, button');
      if (!target) return;
      const href = (target.getAttribute('href') || '').toLowerCase();
      let tool = null;
      if (href.includes('merge-pdf')) tool = 'merge';
      else if (href.includes('split-pdf')) tool = 'split';
      else if (href.includes('compress-pdf')) tool = 'compress';
      else if (href.includes('crop-pdf')) tool = 'crop';
      else if (href.includes('pdf-to-image')) tool = 'pdf2img';
      else if (href.includes('image-to-pdf')) tool = 'img2pdf';
      else if (href.includes('orderflow')) tool = 'orderflow';
      else if (href.includes('tracking')) tool = 'tracking';
      else if (href.includes('remove-pdf-pages')) tool = 'remove_pages';

      if (tool) {
        try {
          fetch('/api/telemetry', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ event: 'tool_click', tool: tool }),
            keepalive: true
          }).catch(() => {});
        } catch(err) {}
      }
    });

    window.addEventListener('hashchange', updateActiveNavigation);
    window.addEventListener('popstate', updateActiveNavigation);
    window.addEventListener('storage', checkTrackingAccess);

    // If redirected because of access denied, prompt user to log in
    if (window.location.search && window.location.search.includes('access_denied=tracking')) {
      setTimeout(() => {
        if (window.shipCropMobileAuth && typeof window.shipCropMobileAuth.openAuthModal === 'function') {
          window.shipCropMobileAuth.openAuthModal('login');
          if (typeof window.shipCropMobileAuth.showAlert === 'function') {
            window.shipCropMobileAuth.showAlert('Tracking Center is restricted to authorized accounts. Please sign in.', 'error');
          }
        }
        try {
          const cleanUrl = window.location.pathname;
          window.history.replaceState({}, document.title, cleanUrl);
        } catch (e) {}
      }, 400);
    }
  }

  // Run fast pre-check immediately
  try {
    checkTrackingAccess();
  } catch (e) {}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Export helpers globally
  window.ShipCropHeader = {
    setActiveNavKey,
    updateActiveNavigation,
    initPdfToolsDropdown,
    checkTrackingAccess
  };
})();
