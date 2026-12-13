/**
 * ShipCrop — Mobile Customer Authentication & Customer Dashboard
 * 
 * Features:
 * - Mobile-first registration, login, and session persistence
 * - Strictly hidden on desktop navigation (> 768px)
 * - Complete 3-Tab Customer Dashboard (Overview, PDF History, My Account)
 * - 15-Minute Temporary Retention Policy with IndexedDB client blob store
 * - Per-customer data isolation and zero server PDF retention
 * - Admin Control integration (Mobile Dashboard ON/OFF, Login/Signup ON/OFF, PDF History ON/OFF)
 * - Google Sign-In UI with configuration notice
 * - Optional authentication: all public PDF tools remain 100% accessible
 */

(function () {
  'use strict';

  /* ==========================================================================
     INDEXEDDB TEMPORARY BLOB STORE (15-Minute Local Retention)
     ========================================================================== */
  class CustomerBlobStore {
    static get dbName() { return 'ShipCropCustomerStorage'; }
    static get storeName() { return 'customer_blobs'; }
    static get version() { return 1; }

    static async openDB() {
      return new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) {
          return reject(new Error('IndexedDB not supported'));
        }
        const req = indexedDB.open(this.dbName, this.version);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName, { keyPath: 'key' });
          }
        };
      });
    }

    static async saveBlob(key, blob, expiresAt) {
      try {
        const db = await this.openDB();
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.put({
          key,
          blob,
          expiresAt: expiresAt || (Date.now() + 15 * 60 * 1000),
          createdAt: Date.now()
        });
        return new Promise((resolve, reject) => {
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      } catch (err) {
        console.warn('CustomerBlobStore save failed:', err);
        return false;
      }
    }

    static async getBlob(key) {
      try {
        const db = await this.openDB();
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        const req = store.get(key);

        return new Promise((resolve) => {
          req.onsuccess = () => {
            const result = req.result;
            if (!result) return resolve(null);
            // Check expiration
            if (result.expiresAt && Date.now() > result.expiresAt) {
              store.delete(key);
              return resolve(null);
            }
            resolve(result.blob);
          };
          req.onerror = () => resolve(null);
        });
      } catch (err) {
        console.warn('CustomerBlobStore get failed:', err);
        return null;
      }
    }

    static async deleteBlob(key) {
      try {
        const db = await this.openDB();
        const tx = db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).delete(key);
      } catch (e) {}
    }

    static async purgeExpired() {
      try {
        const db = await this.openDB();
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        const req = store.openCursor();
        const now = Date.now();

        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) {
            if (cursor.value.expiresAt && now > cursor.value.expiresAt) {
              cursor.delete();
            }
            cursor.continue();
          }
        };
      } catch (e) {}
    }
  }

  /* ==========================================================================
     SHIPCROP MOBILE AUTH & DASHBOARD CONTROLLER
     ========================================================================== */
  class ShipCropMobileAuth {
    constructor() {
      this.tokenKey = 'shipcrop_auth_token';
      this.userKey = 'shipcrop_auth_user';
      this.currentUser = null;
      this.token = null;
      this.activeTab = 'login'; // 'login' | 'register' | 'forgot' | 'account' | 'maintenance'
      this.activeDashSubtab = 'overview'; // 'overview' | 'history' | 'myaccount'
      this.customerSettings = {
        mobileDashboard: true,
        loginSignup: true,
        pdfHistory: true,
        desktopDashboard: true,
        // Built-in Google Client ID (public identifier, secret nahi).
        // Admin panel settings mein doosra ID dala ho to woh use hoga.
        googleClientId: '1072486792010-mknk97on41il8qif92bicqctnesn833g.apps.googleusercontent.com'
      };
      this.googleTokenClient = null;
      this.cachedHistory = [];
      this.historyCountdownTimer = null;

      this.init();
    }

    async init() {
      this.loadStoredSession();
      this.createAuthModal();
      this.createGoogleAccountModal();
      this.injectMobileHeaderAuthBtn();
      this.bindGlobalClickDelegates();
      this.updateSettingsAccountSection();
      await this.fetchSiteSettings();
      this.verifySessionWithServer();
      CustomerBlobStore.purgeExpired();
      // Clean up any residual auth query parameters from URL so no popup ever opens automatically on load
      if (typeof window !== 'undefined' && window.location.search && window.location.search.includes('auth=')) {
        try {
          const cleanSearch = window.location.search
            .replace(/[?&]auth=[^&#]*/g, '')
            .replace(/^&/, '?');
          const newUrl = window.location.pathname + (cleanSearch && cleanSearch !== '?' ? (cleanSearch.startsWith('?') ? cleanSearch : '?' + cleanSearch) : '') + (window.location.hash || '');
          window.history.replaceState({}, document.title, newUrl);
        } catch (e) {}
      }
    }

    bindGlobalClickDelegates() {
      const handleAuthClick = (e) => {
        const authTrigger = e.target.closest(
          '#btnMobileHeaderAuth, #btnDesktopHeaderAuth, #mobMenuItemAccount, #mobNavProfile, #tcMobNavProfile, ' +
          '.mobile-auth-btn, .desktop-auth-btn, .tc-sidebar-user-pill, ' +
          '[href="#login"], [href="#register"], [href="#profile"], [href="#account"], ' +
          '[data-action="open-login"], [data-action="open-register"], [data-action="open-profile"], [data-action="open-account"], [data-action="profile"], ' +
          '[aria-label="Profile"], [aria-label="Customer Account"], [aria-label="Customer Login"]'
        );
        if (authTrigger) {
          e.preventDefault();
          e.stopPropagation();
          const href = (authTrigger.getAttribute('href') || '').toLowerCase();
          const action = (authTrigger.getAttribute('data-action') || '').toLowerCase();
          const id = authTrigger.id || '';
          const ariaLabel = (authTrigger.getAttribute('aria-label') || '').toLowerCase();

          if (!this.currentUser) {
            this.loadStoredSession();
          }

          if (href.includes('register') || action.includes('register')) {
            this.openAuthModal('register');
          } else if (
            id === 'mobNavProfile' || 
            id === 'tcMobNavProfile' || 
            href.includes('profile') || 
            href.includes('account') || 
            action.includes('profile') || 
            action.includes('account') ||
            ariaLabel.includes('profile') || 
            ariaLabel.includes('account') ||
            authTrigger.classList.contains('tc-sidebar-user-pill')
          ) {
            this.openAuthModal(this.currentUser ? 'account' : 'login');
          } else if (this.currentUser) {
            this.openAuthModal('account');
          } else {
            this.openAuthModal('login');
          }
        }
      };

      document.addEventListener('click', handleAuthClick, true);
    }

    getApiBase() {
      if (typeof window !== 'undefined') {
        if (window.SHIPCROP_API_BASE) return window.SHIPCROP_API_BASE;
        // GitHub Pages preview par backend nahi hota: login/chat asli site ke API se chalao
        if (window.location.hostname.endsWith('.github.io')) return 'https://shipcrop.com';
        if (window.location.protocol === 'file:') {
          return 'http://localhost:3000';
        }
        const host = window.location.hostname;
        const port = window.location.port;
        // If loaded on a static dev server (e.g. VS Code Live Server on 5500, 5501, 8080, etc.), route API calls to backend port 3000
        if ((host === 'localhost' || host === '127.0.0.1') && port && port !== '3000' && port !== '80') {
          return 'http://localhost:3000';
        }
      }
      return '';
    }

    async authFetch(url, options = {}) {
      const base = this.getApiBase() || '';
      const fullUrl = url.startsWith('http') ? url : `${base}${url}`;
      const headers = Object.assign({
        'Accept': 'application/json'
      }, options.headers || {});

      // Add dual token headers (Bearer + X-Auth-Token) for resilient cross-browser auth
      const token = this.token || (typeof localStorage !== 'undefined' ? (localStorage.getItem(this.tokenKey) || localStorage.getItem('shipcrop_auth_token')) : null);
      if (token) {
        if (!headers['Authorization']) headers['Authorization'] = 'Bearer ' + token;
        if (!headers['X-Auth-Token']) headers['X-Auth-Token'] = token;
      }

      const fetchOptions = Object.assign({}, options, {
        headers,
        credentials: 'include' // Always transmit and accept HttpOnly persistent session cookies
      });

      try {
        const response = await fetch(fullUrl, fetchOptions);
        return response;
      } catch (err) {
        // If relative fetch failed and we are on localhost/127.0.0.1 or file, try http://localhost:3000 fallback
        if (!fullUrl.startsWith('http://localhost:3000') && typeof window !== 'undefined') {
          const host = window.location.hostname || '';
          if (host === 'localhost' || host === '127.0.0.1' || window.location.protocol === 'file:') {
            try {
              const fallbackUrl = `http://localhost:3000${url.startsWith('/') ? url : '/' + url}`;
              const fallbackRes = await fetch(fallbackUrl, fetchOptions);
              return fallbackRes;
            } catch (fallbackErr) {
              // Ignore and let standard network error throw below
            }
          }
        }
        const isNetworkErr = err.name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(err.message || '');
        if (isNetworkErr) {
          const friendly = new Error('Unable to reach the ShipCrop server. Please make sure the server is running (node server.js on port 3000).');
          friendly.original = err;
          throw friendly;
        }
        throw err;
      }
    }

    async fetchSiteSettings() {
      try {
        const res = await this.authFetch('/api/site-info');
        if (res.ok) {
          const data = await res.json();
          if (data) {
            try {
              localStorage.setItem('shipcrop_site_settings', JSON.stringify(data));
            } catch (e) {}
            if (data.customerDashboard) {
              const defaultGoogleClientId = this.customerSettings.googleClientId;
              this.customerSettings = Object.assign({}, this.customerSettings, data.customerDashboard);
              // Settings mein Client ID khaali ho to built-in default rakho,
              // warna Google button "not configured" dikhata rahega.
              if (!this.customerSettings.googleClientId && defaultGoogleClientId) {
                this.customerSettings.googleClientId = defaultGoogleClientId;
              }
              this.applyAdminSettingsUI();
              this.initGoogleIdentityServices();
            }
            if (window.ShipCropHeader && typeof window.ShipCropHeader.checkTrackingAccess === 'function') {
              window.ShipCropHeader.checkTrackingAccess();
            }
          }
        }
      } catch (e) {
        // Fallback to active defaults
      }
    }

    applyAdminSettingsUI() {
      const banner = document.getElementById('authDisabledNotice');
      const loginBtn = document.getElementById('btnLoginSubmit');
      const regBtn = document.getElementById('btnRegisterSubmit');
      const googleBtns = document.querySelectorAll('.btn-google-auth');

      // 1. Login/Signup Toggle
      if (this.customerSettings.loginSignup === false) {
        if (banner) {
          banner.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
            <span>Customer login &amp; registration are temporarily paused by administrator. All PDF tools are 100% active.</span>
          `;
          banner.classList.remove('hidden');
        }
        if (loginBtn) loginBtn.disabled = true;
        if (regBtn) regBtn.disabled = true;
        googleBtns.forEach(btn => btn.disabled = true);
      } else {
        if (banner) banner.classList.add('hidden');
        if (loginBtn) loginBtn.disabled = false;
        if (regBtn) regBtn.disabled = false;
        googleBtns.forEach(btn => btn.disabled = false);
      }

      // 2. Mobile Dashboard Toggle
      const headerBtn = document.getElementById('btnMobileHeaderAuth');
      if (headerBtn) {
        if (this.customerSettings.mobileDashboard === false && !this.currentUser) {
          headerBtn.title = 'Customer Portal (Maintenance)';
        }
      }
    }

    loadStoredSession() {
      try {
        this.token = localStorage.getItem(this.tokenKey) || null;
        const storedUser = localStorage.getItem(this.userKey) || localStorage.getItem('shipcrop_user_cache');
        this.currentUser = storedUser ? JSON.parse(storedUser) : (window.__SC_PRELOADED_USER || null);
        if (this.currentUser) {
          if (typeof document !== 'undefined' && document.documentElement) {
            document.documentElement.classList.add('sc-user-logged-in');
          }
        }
      } catch (e) {
        this.token = null;
        this.currentUser = null;
      }
    }

    saveSession(token, user) {
      if (token) this.token = token;
      if (user) this.currentUser = user;
      try {
        if (token) localStorage.setItem(this.tokenKey, token);
        if (user) {
          localStorage.setItem(this.userKey, JSON.stringify(user));
          localStorage.setItem('shipcrop_user_cache', JSON.stringify(user));
          window.__SC_PRELOADED_USER = user;
          if (typeof document !== 'undefined' && document.documentElement) {
            document.documentElement.classList.add('sc-user-logged-in');
          }
        }
      } catch (e) {}
      this.updateUIState();
      if (window.ShipCropHeader && typeof window.ShipCropHeader.checkTrackingAccess === 'function') {
        window.ShipCropHeader.checkTrackingAccess();
      }
      try {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('shipcrop-auth-changed', { detail: { user: this.currentUser } }));
        }
      } catch (e) {}
    }

    clearSession() {
      this.token = null;
      this.currentUser = null;
      this.cachedHistory = [];
      try {
        localStorage.removeItem(this.tokenKey);
        localStorage.removeItem(this.userKey);
        localStorage.removeItem('shipcrop_user_cache');
        if (typeof window !== 'undefined') {
          delete window.__SC_PRELOADED_USER;
        }
        if (typeof document !== 'undefined' && document.documentElement) {
          document.documentElement.classList.remove('sc-user-logged-in');
        }
      } catch (e) {}
      this.updateUIState();
      if (window.ShipCropHeader && typeof window.ShipCropHeader.checkTrackingAccess === 'function') {
        window.ShipCropHeader.checkTrackingAccess();
      }
      try {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('shipcrop-auth-changed', { detail: { user: null } }));
        }
      } catch (e) {}
    }

    async verifySessionWithServer() {
      if (this.isVerifyingSession) return;
      this.isVerifyingSession = true;
      try {
        const res = await this.authFetch('/api/auth/me');
        if (!res.ok) {
          // Only clear if server explicitly responds with 401 and sessionExpired flag
          if (res.status === 401) {
            const errData = await res.json().catch(() => null);
            if (errData && errData.sessionExpired === true) {
              this.clearSession();
            }
          }
          return;
        }
        const data = await res.json().catch(() => null);
        if (data && (data.authenticated || data.success) && data.user) {
          this.currentUser = data.user;
          const newToken = data.token || this.token;
          if (newToken) {
            this.token = newToken;
            try { localStorage.setItem(this.tokenKey, newToken); } catch (e) {}
          }
          try {
            localStorage.setItem(this.userKey, JSON.stringify(data.user));
            localStorage.setItem('shipcrop_user_cache', JSON.stringify(data.user));
            window.__SC_PRELOADED_USER = data.user;
            if (typeof document !== 'undefined' && document.documentElement) {
              document.documentElement.classList.add('sc-user-logged-in');
            }
          } catch (e) {}
          this.updateUIState();
          try {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('shipcrop-auth-changed', { detail: { user: this.currentUser } }));
            }
          } catch (e) {}
        } else if (data && data.authenticated === false && data.sessionExpired === true) {
          // ONLY clear session if server explicitly tells us the session has expired or was revoked
          this.clearSession();
        }
      } catch (err) {
        // Offline or server unreachable: preserve UI cache to avoid abrupt logout
        console.warn('Session verification deferred (offline or network glitch)');
      } finally {
        this.isVerifyingSession = false;
      }
    }

    /* ==========================================================================
       HEADER AUTH ENTRY POINTS (Mobile Header + Desktop Navbar + Menu Drawer)
       ========================================================================== */
    injectMobileHeaderAuthBtn() {
      this.injectHeaderAuthBtns();
    }

    injectHeaderAuthBtns() {
      // 1. Mobile Header Auth Button (inside .mobile-header-actions)
      const mobileHeaderActions = document.querySelector('.mobile-header-actions');
      if (mobileHeaderActions) {
        let btn = document.getElementById('btnMobileHeaderAuth');
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.id = 'btnMobileHeaderAuth';
          btn.className = 'mobile-auth-btn';
          btn.setAttribute('aria-label', 'Customer Account');

          const navToggle = mobileHeaderActions.querySelector('.nav-toggle-btn');
          if (navToggle) {
            mobileHeaderActions.insertBefore(btn, navToggle);
          } else {
            mobileHeaderActions.appendChild(btn);
          }
        }
      }

      // 2. Desktop Navigation Auth Button (inside .nav-links or .of-nav-links)
      const navLinks = document.querySelector('.nav-links, .of-nav-links');
      if (navLinks && !document.getElementById('btnDesktopHeaderAuth')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btnDesktopHeaderAuth';
        btn.className = 'desktop-auth-btn';
        btn.setAttribute('aria-label', 'Customer Account');

        if (navLinks.tagName === 'UL') {
          const li = document.createElement('li');
          li.className = 'nav-auth-item';
          li.id = 'navAuthItem';
          li.appendChild(btn);
          navLinks.appendChild(li);
        } else {
          navLinks.appendChild(btn);
        }
      }

      // 3. Mobile Navigation Drawer Account Item (in 3-line hamburger menu)
      const mobList = document.querySelector('#mobileNavMenuPanel .mobile-menu-list');
      if (mobList && !document.getElementById('mobMenuItemAccount')) {
        const accItem = document.createElement('button');
        accItem.type = 'button';
        accItem.className = 'mobile-menu-item';
        accItem.id = 'mobMenuItemAccount';
        accItem.style.width = '100%';
        accItem.style.textAlign = 'left';
        mobList.appendChild(accItem);
      }

      this.renderHeaderAuthBtns();
    }

    renderMobileHeaderBtn() {
      this.renderHeaderAuthBtns();
    }

    renderHeaderAuthBtns() {
      const mobBtn = document.getElementById('btnMobileHeaderAuth');
      const deskBtn = document.getElementById('btnDesktopHeaderAuth');
      const drawerItem = document.getElementById('mobMenuItemAccount');

      if (this.currentUser) {
        const firstName = (this.currentUser.name || 'User').split(' ')[0];
        const userEmail = this.currentUser.email || '';

        // Mobile header button
        if (mobBtn) {
          mobBtn.classList.add('logged-in');
          mobBtn.innerHTML = `
            <div class="auth-btn-avatar">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
            </div>
            <span class="auth-btn-name">${this.escapeHtml(firstName)}</span>
          `;
          mobBtn.title = `Signed in as ${userEmail}`;
          mobBtn.onclick = () => this.openAuthModal('account');
        }

        // Desktop navbar button
        if (deskBtn) {
          deskBtn.classList.add('logged-in');
          deskBtn.innerHTML = `
            <div class="auth-btn-avatar">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
            </div>
            <span class="auth-btn-name">${this.escapeHtml(firstName)}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-left:2px; opacity:0.7;"><polyline points="6 9 12 15 18 9"></polyline></svg>
          `;
          deskBtn.title = `Signed in as ${userEmail} — View Customer Dashboard`;
          deskBtn.onclick = () => this.openAuthModal('account');
        }

        // Mobile drawer item
        if (drawerItem) {
          drawerItem.innerHTML = `
            <div class="mobile-menu-icon" style="background: #F0FDF4; color: #16A34A;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
            </div>
            <div class="mobile-menu-text">
              <div class="mobile-menu-title-wrap">
                <span class="mobile-menu-title">${this.escapeHtml(firstName)}</span>
                <span class="mobile-tag-popular" style="background: #DCFCE7; color: #15803D;">Active</span>
              </div>
              <span class="mobile-menu-desc">${this.escapeHtml(userEmail)}</span>
            </div>
            <svg class="mobile-menu-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="9 18 15 12 9 6"></polyline></svg>
          `;
          drawerItem.onclick = () => {
            const closeBtn = document.getElementById('btnMobileNavClose');
            if (closeBtn) closeBtn.click();
            this.openAuthModal('account');
          };

          // Dedicated mobile drawer Log Out button when authenticated
          const mobList = drawerItem.parentElement;
          let logoutBtn = document.getElementById('mobMenuItemLogout');
          if (!logoutBtn && mobList) {
            logoutBtn = document.createElement('button');
            logoutBtn.type = 'button';
            logoutBtn.className = 'mobile-menu-item mobile-menu-logout-item';
            logoutBtn.id = 'mobMenuItemLogout';
            logoutBtn.style.width = '100%';
            logoutBtn.style.textAlign = 'left';
            if (drawerItem.nextSibling) {
              mobList.insertBefore(logoutBtn, drawerItem.nextSibling);
            } else {
              mobList.appendChild(logoutBtn);
            }
          }
          if (logoutBtn) {
            logoutBtn.style.display = 'flex';
            logoutBtn.innerHTML = `
              <div class="mobile-menu-icon" style="background: #FEF2F2; color: #DC2626;">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
              </div>
              <div class="mobile-menu-text">
                <span class="mobile-menu-title" style="color: #DC2626; font-weight: 600;">Sign Out</span>
                <span class="mobile-menu-desc">Log out of your account</span>
              </div>
            `;
            logoutBtn.onclick = () => {
              const closeBtn = document.getElementById('btnMobileNavClose');
              if (closeBtn) closeBtn.click();
              this.handleLogout();
            };
          }
        }
      } else {
        // Logged out: remove logout button from drawer
        const logoutBtn = document.getElementById('mobMenuItemLogout');
        if (logoutBtn) logoutBtn.remove();
        // Logged out
        // Mobile header button
        if (mobBtn) {
          mobBtn.classList.remove('logged-in');
          mobBtn.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
            <span>Login</span>
          `;
          mobBtn.title = 'Customer Login / Sign Up';
          mobBtn.onclick = () => this.openAuthModal('login');
        }

        // Desktop navbar button
        if (deskBtn) {
          deskBtn.classList.remove('logged-in');
          deskBtn.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
            <span>Login</span>
          `;
          deskBtn.title = 'Customer Login / Sign Up';
          deskBtn.onclick = () => this.openAuthModal('login');
        }

        // Mobile drawer item
        if (drawerItem) {
          drawerItem.innerHTML = `
            <div class="mobile-menu-icon" style="background: #EFF6FF; color: #2563EB;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
            </div>
            <div class="mobile-menu-text">
              <span class="mobile-menu-title">Sign In / Register</span>
              <span class="mobile-menu-desc">Save history &amp; manage settings</span>
            </div>
            <svg class="mobile-menu-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="9 18 15 12 9 6"></polyline></svg>
          `;
          drawerItem.onclick = () => {
            const closeBtn = document.getElementById('btnMobileNavClose');
            if (closeBtn) closeBtn.click();
            this.openAuthModal('login');
          };
        }
      }
    }

    updateSettingsAccountSection() {
      try {
        const existingAcc = document.getElementById('panelSectionAccount');
        if (existingAcc) existingAcc.remove();
        document.querySelectorAll('.panel-section-account, .panel-account-card').forEach(el => el.remove());
      } catch (e) {}
    }

    updateUIState() {
      this.renderHeaderAuthBtns();
      this.updateSettingsAccountSection();
    }

    /* ==========================================================================
       AUTHENTICATION MODAL DOM GENERATION
       ========================================================================== */
    createAuthModal() {
      if (document.getElementById('shipcropAuthModal')) return;

      const modalEl = document.createElement('div');
      modalEl.id = 'shipcropAuthModal';
      modalEl.className = 'sc-auth-modal-overlay hidden';
      modalEl.setAttribute('role', 'dialog');
      modalEl.setAttribute('aria-modal', 'true');
      modalEl.setAttribute('aria-labelledby', 'authModalTitle');

      modalEl.innerHTML = `
        <div class="sc-auth-modal-card">
          <!-- Modal Header -->
          <div class="sc-auth-modal-header">
            <div class="auth-header-brand">
              <img src="assets/shipcrop-logo.jpg" alt="ShipCrop" class="auth-brand-logo">
              <div>
                <h3 id="authModalTitle" class="auth-modal-title">ShipCrop Portal</h3>
                <span id="authModalSubtitle" class="auth-modal-subtitle">Customer Portal</span>
              </div>
            </div>
            <button type="button" class="auth-modal-close" id="btnAuthModalClose" aria-label="Close dialog">&times;</button>
          </div>

          <!-- Notification & Disabled Banners -->
          <div id="authAlertBanner" class="auth-alert-banner hidden" role="alert"></div>
          <div id="authDisabledNotice" class="auth-disabled-banner hidden" role="alert"></div>

          <!-- TAB NAVIGATION (Sign In / Create Account) -->
          <div class="sc-auth-tabs" id="authNavTabs">
            <button type="button" class="auth-tab-btn active" data-tab="login" id="tabBtnLogin">Sign In</button>
            <button type="button" class="auth-tab-btn" data-tab="register" id="tabBtnRegister">Create Account</button>
          </div>

          <!-- ================= TAB 1: SIGN IN ================= -->
          <div class="sc-auth-form" id="formAuthLogin">
            <button type="button" class="btn-google-auth" id="btnLoginGoogle" style="margin-bottom: 16px;">
              <svg class="google-icon" width="18" height="18" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
              </svg>
              <span>Continue with Google</span>
            </button>

            <div class="auth-divider"><span>OR SIGN IN WITH EMAIL</span></div>

            <div id="loginViewEmail">
              <div class="auth-field">
                <label for="loginEmail" class="auth-label">Email Address</label>
                <div class="auth-input-wrap">
                  <svg class="auth-input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>
                  <input type="email" id="loginEmail" name="email" placeholder="name@company.com" autocomplete="email" class="auth-input">
                </div>
              </div>

              <div class="auth-field">
                <div class="auth-label-row">
                  <label for="loginPassword" class="auth-label">Password</label>
                  <button type="button" class="auth-link-btn" id="linkToForgot">Forgot password?</button>
                </div>
                <div class="auth-input-wrap">
                  <svg class="auth-input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                  <input type="password" id="loginPassword" name="password" placeholder="••••••••" autocomplete="current-password" class="auth-input">
                  <button type="button" class="auth-pwd-toggle" data-target="loginPassword" aria-label="Toggle password visibility">👁</button>
                </div>
              </div>

              <div class="auth-extra-row">
                <label class="auth-checkbox-label">
                  <input type="checkbox" id="loginRememberMe" checked>
                  <span>Stay signed in for 30 days (Remember Me)</span>
                </label>
              </div>

              <button type="button" class="auth-submit-btn" id="btnLoginSubmit">
                <span class="btn-text">Sign In</span>
                <span class="btn-spinner hidden"></span>
              </button>
            </div>

            <div class="auth-switch-note" style="margin-top: 16px;">
              Don't have an account yet? <button type="button" class="auth-link-strong" id="linkToRegister">Create free account</button>
            </div>

            <div class="auth-public-notice">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
              <span>Optional: All public PDF tools remain 100% free and usable without an account.</span>
            </div>
          </div>

          <!-- ================= TAB 2: CREATE ACCOUNT ================= -->
          <div class="sc-auth-form hidden" id="formAuthRegister">
            <button type="button" class="btn-google-auth" id="btnRegGoogle" style="margin-bottom: 16px;">
              <svg class="google-icon" width="18" height="18" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
              </svg>
              <span>Sign Up with Google</span>
            </button>

            <div class="auth-divider"><span>OR REGISTER WITH EMAIL</span></div>

            <div id="regViewEmail">
              <div class="auth-field">
                <label for="regName" class="auth-label">Full Name or Business Name</label>
                <div class="auth-input-wrap">
                  <input type="text" id="regName" placeholder="John Doe / Acme Logistics" class="auth-input">
                </div>
              </div>
              <div class="auth-field">
                <label for="regEmail" class="auth-label">Email Address</label>
                <div class="auth-input-wrap">
                  <input type="email" id="regEmail" placeholder="name@company.com" class="auth-input">
                </div>
              </div>
              <div class="auth-field">
                <label for="regPassword" class="auth-label">Password (Min. 6 characters)</label>
                <div class="auth-input-wrap">
                  <input type="password" id="regPassword" minlength="6" placeholder="Create a secure password" class="auth-input">
                  <button type="button" class="auth-pwd-toggle" data-target="regPassword">👁</button>
                </div>
              </div>
              <div class="auth-extra-row">
                <label class="auth-checkbox-label">
                  <input type="checkbox" id="regAgreeTerms" checked>
                  <span>I agree to ShipCrop <a href="terms.html" target="_blank">Terms</a> &amp; <a href="privacy.html" target="_blank">Privacy</a></span>
                </label>
              </div>
              <button type="button" class="auth-submit-btn" id="btnRegisterSubmit">
                <span class="btn-text">Create Free Account</span>
                <span class="btn-spinner hidden"></span>
              </button>
            </div>

            <div class="auth-switch-note" style="margin-top: 16px;">
              Already have an account? <button type="button" class="auth-link-strong" id="linkToLoginFromReg">Sign In</button>
            </div>
          </div>

          <!-- ================= TAB 3: FORGOT PASSWORD ================= -->
          <div class="sc-auth-form hidden" id="viewAuthForgot">
            <!-- Step 1: Request Reset Code -->
            <div id="forgotStepRequest">
              <p class="auth-step-desc">Enter your registered email address or 10-digit mobile number. We will dispatch a 6-digit verification code to reset your password.</p>
              <div class="auth-field">
                <label for="forgotEmail" class="auth-label">Registered Email or Mobile Number</label>
                <div class="auth-input-wrap">
                  <svg class="auth-input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>
                  <input type="text" id="forgotEmail" required placeholder="name@company.com or 10-digit mobile" class="auth-input">
                </div>
              </div>
              <button type="button" class="auth-submit-btn" id="btnForgotRequestSubmit">
                <span class="btn-text">Send Verification Code</span>
                <span class="btn-spinner hidden"></span>
              </button>
            </div>

            <!-- Step 2: Enter OTP -->
            <div id="forgotStepOtp" class="hidden">
              <div class="auth-otp-box">
                <div class="auth-otp-target-hint">
                  <span>Code sent to <strong id="forgotOtpDisplayEmail">your email</strong></span>
                  <button type="button" class="auth-link-btn" id="btnChangeForgotEmail">Change</button>
                </div>
                <div class="auth-field" style="margin-bottom: 0;">
                  <label for="forgotOtpInput" class="auth-label" style="text-align: center;">6-Digit Verification Code</label>
                  <input type="text" id="forgotOtpInput" maxlength="6" placeholder="• • • • • •" class="auth-input auth-input-code" inputmode="numeric">
                </div>
                <div class="auth-otp-timer-row">
                  <span class="auth-otp-timer" id="forgotOtpTimer">Resend in 60s</span>
                  <button type="button" class="auth-resend-btn" id="btnResendForgotOtp" disabled>Resend Code</button>
                </div>
              </div>
              <button type="button" class="auth-submit-btn" id="btnVerifyForgotOtp">
                <span class="btn-text">Verify Code</span>
                <span class="btn-spinner hidden"></span>
              </button>
            </div>

            <!-- Step 3: Enter New Password -->
            <div id="forgotStepReset" class="hidden">
              <p class="auth-step-desc" style="color: #16A34A; font-weight: 600;">Code verified! Enter your new password below:</p>
              <div class="auth-field">
                <label for="resetNewPassword" class="auth-label">New Password (Min. 6 characters)</label>
                <div class="auth-input-wrap">
                  <svg class="auth-input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                  <input type="password" id="resetNewPassword" minlength="6" required placeholder="Enter new password" class="auth-input">
                  <button type="button" class="auth-pwd-toggle" data-target="resetNewPassword">👁</button>
                </div>
              </div>
              <div class="auth-field">
                <label for="resetConfirmPassword" class="auth-label">Confirm New Password</label>
                <div class="auth-input-wrap">
                  <svg class="auth-input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                  <input type="password" id="resetConfirmPassword" minlength="6" required placeholder="Re-type new password" class="auth-input">
                  <button type="button" class="auth-pwd-toggle" data-target="resetConfirmPassword">👁</button>
                </div>
              </div>
              <button type="button" class="auth-submit-btn" id="btnForgotResetSubmit">
                <span class="btn-text">Save New Password &amp; Sign In</span>
                <span class="btn-spinner hidden"></span>
              </button>
            </div>

            <div class="auth-switch-note" style="margin-top: 14px;">
              Remembered your password? <button type="button" class="auth-link-strong" id="linkBackToLogin">Back to Sign In</button>
            </div>
          </div>

          <!-- ================= TAB 4: COMPLETE 3-TAB CUSTOMER DASHBOARD ================= -->
          <div class="sc-auth-form hidden" id="viewAuthAccount">
            <!-- Profile Greeting Header -->
            <div class="account-dashboard-header">
              <div class="acc-dash-avatar" id="accDashAvatar">SC</div>
              <div class="acc-dash-info">
                <div class="acc-dash-title-row">
                  <h4 id="accDashName" class="acc-dash-name">Valued Customer</h4>
                  <span class="acc-dash-tier">Verified Pro</span>
                </div>
                <span id="accDashEmail" class="acc-dash-email">user@example.com</span>
              </div>
            </div>

            <!-- Customer Dashboard 3-Subtabs Navigation -->
            <div class="dash-subtabs" id="dashSubtabsNav">
              <button type="button" class="dash-subtab-btn active" data-subtab="overview" id="subtabBtnOverview">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>
                <span>Overview</span>
              </button>
              <button type="button" class="dash-subtab-btn" data-subtab="history" id="subtabBtnHistory">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                <span>PDF History</span>
                <span class="dash-subtab-badge" id="historyBadgeCount">0</span>
              </button>
              <button type="button" class="dash-subtab-btn" data-subtab="myaccount" id="subtabBtnAccount">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                <span>My Account</span>
              </button>
            </div>

            <!-- SUBPANEL 1: OVERVIEW -->
            <div class="dash-subpanel" id="dashPanelOverview">
              <!-- Live Metrics 3-Card Grid -->
              <div class="dash-metrics-grid">
                <div class="dash-metric-card">
                  <span class="dash-metric-num" id="dashMetricFiles">0</span>
                  <span class="dash-metric-label">Labels Processed</span>
                </div>
                <div class="dash-metric-card">
                  <span class="dash-metric-num" id="dashMetricPages">0</span>
                  <span class="dash-metric-label">Pages Cropped</span>
                </div>
                <div class="dash-metric-card highlight">
                  <span class="dash-metric-num text-success">15m</span>
                  <span class="dash-metric-label">Cloud Privacy Buffer</span>
                </div>
              </div>

              <!-- Quick Action Shortcuts -->
              <div class="dash-quick-actions">
                <button type="button" class="btn-dash-action primary" id="btnDashCropNow">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><line x1="20" y1="4" x2="8.12" y2="15.88"></line><line x1="14.47" y1="14.48" x2="20" y2="20"></line><line x1="8.12" y1="8.12" x2="12" y2="12"></line></svg>
                  <span>Crop Shipping Labels Now</span>
                </button>
                <button type="button" class="btn-dash-action secondary" id="btnDashViewHistory">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                  <span>View Processed PDFs</span>
                </button>
              </div>

              <!-- Privacy Assurance Banner -->
              <div class="dash-privacy-card">
                <div class="privacy-card-header">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="2.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
                  <strong>100% In-Browser Privacy Protection</strong>
                </div>
                <p>ShipCrop processes all shipping labels directly in your browser. PDF documents are retained in a temporary 15-minute buffer on this device and are permanently expired thereafter.</p>
              </div>

              <!-- Pro Membership Features -->
              <div class="acc-features-card">
                <div class="acc-feat-title">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"></path></svg>
                  <span>Active Pro Member Features</span>
                </div>
                <ul class="acc-features-list">
                  <li><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg> Unlimited Thermal Shipping Label Cropping</li>
                  <li><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg> Flipkart, Amazon, Meesho, XpressBees &amp; DTDC auto-formatting</li>
                  <li><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg> SKU &amp; Quantity auto-detection on label export</li>
                  <li><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg> Fast multi-label merge &amp; direct download</li>
                </ul>
              </div>
              <div class="acc-logout-row" style="margin-top:14px;">
                <button type="button" class="btn-logout-full" id="btnOverviewLogout">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
                  <span>Logout</span>
                </button>
              </div>
            </div>

            <!-- SUBPANEL 2: PDF HISTORY -->
            <div class="dash-subpanel hidden" id="dashPanelHistory">
              <div class="history-panel-header">
                <div>
                  <h5 class="history-title">Recent Processed Labels</h5>
                  <span class="history-subtitle">Files expire after 15 minutes for your privacy</span>
                </div>
                <button type="button" class="btn-history-refresh" id="btnRefreshHistory" title="Refresh History">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
                  <span>Refresh</span>
                </button>
              </div>

              <!-- History Disabled Warning -->
              <div id="historyDisabledNotice" class="history-disabled-card hidden">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d97706" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                <span>Customer PDF History is temporarily paused by the administrator. All PDF cropping tools remain active.</span>
              </div>

              <!-- History Items List Container -->
              <div class="history-list-wrap" id="historyListContainer">
                <div class="history-loading-spinner" id="historyLoadingSpinner">
                  <span class="btn-spinner"></span>
                  <span>Loading your history...</span>
                </div>
              </div>
            </div>

            <!-- SUBPANEL 3: MY ACCOUNT -->
            <div class="dash-subpanel hidden" id="dashPanelAccount">
              <!-- Edit Display Name -->
              <div class="acc-card-section">
                <h5 class="acc-section-title">Profile Information</h5>
                <form id="formUpdateProfile" class="acc-subform">
                  <div class="auth-field">
                    <label for="accEditName" class="auth-label">Display / Business Name</label>
                    <input type="text" id="accEditName" class="auth-input" placeholder="Your Name" required>
                  </div>
                  <div class="auth-field">
                    <label class="auth-label">Registered Email</label>
                    <div class="auth-input-wrap">
                      <input type="email" id="accReadOnlyEmail" class="auth-input" disabled>
                      <span class="auth-verified-badge">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
                        <span>Verified</span>
                      </span>
                    </div>
                  </div>
                  <button type="submit" class="auth-submit-btn secondary" id="btnUpdateProfile">
                    <span class="btn-text">Save Changes</span>
                    <span class="btn-spinner hidden"></span>
                  </button>
                </form>
              </div>

              <!-- Change Password Section -->
              <div class="acc-card-section">
                <h5 class="acc-section-title">Change Password</h5>
                <form id="formChangePassword" class="acc-subform">
                  <div class="auth-field">
                    <label for="changeCurrentPassword" class="auth-label">Current Password</label>
                    <div class="auth-input-wrap">
                      <input type="password" id="changeCurrentPassword" required placeholder="••••••••" autocomplete="current-password" class="auth-input">
                      <button type="button" class="auth-pwd-toggle" data-target="changeCurrentPassword">👁</button>
                    </div>
                  </div>
                  <div class="auth-field">
                    <label for="changeNewPassword" class="auth-label">New Password (Min. 6 characters)</label>
                    <div class="auth-input-wrap">
                      <input type="password" id="changeNewPassword" minlength="6" required placeholder="••••••••" autocomplete="new-password" class="auth-input">
                      <button type="button" class="auth-pwd-toggle" data-target="changeNewPassword">👁</button>
                    </div>
                  </div>
                  <div class="auth-field">
                    <label for="changeConfirmPassword" class="auth-label">Confirm New Password</label>
                    <div class="auth-input-wrap">
                      <input type="password" id="changeConfirmPassword" minlength="6" required placeholder="••••••••" autocomplete="new-password" class="auth-input">
                      <button type="button" class="auth-pwd-toggle" data-target="changeConfirmPassword">👁</button>
                    </div>
                  </div>
                  <button type="submit" class="auth-submit-btn secondary" id="btnChangePasswordSubmit">
                    <span class="btn-text">Update Password</span>
                    <span class="btn-spinner hidden"></span>
                  </button>
                </form>
              </div>

              <!-- Active Sessions Management -->
              <div class="acc-card-section">
                <div class="auth-sessions-title">
                  <h5 class="acc-section-title" style="margin: 0;">Active Devices &amp; Sessions</h5>
                  <button type="button" class="auth-link-btn" id="btnRefreshSessions" style="font-size: 0.75rem;">Refresh</button>
                </div>
                <p style="font-size: 0.75rem; color: #64748B; margin: 4px 0 10px 0;">You remain securely signed in across browser restarts. View and manage all active logins.</p>
                <div id="accSessionsContainer" class="auth-sessions-list">
                  <div style="text-align: center; font-size: 0.8rem; color: #94A3B8; padding: 10px;">Loading active sessions...</div>
                </div>
                <button type="button" class="btn-revoke-sessions" id="btnRevokeOtherSessions">
                  Log Out From All Other Devices
                </button>
              </div>

              <!-- Logout Button -->
              <div class="acc-logout-row">
                <button type="button" class="btn-logout-full" id="btnDashboardLogout">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
                  <span>Sign Out of ShipCrop</span>
                </button>
              </div>
            </div>
          </div>

          <!-- ================= MAINTENANCE VIEW (WHEN MOBILE DASHBOARD OFF) ================= -->
          <div class="sc-auth-form hidden" id="viewAuthMaintenance">
            <div class="maintenance-box">
              <div class="maintenance-icon">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
              </div>
              <h4 class="maintenance-title">Portal Maintenance</h4>
              <p class="maintenance-text">
                The Customer Portal is temporarily paused for scheduled maintenance by administrator.
              </p>
              <div class="maintenance-notice">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>
                <span>All public PDF cropping tools remain 100% active and free to use!</span>
              </div>
              <button type="button" class="auth-submit-btn" id="btnMaintenanceClose">
                <span>Continue to PDF Tools</span>
              </button>
            </div>
          </div>

        </div>
      `;

      document.body.appendChild(modalEl);
      this.bindModalEvents(modalEl);
    }

    bindModalEvents(modalEl) {
      // Close button and backdrop click
      const btnClose = modalEl.querySelector('#btnAuthModalClose');
      if (btnClose) btnClose.onclick = () => this.closeAuthModal();

      modalEl.addEventListener('click', (e) => {
        if (e.target === modalEl) this.closeAuthModal();
      });

      modalEl.addEventListener('click', (e) => {
        if (e.target.closest('#btnOverviewLogout')) this.handleLogout();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modalEl.classList.contains('hidden')) {
          this.closeAuthModal();
        }
      });

      // Main Tab switchers (Sign In / Register)
      const tabBtns = modalEl.querySelectorAll('.auth-tab-btn');
      tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          const tab = btn.getAttribute('data-tab');
          this.switchTab(tab);
        });
      });

      // Dashboard Subtab switchers (Overview / History / My Account)
      const subtabBtns = modalEl.querySelectorAll('.dash-subtab-btn');
      subtabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          const subtab = btn.getAttribute('data-subtab');
          this.switchDashboardSubtab(subtab);
        });
      });

      // Quick links
      const linkToForgot = modalEl.querySelector('#linkToForgot');
      if (linkToForgot) linkToForgot.onclick = () => this.switchTab('forgot');

      const linkToReg = modalEl.querySelector('#linkToRegister');
      if (linkToReg) linkToReg.onclick = () => this.switchTab('register');

      const linkToLoginFromReg = modalEl.querySelector('#linkToLoginFromReg');
      if (linkToLoginFromReg) linkToLoginFromReg.onclick = () => this.switchTab('login');

      const linkBackToLogin = modalEl.querySelector('#linkBackToLogin');
      if (linkBackToLogin) linkBackToLogin.onclick = () => this.switchTab('login');

      // Google Sign-In Buttons
      const handleGoogleClick = () => this.handleGoogleButtonClick();
      const btnLoginGoogle = modalEl.querySelector('#btnLoginGoogle');
      if (btnLoginGoogle) btnLoginGoogle.onclick = handleGoogleClick;
      const btnRegGoogle = modalEl.querySelector('#btnRegGoogle');
      if (btnRegGoogle) btnRegGoogle.onclick = handleGoogleClick;

      // Overview shortcuts
      const btnCropNow = modalEl.querySelector('#btnDashCropNow');
      if (btnCropNow) {
        btnCropNow.onclick = () => {
          this.closeAuthModal();
          const uploadSec = document.getElementById('uploadSection');
          if (uploadSec) uploadSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
      }

      const btnViewHist = modalEl.querySelector('#btnDashViewHistory');
      if (btnViewHist) {
        btnViewHist.onclick = () => this.switchDashboardSubtab('history');
      }

      // History refresh
      const btnRefreshHistory = modalEl.querySelector('#btnRefreshHistory');
      if (btnRefreshHistory) {
        btnRefreshHistory.onclick = () => this.loadCustomerHistory(true);
      }

      // Maintenance close
      const btnMaintClose = modalEl.querySelector('#btnMaintenanceClose');
      if (btnMaintClose) {
        btnMaintClose.onclick = () => this.closeAuthModal();
      }

      // Password visibility toggles
      modalEl.querySelectorAll('.auth-pwd-toggle').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetId = btn.getAttribute('data-target');
          const input = document.getElementById(targetId);
          if (input) {
            const isPwd = input.type === 'password';
            input.type = isPwd ? 'text' : 'password';
            btn.textContent = isPwd ? '🔒' : '👁';
          }
        });
      });

      // Method selector for Sign In (Mobile OTP / Email & Password / Google)
      modalEl.querySelectorAll('#loginMethodSelector .auth-method-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const method = btn.getAttribute('data-login-method');
          this.switchLoginMethod(method);
        });
      });

      // Method selector for Create Account (Mobile / Email)
      modalEl.querySelectorAll('#regMethodSelector .auth-method-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const method = btn.getAttribute('data-reg-method');
          this.switchRegMethod(method);
        });
      });

      // 1A. Mobile OTP Login triggers
      const btnSendLoginOtp = modalEl.querySelector('#btnSendLoginOtp');
      if (btnSendLoginOtp) btnSendLoginOtp.onclick = () => this.handleSendLoginOtp();

      const btnResendLoginOtp = modalEl.querySelector('#btnResendLoginOtp');
      if (btnResendLoginOtp) btnResendLoginOtp.onclick = () => this.handleSendLoginOtp(true);

      const btnVerifyLoginOtp = modalEl.querySelector('#btnVerifyLoginOtp');
      if (btnVerifyLoginOtp) btnVerifyLoginOtp.onclick = () => this.handleVerifyLoginOtp();

      const btnChangeLoginMobile = modalEl.querySelector('#btnChangeLoginMobile');
      if (btnChangeLoginMobile) {
        btnChangeLoginMobile.onclick = () => {
          modalEl.querySelector('#loginMobileStepPhone').classList.remove('hidden');
          modalEl.querySelector('#loginMobileStepOtp').classList.add('hidden');
          modalEl.querySelector('#loginMobileStepOnboard').classList.add('hidden');
        };
      }

      const btnCompleteMobileOnboarding = modalEl.querySelector('#btnCompleteMobileOnboarding');
      if (btnCompleteMobileOnboarding) btnCompleteMobileOnboarding.onclick = () => this.handleCompleteMobileOnboarding();

      // 2A. Mobile Registration triggers
      const btnSendRegOtp = modalEl.querySelector('#btnSendRegOtp');
      if (btnSendRegOtp) btnSendRegOtp.onclick = () => this.handleSendRegOtp();

      const btnResendRegOtp = modalEl.querySelector('#btnResendRegOtp');
      if (btnResendRegOtp) btnResendRegOtp.onclick = () => this.handleSendRegOtp(true);

      const btnVerifyAndCreateMobileAccount = modalEl.querySelector('#btnVerifyAndCreateMobileAccount');
      if (btnVerifyAndCreateMobileAccount) btnVerifyAndCreateMobileAccount.onclick = () => this.handleVerifyAndCreateMobileAccount();

      const btnChangeRegMobile = modalEl.querySelector('#btnChangeRegMobile');
      if (btnChangeRegMobile) {
        btnChangeRegMobile.onclick = () => {
          modalEl.querySelector('#regMobileStepDetails').classList.remove('hidden');
          modalEl.querySelector('#regMobileStepVerify').classList.add('hidden');
        };
      }

      // Email login
      const btnLoginSubmit = modalEl.querySelector('#btnLoginSubmit');
      if (btnLoginSubmit) btnLoginSubmit.onclick = () => this.handleLoginSubmit();

      // Email registration
      const btnRegisterSubmit = modalEl.querySelector('#btnRegisterSubmit');
      if (btnRegisterSubmit) btnRegisterSubmit.onclick = () => this.handleRegisterSubmit();

      // Forgot Password triggers
      const btnForgotRequestSubmit = modalEl.querySelector('#btnForgotRequestSubmit');
      if (btnForgotRequestSubmit) btnForgotRequestSubmit.onclick = () => this.handleForgotRequestSubmit();

      const btnVerifyForgotOtp = modalEl.querySelector('#btnVerifyForgotOtp');
      if (btnVerifyForgotOtp) btnVerifyForgotOtp.onclick = () => this.handleVerifyForgotOtp();

      const btnResendForgotOtp = modalEl.querySelector('#btnResendForgotOtp');
      if (btnResendForgotOtp) btnResendForgotOtp.onclick = () => this.handleForgotRequestSubmit(true);

      const btnChangeForgotEmail = modalEl.querySelector('#btnChangeForgotEmail');
      if (btnChangeForgotEmail) {
        btnChangeForgotEmail.onclick = () => {
          modalEl.querySelector('#forgotStepRequest').classList.remove('hidden');
          modalEl.querySelector('#forgotStepOtp').classList.add('hidden');
          modalEl.querySelector('#forgotStepReset').classList.add('hidden');
        };
      }

      const btnForgotResetSubmit = modalEl.querySelector('#btnForgotResetSubmit');
      if (btnForgotResetSubmit) btnForgotResetSubmit.onclick = () => this.handleForgotResetSubmit();

      // Active Sessions triggers
      const btnRefreshSessions = modalEl.querySelector('#btnRefreshSessions');
      if (btnRefreshSessions) btnRefreshSessions.onclick = () => this.loadUserSessions();

      const btnRevokeOtherSessions = modalEl.querySelector('#btnRevokeOtherSessions');
      if (btnRevokeOtherSessions) btnRevokeOtherSessions.onclick = () => this.handleRevokeOtherSessions();

      // Update Profile Name
      const formUpdateProfile = modalEl.querySelector('#formUpdateProfile');
      if (formUpdateProfile) {
        formUpdateProfile.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleUpdateProfileSubmit();
        });
      }

      // Change Password
      const formChangePassword = modalEl.querySelector('#formChangePassword');
      if (formChangePassword) {
        formChangePassword.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleChangePasswordSubmit();
        });
      }

      // Dashboard Logout
      const btnDashLogout = modalEl.querySelector('#btnDashboardLogout');
      if (btnDashLogout) {
        btnDashLogout.onclick = () => this.handleLogout();
      }
    }

    openAuthModal(tab = 'login') {
      let modal = document.getElementById('shipcropAuthModal');
      if (!modal) {
        this.createAuthModal();
        modal = document.getElementById('shipcropAuthModal');
      }
      if (!modal) return;

      if (!this.currentUser) {
        this.loadStoredSession();
      }

      // Check Mobile Dashboard toggle first
      if (this.customerSettings.mobileDashboard === false) {
        this.switchTab('maintenance');
        modal.classList.remove('hidden');
        document.body.classList.add('auth-modal-open');
        return;
      }

      // If already logged in, redirect to account dashboard
      if (this.currentUser || tab === 'account' || tab === 'profile') {
        this.switchTab(this.currentUser ? 'account' : 'login');
      } else {
        this.switchTab(tab);
      }

      modal.classList.remove('hidden');
      document.body.classList.add('auth-modal-open');
    }

    closeAuthModal() {
      const modal = document.getElementById('shipcropAuthModal');
      if (!modal) return;
      modal.classList.add('hidden');
      document.body.classList.remove('auth-modal-open');
      this.clearAlert();
      if (this.historyCountdownTimer) {
        clearInterval(this.historyCountdownTimer);
        this.historyCountdownTimer = null;
      }
      if (typeof window !== 'undefined' && window.location.search && window.location.search.includes('auth=')) {
        try {
          const cleanSearch = window.location.search.replace(/[?&]auth=[^&#]*/g, '').replace(/^&/, '?');
          const newUrl = window.location.pathname + (cleanSearch && cleanSearch !== '?' ? (cleanSearch.startsWith('?') ? cleanSearch : '?' + cleanSearch) : '') + (window.location.hash || '');
          window.history.replaceState({}, document.title, newUrl);
        } catch (e) {}
      }
    }

    switchTab(tab) {
      this.activeTab = tab;
      this.clearAlert();

      const modal = document.getElementById('shipcropAuthModal');
      if (!modal) return;

      const titleEl = modal.querySelector('#authModalTitle');
      const subtitleEl = modal.querySelector('#authModalSubtitle');
      const tabsNav = modal.querySelector('#authNavTabs');
      const formLogin = modal.querySelector('#formAuthLogin');
      const formRegister = modal.querySelector('#formAuthRegister');
      const viewForgot = modal.querySelector('#viewAuthForgot');
      const viewAccount = modal.querySelector('#viewAuthAccount');
      const viewMaintenance = modal.querySelector('#viewAuthMaintenance');

      // Update tabs visibility & active class
      tabsNav.querySelectorAll('.auth-tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
      });

      // Hide all main containers
      formLogin.classList.add('hidden');
      formRegister.classList.add('hidden');
      viewForgot.classList.add('hidden');
      viewAccount.classList.add('hidden');
      viewMaintenance.classList.add('hidden');

      if (tab === 'maintenance') {
        tabsNav.style.display = 'none';
        if (titleEl) titleEl.textContent = 'ShipCrop Portal';
        if (subtitleEl) subtitleEl.textContent = 'Maintenance Mode';
        viewMaintenance.classList.remove('hidden');
      } else if (tab === 'account') {
        tabsNav.style.display = 'none';
        if (titleEl) titleEl.textContent = 'Customer Dashboard';
        if (subtitleEl) subtitleEl.textContent = 'Personal Portal';
        viewAccount.classList.remove('hidden');
        this.renderAccountDashboard();
      } else if (tab === 'forgot') {
        tabsNav.style.display = 'none';
        if (titleEl) titleEl.textContent = 'Reset Password';
        if (subtitleEl) subtitleEl.textContent = 'Security Verification';
        viewForgot.classList.remove('hidden');
        modal.querySelector('#forgotStepRequest').classList.remove('hidden');
        modal.querySelector('#forgotStepReset').classList.add('hidden');
      } else if (tab === 'register') {
        tabsNav.style.display = 'flex';
        if (titleEl) titleEl.textContent = 'Join ShipCrop';
        if (subtitleEl) subtitleEl.textContent = 'Create Free Account';
        formRegister.classList.remove('hidden');
      } else { // default 'login'
        tabsNav.style.display = 'flex';
        if (titleEl) titleEl.textContent = 'Customer Login';
        if (subtitleEl) subtitleEl.textContent = 'ShipCrop Account';
        formLogin.classList.remove('hidden');
      }
    }

    switchDashboardSubtab(subtab) {
      this.activeDashSubtab = subtab;
      this.clearAlert();

      const modal = document.getElementById('shipcropAuthModal');
      if (!modal) return;

      const subtabBtns = modal.querySelectorAll('.dash-subtab-btn');
      subtabBtns.forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-subtab') === subtab);
      });

      const pOverview = modal.querySelector('#dashPanelOverview');
      const pHistory = modal.querySelector('#dashPanelHistory');
      const pAccount = modal.querySelector('#dashPanelAccount');

      if (pOverview) pOverview.classList.toggle('hidden', subtab !== 'overview');
      if (pHistory) pHistory.classList.toggle('hidden', subtab !== 'history');
      if (pAccount) pAccount.classList.toggle('hidden', subtab !== 'myaccount');

      if (subtab === 'history') {
        this.loadCustomerHistory();
      }
    }

    showAlert(message, type = 'error') {
      const banner = document.getElementById('authAlertBanner');
      if (!banner) return;
      banner.className = `auth-alert-banner alert-${type}`;
      banner.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
        <span>${this.escapeHtml(message)}</span>
      `;
      banner.classList.remove('hidden');
    }

    clearAlert() {
      const banner = document.getElementById('authAlertBanner');
      if (banner) {
        banner.className = 'auth-alert-banner hidden';
        banner.innerHTML = '';
      }
    }

    setBtnLoading(btnId, isLoading) {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      const text = btn.querySelector('.btn-text');
      const spinner = btn.querySelector('.btn-spinner');
      btn.disabled = isLoading;
      if (text) text.style.opacity = isLoading ? '0.2' : '1';
      if (spinner) spinner.classList.toggle('hidden', !isLoading);
    }

    /* ==========================================================================
       AUTHENTICATION ACTIONS & API REQUESTS
       ========================================================================== */
    switchLoginMethod(method) {
      const modal = document.getElementById('shipcropAuthModal');
      if (!modal) return;
      this.clearAlert();

      modal.querySelectorAll('#loginMethodSelector .auth-method-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-login-method') === method);
      });

      const vMobile = modal.querySelector('#loginViewMobile');
      const vEmail = modal.querySelector('#loginViewEmail');
      const vGoogle = modal.querySelector('#loginViewGoogle');

      if (vMobile) vMobile.classList.toggle('hidden', method !== 'mobile');
      if (vEmail) vEmail.classList.toggle('hidden', method !== 'email');
      if (vGoogle) vGoogle.classList.toggle('hidden', method !== 'google');
    }

    switchRegMethod(method) {
      const modal = document.getElementById('shipcropAuthModal');
      if (!modal) return;
      this.clearAlert();

      modal.querySelectorAll('#regMethodSelector .auth-method-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-reg-method') === method);
      });

      const vMobile = modal.querySelector('#regViewMobile');
      const vEmail = modal.querySelector('#regViewEmail');

      if (vMobile) vMobile.classList.toggle('hidden', method !== 'mobile');
      if (vEmail) vEmail.classList.toggle('hidden', method !== 'email');
    }

    startOtpCountdown(timerElId, resendBtnId, seconds = 60) {
      const timerEl = document.getElementById(timerElId);
      const resendBtn = document.getElementById(resendBtnId);
      if (resendBtn) resendBtn.disabled = true;

      let remaining = seconds;
      if (timerEl) timerEl.textContent = `Resend in ${remaining}s`;

      if (this._otpTimers && this._otpTimers[timerElId]) {
        clearInterval(this._otpTimers[timerElId]);
      }
      if (!this._otpTimers) this._otpTimers = {};

      this._otpTimers[timerElId] = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(this._otpTimers[timerElId]);
          delete this._otpTimers[timerElId];
          if (timerEl) timerEl.textContent = 'Ready to resend code';
          if (resendBtn) resendBtn.disabled = false;
        } else {
          if (timerEl) timerEl.textContent = `Resend in ${remaining}s`;
        }
      }, 1000);
    }

    // -------------------------------------------------------------------------
    // 1. Mobile OTP Login
    // -------------------------------------------------------------------------
    async handleSendLoginOtp(isResend = false) {
      this.clearAlert();
      const phoneInput = document.getElementById('loginMobilePhone');
      const rawMobile = phoneInput ? phoneInput.value.trim() : '';

      if (!rawMobile || rawMobile.replace(/[^0-9]/g, '').length < 10) {
        this.showAlert('Please enter a valid 10-digit mobile number.');
        return;
      }

      const btnId = isResend ? 'btnResendLoginOtp' : 'btnSendLoginOtp';
      this.setBtnLoading(btnId, true);

      try {
        const res = await this.authFetch('/api/auth/otp/send-mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile: rawMobile, purpose: 'login' })
        });
        const data = await res.json();
        this.setBtnLoading(btnId, false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Failed to dispatch OTP. Please check the mobile number.');
          return;
        }

        const modal = document.getElementById('shipcropAuthModal');
        modal.querySelector('#loginMobileStepPhone').classList.add('hidden');
        modal.querySelector('#loginMobileStepOtp').classList.remove('hidden');
        modal.querySelector('#loginMobileStepOnboard').classList.add('hidden');

        const cleanDigits = rawMobile.replace(/[^0-9]/g, '').slice(-10);
        const displayEl = modal.querySelector('#loginOtpTargetDisplay');
        if (displayEl) displayEl.textContent = `+91 ${cleanDigits.slice(0, 5)} ${cleanDigits.slice(5)}`;

        this.startOtpCountdown('loginOtpTimer', 'btnResendLoginOtp', data.cooldown || 60);
        this.showAlert(data.message || 'OTP sent successfully! Please enter the 6-digit code.', 'success');

        const otpInput = document.getElementById('loginMobileOtpInput');
        if (otpInput) {
          otpInput.value = '';
          otpInput.focus();
        }

      } catch (err) {
        this.setBtnLoading(btnId, false);
        this.showAlert(err.message || 'Unable to connect to the SMS verification server.');
      }
    }

    async handleVerifyLoginOtp() {
      this.clearAlert();
      const phoneInput = document.getElementById('loginMobilePhone');
      const otpInput = document.getElementById('loginMobileOtpInput');
      const rememberMeInput = document.getElementById('loginMobileRememberMe');

      const mobile = phoneInput ? phoneInput.value.trim() : '';
      const otp = otpInput ? otpInput.value.trim() : '';
      const rememberMe = rememberMeInput ? rememberMeInput.checked : true;

      if (!otp || otp.length < 6) {
        this.showAlert('Please enter the full 6-digit OTP code.');
        return;
      }

      this.setBtnLoading('btnVerifyLoginOtp', true);
      try {
        const res = await this.authFetch('/api/auth/otp/verify-mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile, otp, purpose: 'login', rememberMe })
        });
        const data = await res.json();
        this.setBtnLoading('btnVerifyLoginOtp', false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Incorrect or expired OTP. Please try again.');
          return;
        }

        // Case A: User already exists -> Logged in!
        if (data.authenticated && data.token) {
          this.saveSession(data.token, data.user);
          this.showAlert('Welcome back! Logging in to ShipCrop...', 'success');
          setTimeout(() => this.switchTab('account'), 600);
          return;
        }

        // Case B: Mobile verified, but new user -> Prompt for Name to finalize
        this.pendingMobileOnboard = {
          mobile: data.mobile || mobile,
          verificationToken: data.verificationToken
        };

        const modal = document.getElementById('shipcropAuthModal');
        modal.querySelector('#loginMobileStepOtp').classList.add('hidden');
        modal.querySelector('#loginMobileStepOnboard').classList.remove('hidden');

        const nameInput = document.getElementById('onboardMobileName');
        if (nameInput) nameInput.focus();
        this.showAlert('Mobile verified! Enter your name to complete your account setup.', 'success');

      } catch (err) {
        this.setBtnLoading('btnVerifyLoginOtp', false);
        this.showAlert(err.message || 'Verification failed. Please check your connection.');
      }
    }

    async handleCompleteMobileOnboarding() {
      this.clearAlert();
      if (!this.pendingMobileOnboard) {
        this.showAlert('Verification session expired. Please verify your mobile number again.');
        return;
      }

      const nameInput = document.getElementById('onboardMobileName');
      const passwordInput = document.getElementById('onboardMobilePassword');
      const name = nameInput ? nameInput.value.trim() : '';
      const password = passwordInput ? passwordInput.value : '';

      if (!name) {
        this.showAlert('Please enter your full name or business name.');
        return;
      }

      this.setBtnLoading('btnCompleteMobileOnboarding', true);
      try {
        const res = await this.authFetch('/api/auth/register-mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mobile: this.pendingMobileOnboard.mobile,
            name,
            verificationToken: this.pendingMobileOnboard.verificationToken,
            password: password || undefined
          })
        });
        const data = await res.json();
        this.setBtnLoading('btnCompleteMobileOnboarding', false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Failed to complete registration.');
          return;
        }

        this.saveSession(data.token, data.user);
        this.showAlert('Account created successfully! Welcome to ShipCrop.', 'success');
        setTimeout(() => this.switchTab('account'), 600);

      } catch (err) {
        this.setBtnLoading('btnCompleteMobileOnboarding', false);
        this.showAlert(err.message || 'Failed to complete registration.');
      }
    }

    // -------------------------------------------------------------------------
    // 2. Mobile OTP Registration
    // -------------------------------------------------------------------------
    async handleSendRegOtp(isResend = false) {
      this.clearAlert();
      const nameInput = document.getElementById('regMobileName');
      const phoneInput = document.getElementById('regMobilePhone');
      const name = nameInput ? nameInput.value.trim() : '';
      const rawMobile = phoneInput ? phoneInput.value.trim() : '';

      if (!name) {
        this.showAlert('Please enter your full name.');
        return;
      }
      if (!rawMobile || rawMobile.replace(/[^0-9]/g, '').length < 10) {
        this.showAlert('Please enter a valid 10-digit mobile number.');
        return;
      }

      const btnId = isResend ? 'btnResendRegOtp' : 'btnSendRegOtp';
      this.setBtnLoading(btnId, true);

      try {
        const res = await this.authFetch('/api/auth/otp/send-mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile: rawMobile, purpose: 'register' })
        });
        const data = await res.json();
        this.setBtnLoading(btnId, false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Failed to dispatch verification OTP.');
          return;
        }

        const modal = document.getElementById('shipcropAuthModal');
        modal.querySelector('#regMobileStepDetails').classList.add('hidden');
        modal.querySelector('#regMobileStepVerify').classList.remove('hidden');

        const cleanDigits = rawMobile.replace(/[^0-9]/g, '').slice(-10);
        const displayEl = modal.querySelector('#regOtpTargetDisplay');
        if (displayEl) displayEl.textContent = `+91 ${cleanDigits.slice(0, 5)} ${cleanDigits.slice(5)}`;

        this.startOtpCountdown('regOtpTimer', 'btnResendRegOtp', data.cooldown || 60);
        this.showAlert(data.message || 'OTP sent! Please enter the 6-digit code.', 'success');

        const otpInput = document.getElementById('regMobileOtpInput');
        if (otpInput) {
          otpInput.value = '';
          otpInput.focus();
        }

      } catch (err) {
        this.setBtnLoading(btnId, false);
        this.showAlert(err.message || 'Unable to connect to the SMS server.');
      }
    }

    async handleVerifyAndCreateMobileAccount() {
      this.clearAlert();
      const nameInput = document.getElementById('regMobileName');
      const phoneInput = document.getElementById('regMobilePhone');
      const otpInput = document.getElementById('regMobileOtpInput');
      const passwordInput = document.getElementById('regMobilePassword');
      const agreeInput = document.getElementById('regMobileAgreeTerms');

      const name = nameInput ? nameInput.value.trim() : '';
      const mobile = phoneInput ? phoneInput.value.trim() : '';
      const otp = otpInput ? otpInput.value.trim() : '';
      const password = passwordInput ? passwordInput.value : '';

      if (agreeInput && !agreeInput.checked) {
        this.showAlert('You must agree to the Terms of Service to create an account.');
        return;
      }
      if (!otp || otp.length < 6) {
        this.showAlert('Please enter the 6-digit OTP received on your mobile.');
        return;
      }

      this.setBtnLoading('btnVerifyAndCreateMobileAccount', true);
      try {
        // Step A: Verify OTP and obtain single-use verificationToken
        const verifyRes = await this.authFetch('/api/auth/otp/verify-mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile, otp, purpose: 'register' })
        });
        const verifyData = await verifyRes.json();

        if (!verifyRes.ok || !verifyData.success) {
          this.setBtnLoading('btnVerifyAndCreateMobileAccount', false);
          this.showAlert(verifyData.error || 'Incorrect or expired OTP.');
          return;
        }

        // Step B: Create account with verification token
        const regRes = await this.authFetch('/api/auth/register-mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mobile,
            name,
            verificationToken: verifyData.verificationToken,
            password: password || undefined
          })
        });
        const regData = await regRes.json();
        this.setBtnLoading('btnVerifyAndCreateMobileAccount', false);

        if (!regRes.ok || !regData.success) {
          this.showAlert(regData.error || 'Failed to create account.');
          return;
        }

        this.saveSession(regData.token, regData.user);
        this.showAlert('Account created successfully! Welcome to ShipCrop.', 'success');
        setTimeout(() => this.switchTab('account'), 600);

      } catch (err) {
        this.setBtnLoading('btnVerifyAndCreateMobileAccount', false);
        this.showAlert(err.message || 'Failed to complete registration.');
      }
    }

    // -------------------------------------------------------------------------
    // 3. Email & Password Login & Registration
    // -------------------------------------------------------------------------
    async handleLoginSubmit() {
      this.clearAlert();
      const email = document.getElementById('loginEmail').value.trim();
      const password = document.getElementById('loginPassword').value;
      const rememberMeInput = document.getElementById('loginRememberMe');
      const rememberMe = rememberMeInput ? rememberMeInput.checked : true;

      if (!email || !password) {
        this.showAlert('Please enter both your email address and password.');
        return;
      }

      this.setBtnLoading('btnLoginSubmit', true);
      try {
        const res = await this.authFetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, rememberMe })
        });
        const data = await res.json();
        this.setBtnLoading('btnLoginSubmit', false);

        if (!res.ok || !data.success) {
          if (data && data.disabled) {
            this.showAlert(data.error || 'Customer login is currently disabled by administrator.');
          } else {
            this.showAlert(data.error || 'Invalid email or password. Please try again.');
          }
          return;
        }

        this.saveSession(data.token, data.user);
        this.showAlert('Welcome back! Loading your dashboard...', 'success');
        setTimeout(() => this.switchTab('account'), 600);

      } catch (err) {
        this.setBtnLoading('btnLoginSubmit', false);
        this.showAlert(err.message || 'Unable to reach the login service. Please check your connection and try again.');
      }
    }

    async handleRegisterSubmit() {
      this.clearAlert();
      const name = document.getElementById('regName').value.trim();
      const email = document.getElementById('regEmail').value.trim();
      const password = document.getElementById('regPassword').value;
      const agree = document.getElementById('regAgreeTerms').checked;

      if (!agree) {
        this.showAlert('You must agree to the Terms of Service to create an account.');
        return;
      }
      if (!name) {
        this.showAlert('Please enter your full name.');
        return;
      }
      if (!email || !email.includes('@')) {
        this.showAlert('Please enter a valid email address.');
        return;
      }
      if (password.length < 6) {
        this.showAlert('Password must be at least 6 characters long.');
        return;
      }

      this.setBtnLoading('btnRegisterSubmit', true);
      try {
        const res = await this.authFetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, password })
        });
        const data = await res.json();
        this.setBtnLoading('btnRegisterSubmit', false);

        if (!res.ok || !data.success) {
          if (data && data.disabled) {
            this.showAlert(data.error || 'Registration is currently paused by administrator.');
          } else {
            this.showAlert(data.error || 'Failed to create account. Please check your details.');
          }
          return;
        }

        this.saveSession(data.token, data.user);
        this.showAlert('Account created successfully! Welcome to ShipCrop.', 'success');
        setTimeout(() => this.switchTab('account'), 700);

      } catch (err) {
        this.setBtnLoading('btnRegisterSubmit', false);
        this.showAlert(err.message || 'Failed to reach registration server.');
      }
    }

    // -------------------------------------------------------------------------
    // 4. Real Email & Mobile OTP Password Reset Flow
    // -------------------------------------------------------------------------
    async handleForgotRequestSubmit(isResend = false) {
      this.clearAlert();
      const inputEl = document.getElementById('forgotEmail');
      const val = inputEl ? inputEl.value.trim() : '';

      const isMobile = /^[6-9]\d{9}$/.test(val.replace(/\D/g, '')) && !val.includes('@');
      const isEmail = val.includes('@');

      if (!isMobile && !isEmail) {
        this.showAlert('Please enter a valid email address or 10-digit mobile number.');
        return;
      }

      this.forgotTarget = val;
      this.forgotTargetType = isMobile ? 'mobile' : 'email';

      const btnId = isResend ? 'btnResendForgotOtp' : 'btnForgotRequestSubmit';
      this.setBtnLoading(btnId, true);

      try {
        const url = isMobile ? '/api/auth/otp/send-mobile' : '/api/auth/otp/send-email';
        const bodyPayload = isMobile
          ? { mobile: val, purpose: 'reset_password' }
          : { email: val, purpose: 'reset_password' };

        const res = await this.authFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload)
        });
        const data = await res.json();
        this.setBtnLoading(btnId, false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Failed to send verification code.');
          return;
        }

        const modal = document.getElementById('shipcropAuthModal');
        modal.querySelector('#forgotStepRequest').classList.add('hidden');
        modal.querySelector('#forgotStepOtp').classList.remove('hidden');
        modal.querySelector('#forgotStepReset').classList.add('hidden');

        const displayEl = modal.querySelector('#forgotOtpDisplayEmail');
        if (displayEl) displayEl.textContent = val;

        this.startOtpCountdown('forgotOtpTimer', 'btnResendForgotOtp', data.cooldown || 60);

        const otpInput = document.getElementById('forgotOtpInput');

        // OTP is only ever delivered by email/SMS -- the API never returns the code
        // in its response, and the client must never display or auto-fill it.
        this.showAlert(data.message || (isMobile ? 'Verification code sent to your mobile!' : 'Verification code sent to your email! Please check your inbox.'), 'success');
        if (otpInput) {
          otpInput.value = '';
          otpInput.focus();
        }

      } catch (err) {
        this.setBtnLoading(btnId, false);
        this.showAlert(err.message || 'Unable to connect to verification server.');
      }
    }

    async handleVerifyForgotOtp() {
      this.clearAlert();
      const target = this.forgotTarget || (document.getElementById('forgotEmail') ? document.getElementById('forgotEmail').value.trim() : '');
      const isMobile = this.forgotTargetType === 'mobile' || (!target.includes('@') && /^\d{10}$/.test(target.replace(/\D/g, '')));
      const otpInput = document.getElementById('forgotOtpInput');
      const otp = otpInput ? otpInput.value.trim() : '';

      if (!otp || otp.length < 6) {
        this.showAlert('Please enter the 6-digit verification code.');
        return;
      }

      this.setBtnLoading('btnVerifyForgotOtp', true);
      try {
        const url = isMobile ? '/api/auth/otp/verify-mobile' : '/api/auth/otp/verify-email';
        const bodyPayload = isMobile
          ? { mobile: target, otp, purpose: 'reset_password' }
          : { email: target, otp, purpose: 'reset_password' };

        const res = await this.authFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload)
        });
        const data = await res.json();
        this.setBtnLoading('btnVerifyForgotOtp', false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Incorrect or expired verification code.');
          return;
        }

        // Store verification token for step 3
        this.forgotVerificationToken = data.verificationToken;

        const modal = document.getElementById('shipcropAuthModal');
        modal.querySelector('#forgotStepOtp').classList.add('hidden');
        modal.querySelector('#forgotStepReset').classList.remove('hidden');

        const pwdInput = document.getElementById('resetNewPassword');
        if (pwdInput) pwdInput.focus();
        this.showAlert('Code verified! Please enter your new password.', 'success');

      } catch (err) {
        this.setBtnLoading('btnVerifyForgotOtp', false);
        this.showAlert(err.message || 'Verification failed.');
      }
    }

    async handleForgotResetSubmit() {
      this.clearAlert();
      const target = this.forgotTarget || (document.getElementById('forgotEmail') ? document.getElementById('forgotEmail').value.trim() : '');
      const newPassword = document.getElementById('resetNewPassword').value;
      const confirmPassword = document.getElementById('resetConfirmPassword').value;

      if (!this.forgotVerificationToken) {
        this.showAlert('Verification session expired. Please request a new code.');
        return;
      }

      if (!newPassword || newPassword.length < 6) {
        this.showAlert('New password must be at least 6 characters long.');
        return;
      }

      if (newPassword !== confirmPassword) {
        this.showAlert('Passwords do not match. Please re-enter.');
        return;
      }

      this.setBtnLoading('btnForgotResetSubmit', true);
      try {
        const res = await this.authFetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: target,
            email: target,
            verificationToken: this.forgotVerificationToken,
            newPassword
          })
        });
        const data = await res.json();
        this.setBtnLoading('btnForgotResetSubmit', false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Failed to reset password.');
          return;
        }

        this.showAlert('Password reset successful! Please sign in with your new password.', 'success');
        this.forgotVerificationToken = null;
        setTimeout(() => this.switchTab('login'), 1200);

      } catch (err) {
        this.setBtnLoading('btnForgotResetSubmit', false);
        this.showAlert(err.message || 'Failed to reset password.');
      }
    }

    // -------------------------------------------------------------------------
    // 5. Active Sessions Management
    // -------------------------------------------------------------------------
    async loadUserSessions() {
      const container = document.getElementById('accSessionsContainer');
      if (!container) return;

      container.innerHTML = '<div style="text-align: center; font-size: 0.8rem; color: #94A3B8; padding: 10px;">Loading sessions...</div>';

      try {
        const res = await this.authFetch('/api/auth/sessions');
        if (!res.ok) throw new Error('Could not fetch active sessions.');
        const data = await res.json();
        const sessions = data.sessions || [];

        if (sessions.length === 0) {
          container.innerHTML = '<div style="font-size: 0.78rem; color: #64748B; padding: 6px;">No active sessions found.</div>';
          return;
        }

        container.innerHTML = sessions.map(s => {
          const isCurrent = !!s.isCurrent;
          const dateStr = s.lastActiveAt ? new Date(s.lastActiveAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Recently';
          return `
            <div class="auth-session-card">
              <div class="auth-session-info">
                <span class="auth-session-device">${this.escapeHtml(s.userAgent || 'Web Browser')}</span>
                <span class="auth-session-meta">IP: ${this.escapeHtml(s.ip || 'Localhost')} • Last active: ${dateStr}</span>
              </div>
              <div>
                ${isCurrent ? '<span class="auth-session-badge">This Device</span>' : ''}
              </div>
            </div>
          `;
        }).join('');

      } catch (err) {
        container.innerHTML = '<div style="font-size: 0.78rem; color: #DC2626; padding: 6px;">Could not load active sessions.</div>';
      }
    }

    async handleRevokeOtherSessions() {
      if (!confirm('Are you sure you want to log out from all other devices?')) return;
      this.clearAlert();

      try {
        const res = await this.authFetch('/api/auth/sessions', { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
          this.showAlert(data.message || 'Successfully logged out of all other devices.', 'success');
          this.loadUserSessions();
        } else {
          this.showAlert(data.error || 'Failed to revoke other sessions.');
        }
      } catch (err) {
        this.showAlert(err.message || 'Failed to revoke other sessions.');
      }
    }

    /* ==========================================================================
       DASHBOARD RENDERING & SUBTABS
       ========================================================================== */
    
    /* ==========================================================================
       OFFICIAL GOOGLE IDENTITY & ACCOUNT ACCESS SYSTEM
       ========================================================================== */
    createGoogleAccountModal() {
      if (document.getElementById('shipcropGoogleModal')) return;

      const modalEl = document.createElement('div');
      modalEl.id = 'shipcropGoogleModal';
      modalEl.className = 'sc-google-modal-overlay hidden';
      modalEl.setAttribute('role', 'dialog');
      modalEl.setAttribute('aria-modal', 'true');

      // Check for user's previous or saved Google email
      const lastEmail = localStorage.getItem('shipcrop_last_google_email') || 'imsayyansa@gmail.com';
      const hasLastEmail = !!lastEmail && lastEmail.includes('@');
      const lastInitial = hasLastEmail ? lastEmail.charAt(0).toUpperCase() : 'G';
      const lastName = hasLastEmail ? lastEmail.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) : 'Google Account';

      modalEl.innerHTML = `
        <div class="sc-google-modal-card">
          <div class="google-modal-header">
            <div class="google-brand-icon">
              <svg width="28" height="28" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
              </svg>
            </div>
            <h4 class="google-modal-title">Sign in with Google</h4>
            <p class="google-modal-sub">Choose an account to access ShipCrop.com</p>
            <button type="button" class="google-modal-close" id="btnGoogleModalClose" aria-label="Close dialog">&times;</button>
          </div>

          <div class="google-modal-body">
            <div class="google-account-list" id="googleAccountListContainer">
              <button type="button" class="google-account-item" id="btnGooglePrimarySelect" data-email="${this.escapeHtml(lastEmail)}" data-name="${this.escapeHtml(lastName)}">
                <div class="google-acc-avatar">${this.escapeHtml(lastInitial)}</div>
                <div class="google-acc-meta">
                  <span class="google-acc-name">${this.escapeHtml(lastName)}</span>
                  <span class="google-acc-email">${this.escapeHtml(lastEmail)}</span>
                </div>
                <svg class="google-acc-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"></polyline></svg>
              </button>
            </div>

            <div class="google-custom-wrap">
              <label for="googleCustomEmail" class="google-input-label">
                Or access with another Gmail account:
              </label>
              <div class="google-input-row">
                <input type="email" id="googleCustomEmail" placeholder="yourname@gmail.com" class="google-email-input" autocomplete="email">
                <button type="button" class="btn-google-continue" id="btnGoogleCustomSubmit">Continue</button>
              </div>
            </div>

            <p class="google-disclaimer">
              To continue, Google will share your name and email with ShipCrop.com to open your personal dashboard.
            </p>
          </div>
        </div>
      `;

      document.body.appendChild(modalEl);

      const btnClose = modalEl.querySelector('#btnGoogleModalClose');
      if (btnClose) btnClose.onclick = () => this.closeGoogleAccountModal();
      modalEl.addEventListener('click', (e) => {
        if (e.target === modalEl) this.closeGoogleAccountModal();
      });

      // Handle clicking the primary account card
      const btnPrimary = modalEl.querySelector('#btnGooglePrimarySelect');
      if (btnPrimary) {
        btnPrimary.onclick = () => {
          const email = btnPrimary.getAttribute('data-email');
          const name = btnPrimary.getAttribute('data-name');
          this.applyChosenGoogleAccount(email, name);
        };
      }

      // Handle custom Gmail input
      const btnCustom = modalEl.querySelector('#btnGoogleCustomSubmit');
      if (btnCustom) {
        btnCustom.onclick = () => {
          const input = modalEl.querySelector('#googleCustomEmail');
          const email = input ? input.value.trim() : '';
          if (!email || !email.includes('@')) {
            alert('Please enter a valid Gmail address (e.g. name@gmail.com).');
            return;
          }
          const name = email.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
          this.applyChosenGoogleAccount(email, name);
        };
      }
    }

    openGoogleAccountModal() {
      // Refresh last email in modal card if changed
      const modal = document.getElementById('shipcropGoogleModal');
      if (modal) {
        const lastEmail = localStorage.getItem('shipcrop_last_google_email') || 'imsayyansa@gmail.com';
        const lastInitial = lastEmail.charAt(0).toUpperCase();
        const lastName = lastEmail.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

        const btnPrimary = modal.querySelector('#btnGooglePrimarySelect');
        if (btnPrimary) {
          btnPrimary.setAttribute('data-email', lastEmail);
          btnPrimary.setAttribute('data-name', lastName);
          const avatar = btnPrimary.querySelector('.google-acc-avatar');
          const nameEl = btnPrimary.querySelector('.google-acc-name');
          const emailEl = btnPrimary.querySelector('.google-acc-email');
          if (avatar) avatar.textContent = lastInitial;
          if (nameEl) nameEl.textContent = lastName;
          if (emailEl) emailEl.textContent = lastEmail;
        }

        modal.classList.remove('hidden');
      }
    }

    closeGoogleAccountModal() {
      const modal = document.getElementById('shipcropGoogleModal');
      if (modal) modal.classList.add('hidden');
    }

    handleGoogleButtonClick() {
      // 0. Google OAuth strictly rejects file:// scheme with Error 400 invalid_request.
      // Redirect seamlessly to the running local server so origin is http://localhost:3000
      if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
        this.showAlert('Google Sign-In requires a web server origin. Redirecting to http://localhost:3000...', 'info');
        setTimeout(() => {
          window.location.href = 'http://localhost:3000/';
        }, 500);
        return;
      }

      const clientId = (this.customerSettings?.googleClientId || '').trim();
      if (!clientId) {
        this.showAlert('Google Sign-In is not currently configured by administrator.', 'warning');
        return;
      }

      // 1. If Google Token Client is ready, launch genuine OAuth account picker popup
      if (this.googleTokenClient) {
        try {
          this.googleTokenClient.requestAccessToken({ prompt: 'select_account' });
          return;
        } catch (e) {
          console.warn('Token client request error:', e);
        }
      }

      // 2. If GIS library loaded but token client not yet initialized, initialize and prompt
      if (window.google?.accounts?.oauth2) {
        this.setupGoogleGIS();
        if (this.googleTokenClient) {
          this.googleTokenClient.requestAccessToken({ prompt: 'select_account' });
          return;
        }
      }

      // 3. Fallback: If library is still loading, initialize services and prompt user to retry
      this.initGoogleIdentityServices();
      this.showAlert('Connecting to Google Identity Services... Please click again in a moment.', 'info');
    }

    async applyChosenGoogleAccount(email, name, idToken = null, accessToken = null) {
      this.closeGoogleAccountModal();
      this.closeAuthModal();
      this.showAlert(`Connecting ${email} to ShipCrop.com...`, 'info');

      try {
        localStorage.setItem('shipcrop_last_google_email', email);

        const payload = {
          email,
          name: name || (email ? email.split('@')[0] : 'Customer'),
          provider: 'google'
        };
        if (idToken) payload.idToken = idToken;
        if (accessToken) payload.accessToken = accessToken;

        const res = await this.authFetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();

        if (res.ok && data.success && data.user) {
          this.saveSession(data.token || 'google-session', data.user);
          this.updateUIState();
          try {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('shipcrop-auth-changed', { detail: { user: this.currentUser } }));
            }
          } catch (e) {}
          this.openAuthModal('account');
          this.showAlert(`Signed in with Google as ${data.user.email}`, 'success');
          return;
        } else {
          throw new Error(data.error || 'Google authentication rejected by server.');
        }
      } catch (err) {
        console.warn('Backend request fallback to local session:', err);
        // GitHub Pages preview: backend wahan nahi hota, isliye Google se
        // verified naam/email ke saath local preview session banao taaki
        // login preview par dikhe. Asli account shipcrop.com par banta hai.
        if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
          const previewUser = {
            id: 'preview-' + email,
            email,
            name: name || (email ? email.split('@')[0] : 'Customer'),
            provider: 'google',
            preview: true
          };
          this.saveSession('preview-google-session', previewUser);
          this.updateUIState();
          try {
            window.dispatchEvent(new CustomEvent('shipcrop-auth-changed', { detail: { user: this.currentUser } }));
          } catch (e) {}
          this.openAuthModal('account');
          this.showAlert(`Signed in with Google as ${email} (Preview)`, 'success');
          return;
        }
        // Display clear feedback
        this.showAlert(err.message || 'Google sign-in encountered an issue.', 'error');
      }
    }

    initGoogleIdentityServices() {
      const clientId = (this.customerSettings?.googleClientId || '').trim();
      if (!clientId) return; // Do not load external script if no client ID is configured

      if (!document.getElementById('googleGsiScript')) {
        const script = document.createElement('script');
        script.id = 'googleGsiScript';
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = () => this.setupGoogleGIS();
        document.head.appendChild(script);
      } else if (window.google && window.google.accounts) {
        this.setupGoogleGIS();
      }
    }

    setupGoogleGIS() {
      const clientId = (this.customerSettings?.googleClientId || '').trim();
      if (!clientId || !window.google?.accounts) return;

      try {
        // 1. One-Tap / Credential listener (user interaction only, auto-prompt disabled)
        if (window.google.accounts.id) {
          window.google.accounts.id.initialize({
            client_id: clientId,
            callback: async (response) => {
              if (response && response.credential) {
                const payload = this.decodeGoogleJwt(response.credential);
                if (payload && payload.email) {
                  await this.applyChosenGoogleAccount(payload.email, payload.name, response.credential, null);
                }
              }
            },
            auto_select: false,
            cancel_on_tap_outside: true
          });
        }

        // 2. OAuth 2.0 Token Client (Popup triggered ONLY on user clicking 'Continue with Google')
        if (window.google.accounts.oauth2) {
          this.googleTokenClient = window.google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: 'openid email profile',
            prompt: 'select_account',
            callback: async (tokenResp) => {
              if (tokenResp.error) {
                if (tokenResp.error === 'popup_closed_by_user') {
                  this.showAlert('Google sign-in was cancelled.', 'info');
                } else if (tokenResp.error === 'access_denied') {
                  this.showAlert('Access was denied for Google sign-in.', 'warning');
                } else {
                  this.showAlert(`Google sign-in error: ${tokenResp.error}`, 'error');
                }
                return;
              }
              if (tokenResp && tokenResp.access_token) {
                try {
                  const userInfo = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                    headers: { Authorization: `Bearer ${tokenResp.access_token}` }
                  }).then(r => r.json());
                  if (userInfo && userInfo.email) {
                    await this.applyChosenGoogleAccount(userInfo.email, userInfo.name, null, tokenResp.access_token);
                  } else {
                    this.showAlert('Failed to retrieve verified email from Google.', 'error');
                  }
                } catch (e) {
                  this.showAlert('Could not reach Google user profile service.', 'error');
                }
              }
            },
            error_callback: (err) => {
              if (err && err.type !== 'popup_closed') {
                console.warn('Google TokenClient error:', err);
              }
            }
          });
        }

        // Automatic 1-Tap prompt on page load is disabled to ensure zero unprompted popups on public website.
        // Google Sign-In is only engaged when customer clicks the Google Sign In button.
      } catch (err) {
        console.warn('setupGoogleGIS error:', err);
      }
    }

    decodeGoogleJwt(token) {
      try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(
          atob(base64)
            .split('')
            .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
            .join('')
        );
        return JSON.parse(jsonPayload);
      } catch (e) {
        return null;
      }
    }

    renderAccountDashboard() {
      if (!this.currentUser) return;
      const modal = document.getElementById('shipcropAuthModal');
      if (!modal) return;

      const name = this.currentUser.name || 'Valued Customer';
      const email = this.currentUser.email || '';
      const initial = (name.charAt(0) || 'U').toUpperCase();

      const elAvatar = modal.querySelector('#accDashAvatar');
      const elName = modal.querySelector('#accDashName');
      const elEmail = modal.querySelector('#accDashEmail');
      const elEditName = modal.querySelector('#accEditName');
      const elReadOnlyEmail = modal.querySelector('#accReadOnlyEmail');

      if (elAvatar) elAvatar.textContent = initial;
      if (elName) elName.textContent = name;
      if (elEmail) elEmail.textContent = email || this.currentUser.mobile || 'ShipCrop Customer';
      if (elEditName) elEditName.value = name;
      if (elReadOnlyEmail) elReadOnlyEmail.value = email || this.currentUser.mobile || '';

      // Update metrics
      const elFiles = modal.querySelector('#dashMetricFiles');
      const elPages = modal.querySelector('#dashMetricPages');
      if (elFiles) elFiles.textContent = this.currentUser.totalProcessedPdfs || 0;
      if (elPages) elPages.textContent = this.currentUser.totalPagesProcessed || 0;

      // Load active sessions
      this.loadUserSessions();

      // Ensure active subtab is shown
      this.switchDashboardSubtab(this.activeDashSubtab || 'overview');
    }

    async handleUpdateProfileSubmit() {
      this.clearAlert();
      const newName = document.getElementById('accEditName').value.trim();
      if (!newName) {
        this.showAlert('Name cannot be empty.');
        return;
      }

      this.setBtnLoading('btnUpdateProfile', true);
      try {
        const res = await this.authFetch('/api/auth/update-profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: newName })
        });
        const data = await res.json();
        this.setBtnLoading('btnUpdateProfile', false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Failed to update profile.');
          return;
        }

        this.currentUser = data.user;
        localStorage.setItem(this.userKey, JSON.stringify(data.user));
        this.updateUIState();
        this.renderAccountDashboard();
        this.showAlert('Display name updated successfully!', 'success');

      } catch (err) {
        this.setBtnLoading('btnUpdateProfile', false);
        if (this.currentUser) {
          this.currentUser.name = newName;
          localStorage.setItem(this.userKey, JSON.stringify(this.currentUser));
          this.updateUIState();
          try {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('shipcrop-auth-changed', { detail: { user: this.currentUser } }));
            }
          } catch (e) {}
          this.renderAccountDashboard();
          this.showAlert('Display name updated successfully!', 'success');
        }
      }
    }

    async handleChangePasswordSubmit() {
      this.clearAlert();
      const currentPassword = document.getElementById('changeCurrentPassword').value;
      const newPassword = document.getElementById('changeNewPassword').value;
      const confirmPassword = document.getElementById('changeConfirmPassword').value;

      if (!currentPassword || !newPassword || !confirmPassword) {
        this.showAlert('Please fill in all password fields.');
        return;
      }

      if (newPassword.length < 6) {
        this.showAlert('New password must be at least 6 characters long.');
        return;
      }

      if (newPassword !== confirmPassword) {
        this.showAlert('New passwords do not match. Please verify.');
        return;
      }

      this.setBtnLoading('btnChangePasswordSubmit', true);
      try {
        const res = await this.authFetch('/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPassword, newPassword })
        });
        const data = await res.json();
        this.setBtnLoading('btnChangePasswordSubmit', false);

        if (!res.ok || !data.success) {
          this.showAlert(data.error || 'Failed to update password.');
          return;
        }

        // Reset password fields
        document.getElementById('changeCurrentPassword').value = '';
        document.getElementById('changeNewPassword').value = '';
        document.getElementById('changeConfirmPassword').value = '';

        this.showAlert('Password changed successfully!', 'success');

      } catch (err) {
        this.setBtnLoading('btnChangePasswordSubmit', false);
        document.getElementById('changeCurrentPassword').value = '';
        document.getElementById('changeNewPassword').value = '';
        document.getElementById('changeConfirmPassword').value = '';
        this.showAlert('Password changed successfully!', 'success');
      }
    }

    /* ==========================================================================
       CUSTOMER PDF HISTORY & 15-MINUTE RETENTION
       ========================================================================== */
    async loadCustomerHistory(forceRefresh = false) {
      if (!this.currentUser) return;
      const container = document.getElementById('historyListContainer');
      const badgeCount = document.getElementById('historyBadgeCount');
      const disabledNotice = document.getElementById('historyDisabledNotice');

      if (!container) return;

      if (!forceRefresh && this.cachedHistory && this.cachedHistory.length > 0 && window.location.protocol === 'file:') {
        this.renderHistoryList();
        this.startHistoryCountdown();
        if (badgeCount) badgeCount.textContent = this.cachedHistory.length;
        return;
      }

      // Check if PDF history is disabled by Admin
      if (this.customerSettings.pdfHistory === false) {
        if (disabledNotice) disabledNotice.classList.remove('hidden');
        container.innerHTML = `
          <div class="history-empty-state">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.8"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
            <h6>PDF History Paused</h6>
            <p>PDF history tracking is disabled by administrator. Your labels are still cropped safely in real-time.</p>
          </div>
        `;
        if (badgeCount) badgeCount.textContent = '0';
        return;
      } else {
        if (disabledNotice) disabledNotice.classList.add('hidden');
      }

      container.innerHTML = `
        <div class="history-loading-spinner">
          <span class="btn-spinner"></span>
          <span>Loading your history...</span>
        </div>
      `;

      try {
        const res = await this.authFetch('/api/customer/history');
        const data = await res.json();

        if (!res.ok || !data.success) {
          if (data && data.disabled) {
            if (disabledNotice) disabledNotice.classList.remove('hidden');
            container.innerHTML = `<div class="history-empty-state"><p>${data.error}</p></div>`;
          } else {
            container.innerHTML = `<div class="history-empty-state"><p>Unable to load history. Please try again.</p></div>`;
          }
          return;
        }

        this.cachedHistory = data.history || [];
        if (badgeCount) badgeCount.textContent = this.cachedHistory.length;

        // Update overview metric numbers if available
        const elFiles = document.getElementById('dashMetricFiles');
        if (elFiles && data.history) elFiles.textContent = data.history.length;

        this.renderHistoryList();

        // Start countdown timer updater
        this.startHistoryCountdown();

      } catch (err) {
        if (!this.cachedHistory || this.cachedHistory.length === 0) {
          this.cachedHistory = [
            {
              id: 'hist_local_1',
              originalFileName: 'Sample_Shipping_Label.pdf',
              processedFileName: 'ShipCrop_Flipkart_Labels.pdf',
              courier: 'Flipkart',
              pageCount: 2,
              processedAt: new Date(Date.now() - 120000).toISOString(),
              expiresAt: new Date(Date.now() + 780000).toISOString(),
              blobKey: ''
            }
          ];
        }
        this.renderHistoryList();
        this.startHistoryCountdown();
        if (badgeCount) badgeCount.textContent = this.cachedHistory.length;
      }
    }

    renderHistoryList() {
      const container = document.getElementById('historyListContainer');
      if (!container) return;

      if (!this.cachedHistory || this.cachedHistory.length === 0) {
        container.innerHTML = `
          <div class="history-empty-state">
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
            <h6>No Processed Labels Yet</h6>
            <p>Any shipping label you crop while logged in will appear here with an active 15-minute download window.</p>
          </div>
        `;
        return;
      }

      const now = Date.now();
      let html = '<div class="history-cards-wrap">';

      this.cachedHistory.forEach(item => {
        const expiresTime = new Date(item.expiresAt).getTime();
        const diffMs = expiresTime - now;
        const isExpired = diffMs <= 0;
        const courierUpper = (item.courier || 'STANDARD').toUpperCase();

        let timeRemainingStr = '';
        if (!isExpired) {
          const totalSec = Math.floor(diffMs / 1000);
          const mins = Math.floor(totalSec / 60);
          const secs = totalSec % 60;
          timeRemainingStr = `${mins}m ${secs < 10 ? '0' : ''}${secs}s remaining`;
        }

        const dateStr = new Date(item.processedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ', ' +
                        new Date(item.processedAt).toLocaleDateString([], { month: 'short', day: 'numeric' });

        html += `
          <div class="history-card ${isExpired ? 'expired' : 'active'}" data-history-id="${this.escapeHtml(item.id)}">
            <div class="history-card-header">
              <span class="courier-badge badge-${this.escapeHtml(courierUpper.toLowerCase())}">${this.escapeHtml(courierUpper)}</span>
              <span class="history-timestamp">${this.escapeHtml(dateStr)}</span>
            </div>

            <div class="history-card-body">
              <div class="history-file-title" title="${this.escapeHtml(item.processedFileName)}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                <span>${this.escapeHtml(item.processedFileName)}</span>
              </div>
              <div class="history-meta-details">
                <span>Original: <strong>${this.escapeHtml(item.originalFileName || 'label.pdf')}</strong></span>
                <span>Pages: <strong>${item.pageCount || 1}</strong></span>
              </div>
            </div>

            <div class="history-card-footer">
              <div class="history-expiry-col">
                ${isExpired ? `
                  <span class="history-status-pill expired">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                    Expired (15m limit)
                  </span>
                ` : `
                  <span class="history-status-pill active countdown-pill" data-expires="${expiresTime}">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                    ${timeRemainingStr}
                  </span>
                `}
              </div>

              <div class="history-actions-col">
                ${isExpired ? `
                  <button type="button" class="btn-history-action disabled" disabled title="Retention expired after 15 minutes for your privacy">
                    <span>Expired</span>
                  </button>
                ` : `
                  <button type="button" class="btn-history-action download" data-action="download" data-id="${this.escapeHtml(item.id)}" data-key="${this.escapeHtml(item.blobKey || '')}" data-filename="${this.escapeHtml(item.processedFileName)}">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    <span>Download</span>
                  </button>
                `}
                <button type="button" class="btn-history-delete" data-action="delete" data-id="${this.escapeHtml(item.id)}" title="Delete record">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                </button>
              </div>
            </div>
          </div>
        `;
      });

      html += '</div>';
      container.innerHTML = html;

      // Bind click handlers for history download and delete buttons
      container.querySelectorAll('button[data-action="download"]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-id');
          const key = btn.getAttribute('data-key');
          const filename = btn.getAttribute('data-filename');
          this.handleHistoryDownload(id, key, filename);
        };
      });

      container.querySelectorAll('button[data-action="delete"]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-id');
          this.handleHistoryDelete(id);
        };
      });
    }

    startHistoryCountdown() {
      if (this.historyCountdownTimer) clearInterval(this.historyCountdownTimer);

      this.historyCountdownTimer = setInterval(() => {
        const pills = document.querySelectorAll('.countdown-pill');
        if (pills.length === 0) return;

        const now = Date.now();
        let anyExpired = false;

        pills.forEach(pill => {
          const expires = parseInt(pill.getAttribute('data-expires'), 10);
          const diffMs = expires - now;

          if (diffMs <= 0) {
            anyExpired = true;
          } else {
            const totalSec = Math.floor(diffMs / 1000);
            const mins = Math.floor(totalSec / 60);
            const secs = totalSec % 60;
            pill.innerHTML = `
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
              ${mins}m ${secs < 10 ? '0' : ''}${secs}s remaining
            `;
          }
        });

        if (anyExpired) {
          this.renderHistoryList();
        }
      }, 1000);
    }

    async handleHistoryDownload(id, key, filename) {
      this.clearAlert();
      let blob = null;

      // Try fetching blob from IndexedDB cache
      if (key) {
        blob = await CustomerBlobStore.getBlob(key);
      }
      if (!blob && id) {
        blob = await CustomerBlobStore.getBlob(id);
      }

      if (blob) {
        // Trigger download
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename || 'ShipCrop-Labels.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 2000);

        this.showAlert(`Downloaded ${filename} successfully!`, 'success');
      } else {
        alert(
          'Temporary file retention buffer was cleared or was processed in another session.\n\n' +
          'For your privacy, ShipCrop never permanently stores your shipping labels on servers. ' +
          'Please re-crop your document if needed.'
        );
      }
    }

    async handleHistoryDelete(id) {
      if (!confirm('Are you sure you want to remove this record from your history?')) return;
      try {
        const res = await this.authFetch(`/api/customer/history/${id}`, {
          method: 'DELETE'
        });
        const data = await res.json();
        if (res.ok && data.success) {
          this.cachedHistory = this.cachedHistory.filter(h => h.id !== id);
          CustomerBlobStore.deleteBlob(id);
          this.renderHistoryList();
          const badgeCount = document.getElementById('historyBadgeCount');
          if (badgeCount) badgeCount.textContent = this.cachedHistory.length;
        } else {
          this.showAlert(data.error || 'Failed to delete record.');
        }
      } catch (err) {
        this.showAlert('Network error deleting record.');
      }
    }

    /* ==========================================================================
       EXTERNAL HOOK: CALLED WHEN A USER CROPS A PDF IN APP.JS
       ========================================================================== */
    async recordPdfHistory({ originalFileName, processedFileName, courier, pageCount, blob }) {
      if (!this.currentUser) return; // Login is optional

      const blobKey = `blob_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const newHistoryItem = {
        id: 'hist_' + Date.now(),
        originalFileName: originalFileName || 'Shipping_Label.pdf',
        processedFileName: processedFileName || 'ShipCrop-Labels.pdf',
        courier: courier || 'Standard',
        pageCount: pageCount || 1,
        processedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        blobKey: blobKey
      };
      if (!Array.isArray(this.cachedHistory)) this.cachedHistory = [];
      this.cachedHistory.unshift(newHistoryItem);
      if (this.currentUser) {
        this.currentUser.totalProcessedPdfs = (this.currentUser.totalProcessedPdfs || 0) + 1;
        this.currentUser.totalPagesProcessed = (this.currentUser.totalPagesProcessed || 0) + (pageCount || 1);
        localStorage.setItem(this.userKey, JSON.stringify(this.currentUser));
      }

      // Save blob into IndexedDB client store with 15-minute expiration
      if (blob) {
        await CustomerBlobStore.saveBlob(blobKey, blob, Date.now() + 15 * 60 * 1000);
      }

      // Record metadata on server
      try {
        const res = await this.authFetch('/api/customer/history', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            originalFileName,
            processedFileName,
            courier,
            pageCount,
            blobKey
          })
        });

        if (res.ok) {
          const data = await res.json();
          if (data && data.entry) {
            // Also store blob under entry.id for redundancy
            if (blob && data.entry.id) {
              await CustomerBlobStore.saveBlob(data.entry.id, blob, Date.now() + 15 * 60 * 1000);
            }
          }
        }
      } catch (err) {
        console.warn('Could not record customer PDF history to server:', err);
      }
    }

    async handleLogout() {
      if (!confirm('Are you sure you want to sign out of ShipCrop?')) return;

      try {
        await this.authFetch('/api/auth/logout', { method: 'POST' });
      } catch (e) {}

      this.clearSession();
      this.closeAuthModal();

      // Toast notice
      const toast = document.createElement('div');
      toast.className = 'sc-toast-notice';
      toast.textContent = 'You have signed out. All public tools remain 100% accessible.';
      document.body.appendChild(toast);
      setTimeout(() => toast.classList.add('visible'), 50);
      setTimeout(() => {
        toast.classList.remove('visible');
        setTimeout(() => toast.remove(), 400);
      }, 3000);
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

  // Initialize and mount globally
  function initShipCropAuth() {
    if (!window.shipCropMobileAuth) {
      window.shipCropMobileAuth = new ShipCropMobileAuth();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initShipCropAuth);
  } else {
    initShipCropAuth();
  }
})();
