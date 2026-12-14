// ============================================================================
// ShipCrop Admin Panel — JavaScript (admin.js)
// Version: 2026-11-19
// ============================================================================

'use strict';

// --- State ---
let adminToken = (typeof localStorage !== 'undefined' ? localStorage.getItem('sc_admin_token') : null);
let currentSection = 'dashboard';
let platformsData = [];
let toolsData = [];
let messagesData = [];
let usersData = [];
let allUploadedFiles = [];
let activeFileCategoryFilter = 'all';
let liveSyncTimer = null;
let currentEditPlatformIndex = -1;
let platformKeywords = [];
let currentReplyMessageId = null;
let seoData = {};
let activeMessageFilter = 'all';
let messageSearchDebounced = null;

// --- Section display names ---
const sectionTitles = {
  dashboard: 'Dashboard',
  settings: 'Site Settings',
  platforms: 'Platforms',
  tools: 'Tools',
  customers: 'Customer Settings',
  messages: 'Messages',
  'support-chats': 'Support Chats',
  files: 'File Manager',
  seo: 'SEO Manager',
  analytics: 'Analytics',
  security: 'Security',
};

// --- API Base URL resolver (supports direct file:// opening and localhost:3000) ---
function getApiBaseUrl() {
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'http://localhost:3000';
  }
  // GitHub preview par admin login live API se hoga
  if (typeof window !== 'undefined' && !window.location.hostname.endsWith('shipcrop.com') && window.location.hostname !== 'localhost') {
    return 'https://shipcrop.com';
  }
  return '';
}

// ============================================================================
// DOM READY
// ============================================================================
document.addEventListener('DOMContentLoaded', init);
document.addEventListener('DOMContentLoaded', function() {
  if (window.innerWidth > 767) return;
  document.querySelectorAll('#section-settings .sc-card').forEach(function(card, i) {
    if (i > 0) card.classList.add('sc-collapsed');
    const head = card.querySelector('.sc-card-header');
    if (head) head.addEventListener('click', function() { card.classList.toggle('sc-collapsed'); });
  });
});

async function init() {
  adminToken = localStorage.getItem('sc_admin_token');
  if (!adminToken) {
    const match = document.cookie.match(/(?:^|;\s*)sc_admin_token=([^;]+)/);
    if (match) {
      adminToken = decodeURIComponent(match[1]).trim();
      try { localStorage.setItem('sc_admin_token', adminToken); } catch (e) {}
    }
  }
  if (adminToken) {
    const ok = await verifySession();
    if (ok) { showApp(); return; }
  }
  showLogin();
  attachLoginHandlers();
}

// ============================================================================
// 1. AUTH FUNCTIONS
// ============================================================================

async function verifySession() {
  try {
    const data = await apiCall('/api/admin/verify');
    const usernameEl = document.getElementById('sidebarUsername');
    const uname = data.user?.username || data.username || 'admin';
    if (usernameEl) usernameEl.textContent = uname;
    return true;
  } catch (err) {
    // Only remove session if the server explicitly confirmed that the session is expired or revoked (401)
    if (err && (err.status === 401 || err.isAuthError)) {
      adminToken = null;
      try { localStorage.removeItem('sc_admin_token'); } catch (e) {}
      document.cookie = 'sc_admin_token=; Max-Age=0; path=/;';
      return false;
    }
    // If temporary network glitch, server restart, or file upload in progress:
    // DO NOT clear session or log out! Keep admin logged in.
    console.warn('Admin session verification deferred (server offline or updating):', err.message);
    return true;
  }
}

function showLogin() {
  const loginPage = document.getElementById('scLoginPage');
  const app = document.getElementById('scApp');
  if (loginPage) loginPage.style.display = '';
  if (app) app.style.display = 'none';
}

function showApp() {
  const loginPage = document.getElementById('scLoginPage');
  const app = document.getElementById('scApp');
  if (loginPage) loginPage.style.display = 'none';
  if (app) app.style.display = '';
  attachAppHandlers();
  startLiveSync();
  startAdminChatsPolling();
  const lastSection = localStorage.getItem('sc_last_section') || 'dashboard';
  navigateTo(lastSection);
}

function attachLoginHandlers() {
  const loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', handleLogin);
  }

  const togglePwd = document.getElementById('togglePassword');
  if (togglePwd) {
    togglePwd.addEventListener('click', () => {
      const pwdInput = document.getElementById('adminPassword');
      if (!pwdInput) return;
      const isText = pwdInput.type === 'text';
      pwdInput.type = isText ? 'password' : 'text';
      togglePwd.innerHTML = isText
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    });
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const usernameEl = document.getElementById('adminUsername');
  const passwordEl = document.getElementById('adminPassword');
  const errorEl = document.getElementById('loginError');
  const btnText = document.getElementById('loginBtnText');
  const btn = document.getElementById('loginBtn');

  if (errorEl) errorEl.style.display = 'none';

  const username = usernameEl ? usernameEl.value.trim() : '';
  const password = passwordEl ? passwordEl.value : '';

  if (!username || !password) {
    if (errorEl) { errorEl.textContent = 'Please enter username and password.'; errorEl.style.display = ''; }
    return;
  }

  if (btn) btn.disabled = true;
  if (btnText) btnText.textContent = 'Signing in…';

  try {
    const res = await fetch(getApiBaseUrl() + '/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || data.message || 'Login failed');
    adminToken = data.token;
    localStorage.setItem('sc_admin_token', adminToken);
    localStorage.setItem('sc_login_time', new Date().toLocaleString());
    try {
      document.cookie = 'sc_admin_token=' + encodeURIComponent(adminToken) + '; max-age=' + (30 * 86400) + '; path=/; SameSite=Lax';
    } catch (e) {}
    const uname = data.user?.username || data.username || username;
    const usEl = document.getElementById('sidebarUsername');
    if (usEl) usEl.textContent = uname;
    showApp();
  } catch (err) {
    if (errorEl) { errorEl.textContent = err.message || 'Invalid credentials. Please try again.'; errorEl.style.display = ''; }
  } finally {
    if (btn) btn.disabled = false;
    if (btnText) btnText.textContent = 'Sign In';
  }
}

function attachAppHandlers() {
  // Navigation
  document.querySelectorAll('.sc-nav-item[data-section]').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo(item.dataset.section);
      closeSidebar();
    });
  });

  // Hamburger
  const hamburger = document.getElementById('scHamburger');
  if (hamburger) {
    hamburger.addEventListener('click', (e) => {
      e.stopPropagation();
      const sidebar = document.getElementById('scSidebar');
      if (sidebar && (sidebar.classList.contains('open') || sidebar.classList.contains('sc-sidebar-open'))) {
        closeSidebar();
      } else {
        openSidebar();
      }
    });
  }

  // Sidebar overlay
  const overlay = document.getElementById('scSidebarOverlay');
  if (overlay) overlay.addEventListener('click', closeSidebar);

  // Sidebar close button
  const sidebarClose = document.getElementById('scSidebarClose');
  if (sidebarClose) sidebarClose.addEventListener('click', closeSidebar);

  // Logout
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);

  // Settings buttons
  const btnSaveDraft = document.getElementById('btnSaveDraft');
  if (btnSaveDraft) btnSaveDraft.addEventListener('click', saveSettingsDraft);

  const btnPublishSettings = document.getElementById('btnPublishSettings');
  if (btnPublishSettings) btnPublishSettings.addEventListener('click', publishSettings);

  const btnResetSettings = document.getElementById('btnResetSettings');
  if (btnResetSettings) btnResetSettings.addEventListener('click', resetSettings);

  // Email & SMTP configuration listeners
  const btnToggleSmtpPass = document.getElementById('btnToggleSmtpPass');
  if (btnToggleSmtpPass) {
    btnToggleSmtpPass.addEventListener('click', () => {
      const input = document.getElementById('settingSmtpPass');
      if (input) {
        input.type = input.type === 'password' ? 'text' : 'password';
      }
    });
  }

  const btnTestSmtp = document.getElementById('btnTestSmtp');
  if (btnTestSmtp) {
    btnTestSmtp.addEventListener('click', testSmtpConnection);
  }

  const btnSaveAiSettings = document.getElementById('btnSaveAiSettings');
  if (btnSaveAiSettings) btnSaveAiSettings.addEventListener('click', saveAiSettings);

  const btnAiToggleChat = document.getElementById('btnAiToggleChat');
  if (btnAiToggleChat) btnAiToggleChat.addEventListener('click', toggleAiForChat);

  // Platform reset
  const btnResetPlatforms = document.getElementById('btnResetPlatforms');
  if (btnResetPlatforms) btnResetPlatforms.addEventListener('click', resetPlatforms);

  // Platform modal
  const closePlatformModal = document.getElementById('closePlatformModal');
  if (closePlatformModal) closePlatformModal.addEventListener('click', hidePlatformModal);

  const cancelPlatformEdit = document.getElementById('cancelPlatformEdit');
  if (cancelPlatformEdit) cancelPlatformEdit.addEventListener('click', hidePlatformModal);

  const savePlatformEdit = document.getElementById('savePlatformEdit');
  if (savePlatformEdit) savePlatformEdit.addEventListener('click', savePlatform);

  // Keyword input
  const keywordInput = document.getElementById('keywordInput');
  if (keywordInput) {
    keywordInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = keywordInput.value.trim();
        if (val && !platformKeywords.includes(val)) {
          platformKeywords.push(val);
          renderKeywordTags();
        }
        keywordInput.value = '';
      }
    });
  }

  // Customer save
  const btnSaveCustomers = document.getElementById('btnSaveCustomers');
  if (btnSaveCustomers) btnSaveCustomers.addEventListener('click', saveCustomerSettings);

  // Messages
  const msgSearch = document.getElementById('msgSearch');
  if (msgSearch) {
    messageSearchDebounced = debounce(() => renderMessages(), 300);
    msgSearch.addEventListener('input', messageSearchDebounced);
  }

  document.querySelectorAll('.sc-tab[data-filter]').forEach(tab => {
    tab.addEventListener('click', () => {
      activeMessageFilter = tab.dataset.filter;
      document.querySelectorAll('.sc-tab[data-filter]').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      renderMessages();
    });
  });

  const btnMarkAllRead = document.getElementById('btnMarkAllRead');
  if (btnMarkAllRead) btnMarkAllRead.addEventListener('click', markAllMessagesRead);

  const btnDeleteResolved = document.getElementById('btnDeleteResolved');
  if (btnDeleteResolved) btnDeleteResolved.addEventListener('click', deleteResolvedMessages);

  // Reply modal
  const closeReplyModal = document.getElementById('closeReplyModal');
  if (closeReplyModal) closeReplyModal.addEventListener('click', hideReplyModal);

  const cancelReply = document.getElementById('cancelReply');
  if (cancelReply) cancelReply.addEventListener('click', hideReplyModal);

  const sendReply = document.getElementById('sendReply');
  if (sendReply) sendReply.addEventListener('click', handleSendReply);

  // File manager
  const uploadZone = document.getElementById('uploadZone');
  const fileInput = document.getElementById('fileInput');
  if (uploadZone) {
    uploadZone.addEventListener('click', () => fileInput && fileInput.click());
    uploadZone.addEventListener('dragover', (e) => { e.preventDefault(); uploadZone.classList.add('dragover'); });
    uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
    uploadZone.addEventListener('drop', (e) => {
      e.preventDefault();
      uploadZone.classList.remove('dragover');
      const files = e.dataTransfer.files;
      if (files.length) uploadFiles(files);
    });
  }
  if (fileInput) fileInput.addEventListener('change', () => { if (fileInput.files.length) uploadFiles(fileInput.files); });

  const btnRefreshFiles = document.getElementById('btnRefreshFiles');
  if (btnRefreshFiles) btnRefreshFiles.addEventListener('click', () => loadFiles());

  // File purpose selector options
  document.querySelectorAll('.sc-purpose-option').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.sc-purpose-option').forEach(c => {
        c.classList.remove('active');
        c.style.borderColor = '#cbd5e1';
        c.style.background = '#fff';
      });
      card.classList.add('active');
      card.style.borderColor = '#2563eb';
      card.style.background = '#eff6ff';
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = true;
    });
  });

  // File library category filter tabs
  document.querySelectorAll('#fileCategoryTabs button').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#fileCategoryTabs button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeFileCategoryFilter = btn.dataset.cat || 'all';
      renderFilesGrid(allUploadedFiles);
    });
  });

  const fileSearchInput = document.getElementById('fileSearchInput');
  if (fileSearchInput) {
    fileSearchInput.addEventListener('input', () => renderFilesGrid(allUploadedFiles));
  }

  // SEO
  const seoPageSelect = document.getElementById('seoPageSelect');
  if (seoPageSelect) seoPageSelect.addEventListener('change', fillSeoForm);

  const seoTitle = document.getElementById('seoTitle');
  if (seoTitle) seoTitle.addEventListener('input', () => updateSeoCount('seoTitle', 'seoTitleCount', 60));

  const seoDescription = document.getElementById('seoDescription');
  if (seoDescription) seoDescription.addEventListener('input', () => updateSeoCount('seoDescription', 'seoDescCount', 160));

  const btnSaveSeo = document.getElementById('btnSaveSeo');
  if (btnSaveSeo) btnSaveSeo.addEventListener('click', saveSeo);

  const btnRegenerateSitemap = document.getElementById('btnRegenerateSitemap');
  if (btnRegenerateSitemap) btnRegenerateSitemap.addEventListener('click', regenerateSitemap);

  // Analytics
  const btnRefreshAnalytics = document.getElementById('btnRefreshAnalytics');
  if (btnRefreshAnalytics) btnRefreshAnalytics.addEventListener('click', () => loadAnalytics());

  const btnRefreshAnalyticsTop = document.getElementById('btnRefreshAnalyticsTop');
  if (btnRefreshAnalyticsTop) btnRefreshAnalyticsTop.addEventListener('click', () => loadAnalytics());

  // Dashboard & Customer Refreshes
  const btnRefreshDashboard = document.getElementById('btnRefreshDashboard');
  if (btnRefreshDashboard) btnRefreshDashboard.addEventListener('click', () => loadDashboard());

  const btnRefreshUsers = document.getElementById('btnRefreshUsers');
  if (btnRefreshUsers) btnRefreshUsers.addEventListener('click', () => loadCustomers());

  const userSearchInput = document.getElementById('userSearchInput');
  if (userSearchInput) {
    userSearchInput.addEventListener('input', () => renderUsersTable(usersData));
  }

  // Security
  const changePasswordForm = document.getElementById('changePasswordForm');
  if (changePasswordForm) changePasswordForm.addEventListener('submit', handleChangePassword);

  // Support Chats handlers
  const btnRefreshAdminChats = document.getElementById('btnRefreshAdminChats');
  if (btnRefreshAdminChats) {
    btnRefreshAdminChats.addEventListener('click', () => loadSupportChats());
  }

  const btnAdminChatBack = document.getElementById('btnAdminChatBack');
  if (btnAdminChatBack) {
    btnAdminChatBack.addEventListener('click', () => closeAdminChatThread());
  }

  const adminChatSearch = document.getElementById('adminChatSearch');
  if (adminChatSearch) {
    adminChatSearch.addEventListener('input', () => {
      renderAdminChatsList(adminChatSearch.value);
    });
  }

  const adminChatReplyForm = document.getElementById('adminChatReplyForm');
  if (adminChatReplyForm) {
    adminChatReplyForm.addEventListener('submit', handleAdminSendReply);
  }

  const adminChatReplyInput = document.getElementById('adminChatReplyInput');
  const adminChatReplyCount = document.getElementById('adminChatReplyCount');
  if (adminChatReplyInput && adminChatReplyCount) {
    adminChatReplyInput.addEventListener('input', () => {
      adminChatReplyCount.textContent = `${adminChatReplyInput.value.length} / 1000`;
    });
  }
}

async function handleLogout() {
  if (liveSyncTimer) {
    clearInterval(liveSyncTimer);
    liveSyncTimer = null;
  }
  try {
    await apiCall('/api/admin/logout', { method: 'POST' });
  } catch { /* ignore */ }
  adminToken = null;
  try { localStorage.removeItem('sc_admin_token'); } catch (e) {}
  try { document.cookie = 'sc_admin_token=; Max-Age=0; path=/;'; } catch (e) {}
  showLogin();
}

function openSidebar() {
  const sidebar = document.getElementById('scSidebar');
  const overlay = document.getElementById('scSidebarOverlay');
  const hamburger = document.getElementById('scHamburger');
  if (sidebar) {
    sidebar.classList.add('open');
    sidebar.classList.add('sc-sidebar-open');
  }
  if (overlay) overlay.classList.add('active');
  if (hamburger) hamburger.classList.add('open');
  document.body.classList.add('sc-drawer-open');
  if (!window._scDrawerLock) { window._scDrawerLock = true;
    document.addEventListener('touchmove', function(e) {
      if (!document.body.classList.contains('sc-drawer-open')) return;
      if (!e.target.closest('.sc-sidebar-nav')) e.preventDefault();
    }, { passive: false });
  }
}

function closeSidebar() {
  const sidebar = document.getElementById('scSidebar');
  const overlay = document.getElementById('scSidebarOverlay');
  const hamburger = document.getElementById('scHamburger');
  if (sidebar) {
    sidebar.classList.remove('open');
    sidebar.classList.remove('sc-sidebar-open');
  }
  if (overlay) overlay.classList.remove('active');
  if (hamburger) hamburger.classList.remove('open');
  document.body.classList.remove('sc-drawer-open');
}

// ============================================================================
// 2. NAVIGATION
// ============================================================================

function navigateTo(section) {
  if (!sectionTitles[section]) section = 'dashboard';
  currentSection = section;

  // Hide all sections
  document.querySelectorAll('.sc-section').forEach(el => el.style.display = 'none');

  // Show target section
  const target = document.getElementById(`section-${section}`);
  if (target) target.style.display = '';

  // Update nav active state
  document.querySelectorAll('.sc-nav-item[data-section]').forEach(item => {
    item.classList.toggle('active', item.dataset.section === section);
  });

  // Update page title
  const pageTitle = document.getElementById('pageTitle');
  if (pageTitle) pageTitle.textContent = sectionTitles[section] || section;

  // On mobile screens, automatically close sidebar drawer
  closeSidebar();

  // Save to localStorage
  localStorage.setItem('sc_last_section', section);

  // Load section data
  loadSection(section);
}

// ============================================================================
// 3. SECTION LOADERS
// ============================================================================

function loadSection(name) {
  switch (name) {
    case 'dashboard': loadDashboard(); break;
    case 'settings': loadSettings(); break;
    case 'platforms': loadPlatforms(); break;
    case 'tools': loadTools(); break;
    case 'customers': loadCustomers(); break;
    case 'messages': loadMessages(); break;
    case 'support-chats': loadSupportChats(); break;
    case 'files': loadFiles(); break;
    case 'seo': loadSeo(); break;
    case 'analytics': loadAnalytics(); break;
    case 'security': loadSecurity(); break;
  }
}

async function loadDashboard() {
  showSpinner();
  try {
    const [statsRes, loginStatsRes] = await Promise.all([
      apiCall('/api/admin/stats').catch(err => {
        console.error('Failed to load stats:', err);
        return { error: err.message };
      }),
      apiCall('/api/admin/login-stats').catch(err => {
        console.error('Failed to load login stats:', err);
        return { error: err.message };
      }),
    ]);

    if (statsRes && statsRes.error && loginStatsRes && loginStatsRes.error) {
      showToast('Failed to load dashboard: ' + (statsRes.error || loginStatsRes.error), 'error');
    }

    const stats = (statsRes && statsRes.stats) ? statsRes.stats : (statsRes || {});
    const loginStats = (loginStatsRes && loginStatsRes.stats) ? loginStatsRes.stats : (loginStatsRes || {});
    renderDashboardStats(stats);
    renderServerStatus(stats);
    renderLoginTrends(loginStats);
  } catch (err) {
    showToast('Failed to load dashboard: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function loadSettings() {
  showSpinner();
  try {
    const settings = await apiCall('/api/site-info');
    fillSettingsForm(settings);
    loadAiSettings();
  } catch (err) {
    showToast('Failed to load settings: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}


async function loadAiSettings() {
  try {
    const res = await apiCall('/api/admin/ai-settings');
    const toggle = document.getElementById('aiReplyEnabled');
    const status = document.getElementById('aiKeyStatus');
    if (toggle) toggle.checked = !!(res && res.enabled);
    if (status) status.textContent = (res && res.keySaved) ? '— key saved ✓' : '— no key saved yet';
  } catch (e) { /* preview par purana API ho sakta hai */ }
}

async function saveAiSettings() {
  const toggle = document.getElementById('aiReplyEnabled');
  const keyInput = document.getElementById('aiGeminiKey');
  const btn = document.getElementById('btnSaveAiSettings');
  if (btn) btn.disabled = true;
  try {
    const res = await apiCall('/api/admin/ai-settings', {
      method: 'POST',
      body: JSON.stringify({ enabled: !!(toggle && toggle.checked), apiKey: keyInput ? keyInput.value.trim() : '' })
    });
    if (keyInput) keyInput.value = '';
    const status = document.getElementById('aiKeyStatus');
    if (status) status.textContent = (res && res.keySaved) ? '— key saved ✓' : '— no key saved yet';
    showToast(res && res.enabled ? 'AI auto reply is ON.' : 'AI settings saved.', 'success');
  } catch (err) {
    showToast('Failed to save AI settings: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

let activeChatAiEnabled = true;
async function toggleAiForChat() {
  if (!activeChatUserId) return;
  try {
    const res = await apiCall(`/api/admin/chats/${encodeURIComponent(activeChatUserId)}/ai-toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled: !activeChatAiEnabled })
    });
    if (res && res.conversation) renderAdminChatThread(res.conversation);
    showToast(!activeChatAiEnabled ? 'AI reply ON for this chat.' : 'AI reply OFF for this chat.', 'success');
  } catch (err) {
    showToast('Failed: ' + err.message, 'error');
  }
}

async function loadPlatforms() {
  showSpinner();
  try {
    const data = await apiCall('/api/platforms');
    platformsData = Array.isArray(data) ? data : (data.platforms || []);
    renderPlatformsTable();
  } catch (err) {
    showToast('Failed to load platforms: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function loadTools() {
  showSpinner();
  try {
    const data = await apiCall('/api/tools');
    toolsData = Array.isArray(data) ? data : (data.tools || []);
    renderToolsGrid();
  } catch (err) {
    showToast('Failed to load tools: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function loadCustomers(silent = false) {
  if (!silent) showSpinner();
  try {
    const [settings, usersRes] = await Promise.all([
      apiCall('/api/site-info'),
      apiCall('/api/admin/users').catch(() => ({ users: [], totalUsers: 0 })),
    ]);
    fillCustomerForm(settings);
    usersData = Array.isArray(usersRes.users) ? usersRes.users : [];

    const totalEl = document.getElementById('custTotalCount');
    const todayEl = document.getElementById('custTodayCount');
    if (totalEl) totalEl.textContent = usersRes.totalUsers ?? usersData.length;

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayCount = usersData.filter(u => u.lastLogin && u.lastLogin.slice(0, 10) === todayStr).length;
    if (todayEl) todayEl.textContent = todayCount;

    renderUsersTable(usersData);
  } catch (err) {
    showToast('Failed to load customer settings: ' + err.message, 'error');
  } finally {
    if (!silent) hideSpinner();
  }
}

function renderUsersTable(users) {
  const tbody = document.getElementById('customersTableBody');
  if (!tbody) return;

  const searchInput = document.getElementById('userSearchInput');
  const query = (searchInput ? searchInput.value : '').toLowerCase().trim();
  const list = Array.isArray(users) ? users : [];

  const filtered = list.filter(u => {
    if (!query) return true;
    const name = (u.name || '').toLowerCase();
    const email = (u.email || '').toLowerCase();
    const mobile = (u.mobile || '').toLowerCase();
    const id = (u.id || '').toLowerCase();
    return name.includes(query) || email.includes(query) || mobile.includes(query) || id.includes(query);
  });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:28px;color:var(--text-muted);">No customers found matching "${escapeHtml(query || 'active records')}".</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(u => {
    const name = u.name || 'ShipCrop Customer';
    const email = u.email || '—';
    const mobile = u.mobile || '—';
    const provider = u.provider || (u.mobile ? 'mobile' : (u.googleId ? 'google' : 'email'));
    let provBadge = '<span class="sc-badge" style="background:#e0f2fe;color:#0369a1;padding:3px 8px;">Email</span>';
    if (provider === 'google') provBadge = '<span class="sc-badge" style="background:#fef3c7;color:#b45309;padding:3px 8px;">Google</span>';
    else if (provider === 'mobile') provBadge = '<span class="sc-badge" style="background:#dcfce7;color:#15803d;padding:3px 8px;">Mobile OTP</span>';

    const createdAt = u.createdAt ? new Date(u.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
    const lastLogin = u.lastLogin ? formatRelativeTime(u.lastLogin) : 'Never';
    const loginsCount = u.loginsCount ?? 1;
    const pdfsCount = u.totalProcessedPdfs ?? 0;
    const isVerified = !!u.verified;

    return `
      <tr>
        <td>
          <div style="font-weight:600;color:var(--text-primary);font-size:13.5px;">${escapeHtml(name)}</div>
          <div style="font-size:11px;color:var(--text-muted);font-family:monospace;">${escapeHtml(u.id || '')}</div>
        </td>
        <td>
          <div style="font-size:13px;color:var(--text-primary);">${escapeHtml(email)}</div>
          ${mobile !== '—' ? `<div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">📱 ${escapeHtml(mobile)}</div>` : ''}
        </td>
        <td>${provBadge}</td>
        <td style="font-size:12px;color:var(--text-secondary);">${escapeHtml(createdAt)}</td>
        <td style="font-size:12px;font-weight:500;">${escapeHtml(lastLogin)}</td>
        <td style="font-weight:600;color:var(--primary);text-align:center;">${loginsCount}</td>
        <td style="font-weight:600;text-align:center;">${pdfsCount}</td>
        <td>
          <span class="sc-badge ${isVerified ? 'sc-badge-active' : 'sc-badge-disabled'}">
            ${isVerified ? '✓ Verified' : 'Standard'}
          </span>
        </td>
      </tr>
    `;
  }).join('');
}

function formatRelativeTime(iso) {
  if (!iso) return 'Never';
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    if (isNaN(diffMs)) return iso;
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHr = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHr / 24);

    if (diffSec < 60) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    if (diffDay < 7) return `${diffDay}d ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return iso;
  }
}

async function loadMessages() {
  showSpinner();
  try {
    const data = await apiCall('/api/messages');
    messagesData = Array.isArray(data) ? data : (data.messages || []);
    renderMessages();
    updateUnreadBadge();
  } catch (err) {
    showToast('Failed to load messages: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function loadFiles() {
  showSpinner();
  try {
    const data = await apiCall('/api/admin/uploads');
    allUploadedFiles = Array.isArray(data) ? data : (data.files || []);
    renderFilesGrid(allUploadedFiles);
  } catch (err) {
    showToast('Failed to load files: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function loadSeo() {
  showSpinner();
  try {
    const data = await apiCall('/api/admin/seo');
    seoData = (data && data.seo) ? data.seo : (data || {});
    const seoPageSelect = document.getElementById('seoPageSelect');
    if (seoPageSelect) fillSeoForm();
  } catch (err) {
    showToast('Failed to load SEO data: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function loadAnalytics(silent = false) {
  if (!silent) showSpinner();
  try {
    const [reports, loginStatsRes] = await Promise.all([
      apiCall('/api/admin/reports').catch(err => {
        console.error('Failed to load reports:', err);
        return {};
      }),
      apiCall('/api/admin/login-stats').catch(err => {
        console.error('Failed to load login stats:', err);
        return {};
      }),
    ]);
    const loginStats = (loginStatsRes && loginStatsRes.stats) ? loginStatsRes.stats : (loginStatsRes || {});
    renderAnalyticsStats(reports.summary || reports);
    renderPlatformShare(reports.marketplacesShare || reports.platformShare || []);
    renderToolsShare(reports.toolsShare || []);
    renderCourierShare(reports.courierShare || []);
    renderLocationShare(reports.locationShare || []);
    renderRecentEvents(reports.recentEvents || []);
    renderLoginTrendsDetailed(loginStats);
  } catch (err) {
    showToast('Failed to load analytics: ' + err.message, 'error');
  } finally {
    if (!silent) hideSpinner();
  }
}

function loadSecurity() {
  const sessionInfo = document.getElementById('sessionInfo');
  if (sessionInfo) {
    const masked = adminToken
      ? adminToken.substring(0, 8) + '•'.repeat(Math.min(adminToken.length - 12, 20)) + adminToken.slice(-4)
      : 'N/A';
    const storedTime = localStorage.getItem('sc_login_time') || 'Unknown';
    sessionInfo.innerHTML = `
      <div class="sc-form-group">
        <label class="sc-label">Session Token (masked)</label>
        <code style="display:block;padding:8px 12px;background:#f1f5f9;border-radius:6px;font-size:13px;word-break:break-all;">${escapeHtml(masked)}</code>
      </div>
      <div class="sc-form-group">
        <label class="sc-label">Logged In At</label>
        <div style="padding:8px 12px;background:#f1f5f9;border-radius:6px;font-size:13px;">${escapeHtml(storedTime)}</div>
      </div>
    `;
  }
  if (!localStorage.getItem('sc_login_time')) {
    localStorage.setItem('sc_login_time', new Date().toLocaleString());
  }
}

// ============================================================================
// 4. DASHBOARD RENDER
// ============================================================================

function renderDashboardStats(stats) {
  const el = document.getElementById('dashboardStats');
  if (!el) return;

  const s = stats || {};
  const totalUsers = s.totalUsers ?? 0;
  const todayLogins = s.todayLogins ?? 0;
  const totalLogins = s.totalLogins ?? 0;
  const totalLabels = s.totalLabelsProcessed ?? s.totalCrops ?? 0;
  const platforms = s.totalPlatforms ?? 4;
  const tools = s.totalTools ?? 10;
  const unread = s.unreadMessages ?? 0;
  const totalMessages = s.totalMessages ?? 0;

  el.innerHTML = `
    <div class="sc-stat-card">
      <div class="sc-stat-icon blue">
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      </div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${totalUsers}</div>
        <div class="sc-stat-label">Registered Customers</div>
        <div class="sc-stat-trend up" style="font-size:11px;">✓ Real Customer Accounts</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon green">
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>
      </div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${todayLogins}</div>
        <div class="sc-stat-label">Logged In Today</div>
        <div class="sc-stat-trend up" style="font-size:11px;">${totalLogins} Total Logins</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon purple">
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
      </div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${totalLabels}</div>
        <div class="sc-stat-label">Labels Processed</div>
        <div class="sc-stat-trend up" style="font-size:11px;">⚡ Live Thermal Crops</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon yellow">
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
      </div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${platforms}</div>
        <div class="sc-stat-label">Active Marketplaces</div>
        <div class="sc-stat-trend up" style="font-size:11px;">Meesho, Amazon, FK, HM</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon cyan">
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
      </div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${tools}</div>
        <div class="sc-stat-label">Active PDF Tools</div>
        <div class="sc-stat-trend up" style="font-size:11px;">Merge, Split, OrderFlow...</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon red">
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      </div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${unread}</div>
        <div class="sc-stat-label">Unread Messages</div>
        ${unread > 0 ? `<div class="sc-stat-trend down">● ${unread} Need Reply</div>` : `<div class="sc-stat-trend up">✓ Total: ${totalMessages}</div>`}
      </div>
    </div>
  `;
}

function renderServerStatus(stats) {
  const el = document.getElementById('serverStatus');
  if (!el) return;
  const s = stats || {};
  const status = s.serverStatus || 'running';
  const color = status === 'running' ? '#10b981' : '#ef4444';
  const memUsage = s.memoryUsage || '24 MB / 64 MB';
  const cpuUsage = s.cpuUsage || 'Normal (6%)';
  const runtimeVer = s.nodeVersion || 'v20.x (Node)';
  const storageMode = s.storageMode || s.env || 'Hostinger Synced';

  el.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">
      <span style="width:10px;height:10px;border-radius:50%;background:${color};display:inline-block;box-shadow:0 0 6px ${color};"></span>
      <strong style="color:var(--text-primary);font-size:14px;">Server: ${escapeHtml(status.charAt(0).toUpperCase() + status.slice(1))}</strong>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
      <div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:2px;">Memory</div>
        <div style="font-weight:600;font-size:14px;color:var(--text-primary);">${escapeHtml(String(memUsage))}</div>
      </div>
      <div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:2px;">CPU</div>
        <div style="font-weight:600;font-size:14px;color:var(--text-primary);">${escapeHtml(String(cpuUsage))}</div>
      </div>
      <div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:2px;">Runtime</div>
        <div style="font-weight:600;font-size:14px;color:var(--text-primary);">${escapeHtml(String(runtimeVer))}</div>
      </div>
      <div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:2px;">Environment</div>
        <div style="font-weight:600;font-size:14px;color:var(--text-primary);">${escapeHtml(String(storageMode))}</div>
      </div>
    </div>
  `;
}

function renderLoginTrends(loginStats) {
  const el = document.getElementById('loginTrendsChart');
  if (!el) return;
  const rawTrends = (loginStats && (loginStats.trends || loginStats.daily)) || [];
  let trends = rawTrends;
  if (!Array.isArray(trends) && typeof rawTrends === 'object') {
    trends = Object.keys(rawTrends).map(k => ({ date: k, count: rawTrends[k] }));
  }
  if (!trends || !trends.length) {
    trends = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - (i * 24 * 60 * 60 * 1000));
      trends.push({ date: d.toISOString().slice(5, 10), count: 0 });
    }
  }
  const max = Math.max(...trends.map(t => t.count || 0), 10);
  const total = trends.reduce((sum, t) => sum + (t.count || 0), 0);

  el.innerHTML = `
    <div style="display:flex;align-items:flex-end;gap:8px;height:100px;padding:10px 0;border-bottom:1px solid var(--border);">
      ${trends.slice(-7).map(t => {
        const count = t.count || 0;
        const pct = Math.max(10, Math.round((count / max) * 100));
        const barColor = count > 0 ? 'var(--primary)' : 'rgba(37, 99, 235, 0.25)';
        const dateShort = (t.date || '').slice(5) || t.date || '';
        return `
          <div style="flex:1;display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end;" title="${escapeHtml(t.date || '')}: ${count} logins">
            <span style="font-size:10px;color:var(--text-muted);margin-bottom:4px;font-weight:600;">${count}</span>
            <div style="width:100%;max-width:28px;background:${barColor};border-radius:4px 4px 0 0;height:${pct}%;transition:all .3s ease;"></div>
            <span style="font-size:10px;color:var(--text-muted);margin-top:6px;">${escapeHtml(dateShort)}</span>
          </div>
        `;
      }).join('')}
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:12px;color:var(--text-secondary);">
      <span>Last 7 Days Customer Activity</span>
      <span style="font-weight:600;color:var(--primary);">${total} Total Logins</span>
    </div>
  `;
}

// ============================================================================
// 5. SETTINGS
// ============================================================================

function fillSettingsForm(settings) {
  const s = settings || {};
  setVal('settingSiteTitle', s.siteTitle || s.title || '');
  setVal('settingSiteTagline', s.siteTagline || s.tagline || '');
  setVal('settingHeroHeading', s.heroHeading || '');
  setVal('settingHeroSubtitle', s.heroSubtitle || '');

  const ann = s.announcement || {};
  setChecked('settingAnnouncementEnabled', !!(s.announcementEnabled || ann.enabled));
  setVal('settingAnnouncementMessage', s.announcementMessage || ann.message || '');
  setVal('settingAnnouncementType', s.announcementType || ann.type || 'info');

  const tl = s.toolLock || {};
  setChecked('settingToolLockEnabled', !!(s.toolLockEnabled || tl.enabled));
  setVal('settingToolLockPassword', s.toolLockPassword || tl.password || '2026');
  setVal('settingDefaultMarketplace', s.defaultMarketplace || 'flipkart');

  // Marketplace checkboxes
  const mktList = s.activeMarketplaces || s.marketplaces || s.enabledMarketplaces || {};
  setChecked('mktAmazon', mktList.amazon !== false);
  setChecked('mktFlipkart', mktList.flipkart !== false);
  setChecked('mktHealthmug', mktList.healthmug !== false);
  setChecked('mktMeesho', mktList.meesho !== false);

  // Active Tools checkboxes
  const actTools = s.activeTools || {};
  setChecked('toolOrderflow', actTools.orderflow !== false);
  setChecked('toolMerge', actTools.merge !== false);
  setChecked('toolSplit', actTools.split !== false);
  setChecked('toolCrop', actTools.crop !== false);
  setChecked('toolPdf2img', actTools.pdf2img !== false);
  setChecked('toolImg2pdf', actTools.img2pdf !== false);

  // Unlocked tools
  const unlockedTools = tl.unlockedTools || s.unlockedTools || [];
  document.querySelectorAll('[name="unlockedTool"]').forEach(cb => {
    cb.checked = unlockedTools.includes(cb.value);
  });

  // Email & SMTP Configuration
  const em = s.emailSettings || {};
  setVal('settingSmtpHost', em.smtpHost || 'smtp.hostinger.com');
  setVal('settingSmtpPort', em.smtpPort || 465);
  setVal('settingSmtpUser', em.smtpUser || 'support@shipcrop.com');
  setVal('settingSmtpPass', em.smtpPass || '');
  setVal('settingSupportEmail', em.supportEmail || 'support@shipcrop.com');
  setVal('settingSupportName', em.supportName || 'ShipCrop Support');
}

function getSettingsFromForm() {
  const unlockedTools = [];
  document.querySelectorAll('[name="unlockedTool"]:checked').forEach(cb => unlockedTools.push(cb.value));

  return {
    siteTitle: getVal('settingSiteTitle'),
    siteTagline: getVal('settingSiteTagline'),
    heroHeading: getVal('settingHeroHeading'),
    heroSubtitle: getVal('settingHeroSubtitle'),
    announcement: {
      enabled: getChecked('settingAnnouncementEnabled'),
      message: getVal('settingAnnouncementMessage'),
      type: getVal('settingAnnouncementType')
    },
    toolLock: {
      enabled: getChecked('settingToolLockEnabled'),
      password: getVal('settingToolLockPassword'),
      unlockedTools
    },
    defaultMarketplace: getVal('settingDefaultMarketplace'),
    activeMarketplaces: {
      amazon: getChecked('mktAmazon'),
      flipkart: getChecked('mktFlipkart'),
      healthmug: getChecked('mktHealthmug'),
      meesho: getChecked('mktMeesho'),
    },
    activeTools: {
      orderflow: getChecked('toolOrderflow'),
      merge: getChecked('toolMerge'),
      split: getChecked('toolSplit'),
      crop: getChecked('toolCrop'),
      pdf2img: getChecked('toolPdf2img'),
      img2pdf: getChecked('toolImg2pdf'),
    },
    emailSettings: {
      smtpHost: getVal('settingSmtpHost') || 'smtp.hostinger.com',
      smtpPort: parseInt(getVal('settingSmtpPort') || '465', 10),
      smtpUser: getVal('settingSmtpUser') || 'support@shipcrop.com',
      smtpPass: getVal('settingSmtpPass') || '',
      supportEmail: getVal('settingSupportEmail') || 'support@shipcrop.com',
      supportName: getVal('settingSupportName') || 'ShipCrop Support'
    }
  };
}

async function testSmtpConnection() {
  const recipientInput = document.getElementById('testEmailRecipient');
  const statusEl = document.getElementById('smtpTestStatus');
  const btn = document.getElementById('btnTestSmtp');
  const recipient = recipientInput ? recipientInput.value.trim() : '';

  if (!recipient || !recipient.includes('@')) {
    if (statusEl) {
      statusEl.style.color = '#ef4444';
      statusEl.textContent = 'Please enter a valid test recipient email address.';
    }
    showToast('Please enter a valid test recipient email address.', 'error');
    return;
  }

  const emailSettings = {
    smtpHost: getVal('settingSmtpHost') || 'smtp.hostinger.com',
    smtpPort: parseInt(getVal('settingSmtpPort') || '465', 10),
    smtpUser: getVal('settingSmtpUser') || 'support@shipcrop.com',
    smtpPass: getVal('settingSmtpPass') || '',
    supportEmail: getVal('settingSupportEmail') || 'support@shipcrop.com',
    supportName: getVal('settingSupportName') || 'ShipCrop Support'
  };

  if (!emailSettings.smtpPass) {
    if (statusEl) {
      statusEl.style.color = '#ef4444';
      statusEl.textContent = 'Please enter the mailbox password first.';
    }
    showToast('Please enter the SMTP Mailbox Password before testing.', 'error');
    return;
  }

  if (btn) btn.disabled = true;
  if (statusEl) {
    statusEl.style.color = '#3b82f6';
    statusEl.textContent = 'Connecting to SMTP server & sending test email...';
  }

  try {
    const res = await apiCall('/api/admin/email/test', 'POST', {
      to: recipient,
      emailSettings
    });

    if (res && res.success) {
      if (statusEl) {
        statusEl.style.color = '#10b981';
        statusEl.textContent = '✅ ' + (res.message || 'Test email successfully delivered!');
      }
      showToast('Test email sent successfully! Please check ' + recipient, 'success');
    } else {
      throw new Error(res.error || 'Failed to send test email.');
    }
  } catch (err) {
    if (statusEl) {
      statusEl.style.color = '#ef4444';
      statusEl.textContent = '❌ ' + (err.message || 'SMTP Connection failed.');
    }
    showToast('SMTP Test Failed: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveSettingsDraft() {
  showSpinner();
  try {
    const settings = getSettingsFromForm();
    await apiCall('/api/settings/save', { method: 'POST', body: JSON.stringify(settings) });
    showToast('Draft saved successfully!', 'success');
  } catch (err) {
    showToast('Failed to save draft: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function publishSettings() {
  showSpinner();
  try {
    const settings = getSettingsFromForm();
    await apiCall('/api/settings/publish', { method: 'POST', body: JSON.stringify(settings) });
    try {
      localStorage.setItem('shipcrop_site_settings', JSON.stringify(settings));
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('shipcrop_sync_channel');
        channel.postMessage({ type: 'SETTINGS_UPDATED', settings });
        channel.close();
      }
    } catch (e) {}
    showToast('Settings published successfully!', 'success');
  } catch (err) {
    showToast('Failed to publish settings: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function resetSettings() {
  if (!confirm('Reset all settings to defaults? This cannot be undone.')) return;
  showSpinner();
  try {
    await apiCall('/api/settings/reset', { method: 'POST' });
    showToast('Settings reset to defaults.', 'info');
    await loadSettings();
  } catch (err) {
    showToast('Failed to reset settings: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

// ============================================================================
// 6. PLATFORMS
// ============================================================================

function renderPlatformsTable() {
  const tbody = document.getElementById('platformsTableBody');
  if (!tbody) return;
  if (!platformsData.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="sc-empty-state" style="text-align:center;padding:32px;">No platforms found.</td></tr>';
    return;
  }
  tbody.innerHTML = platformsData.map((p, i) => `
    <tr>
      <td><strong>${escapeHtml(p.name || '')}</strong></td>
      <td>${escapeHtml(p.outputSize || (p.width && p.height ? `${p.width}x${p.height}` : 'N/A'))}</td>
      <td>${escapeHtml(p.cropMode || 'fit')}</td>
      <td>
        ${(p.keywords && p.keywords.length) ? `<span class="sc-badge sc-badge-new">${p.keywords.length} keywords</span>` : '<span style="color:#94a3b8;">None</span>'}
      </td>
      <td>
        <span class="sc-badge ${p.enabled !== false ? 'sc-badge-active' : 'sc-badge-disabled'}">
          ${p.enabled !== false ? 'Active' : 'Disabled'}
        </span>
      </td>
      <td>
        <button class="sc-btn sc-btn-sm sc-btn-secondary" onclick="openPlatformModal(${i})">Edit</button>
      </td>
      <td>
        <button class="sc-btn sc-btn-sm ${p.enabled !== false ? 'sc-btn-danger' : 'sc-btn-success'}" onclick="togglePlatform(${i})">
          ${p.enabled !== false ? 'Disable' : 'Enable'}
        </button>
      </td>
    </tr>
  `).join('');
}

function openPlatformModal(index) {
  currentEditPlatformIndex = index;
  const p = platformsData[index];
  if (!p) return;

  const modalTitle = document.getElementById('platformModalTitle');
  if (modalTitle) modalTitle.textContent = `Edit: ${p.name || 'Platform'}`;

  setVal('editPlatformIdx', index);
  setVal('editPlatName', p.name || '');
  setVal('editPlatId', p.id || '');
  setVal('editPlatDesc', p.description || '');
  setVal('editPlatOutputSize', p.outputSize || '');
  setVal('editPlatWidth', p.width || '');
  setVal('editPlatHeight', p.height || '');
  setVal('editPlatCropMode', p.cropMode || 'fit');
  setChecked('editPlatEnabled', p.enabled !== false);
  setVal('editMarginTop', p.margins?.top ?? p.marginTop ?? 0);
  setVal('editMarginBottom', p.margins?.bottom ?? p.marginBottom ?? 0);
  setVal('editMarginLeft', p.margins?.left ?? p.marginLeft ?? 0);
  setVal('editMarginRight', p.margins?.right ?? p.marginRight ?? 0);

  platformKeywords = Array.isArray(p.keywords) ? [...p.keywords] : [];
  renderKeywordTags();

  const modal = document.getElementById('platformModal');
  if (modal) modal.style.display = '';
}

function hidePlatformModal() {
  const modal = document.getElementById('platformModal');
  if (modal) modal.style.display = 'none';
  platformKeywords = [];
  currentEditPlatformIndex = -1;
}

function renderKeywordTags() {
  const container = document.getElementById('keywordsContainer');
  if (!container) return;
  container.innerHTML = platformKeywords.map((kw, i) => `
    <span class="sc-tag">
      ${escapeHtml(kw)}
      <button class="sc-tag-remove" type="button" onclick="removeKeyword(${i})" aria-label="Remove keyword">×</button>
    </span>
  `).join('');
}

function removeKeyword(index) {
  platformKeywords.splice(index, 1);
  renderKeywordTags();
}

async function savePlatform() {
  if (currentEditPlatformIndex < 0) return;
  showSpinner();
  try {
    const idx = currentEditPlatformIndex;
    const updated = {
      ...platformsData[idx],
      name: getVal('editPlatName'),
      id: getVal('editPlatId'),
      description: getVal('editPlatDesc'),
      outputSize: getVal('editPlatOutputSize'),
      width: Number(getVal('editPlatWidth')) || 0,
      height: Number(getVal('editPlatHeight')) || 0,
      cropMode: getVal('editPlatCropMode'),
      enabled: getChecked('editPlatEnabled'),
      margins: {
        top: Number(getVal('editMarginTop')) || 0,
        bottom: Number(getVal('editMarginBottom')) || 0,
        left: Number(getVal('editMarginLeft')) || 0,
        right: Number(getVal('editMarginRight')) || 0,
      },
      keywords: [...platformKeywords],
    };
    platformsData[idx] = updated;
    await apiCall('/api/platforms', { method: 'POST', body: JSON.stringify(platformsData) });
    hidePlatformModal();
    renderPlatformsTable();
    showToast('Platform saved successfully!', 'success');
  } catch (err) {
    showToast('Failed to save platform: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function togglePlatform(index) {
  platformsData[index].enabled = !platformsData[index].enabled;
  showSpinner();
  try {
    await apiCall('/api/platforms', { method: 'POST', body: JSON.stringify(platformsData) });
    renderPlatformsTable();
    showToast(`Platform ${platformsData[index].enabled ? 'enabled' : 'disabled'}.`, 'success');
  } catch (err) {
    // Revert
    platformsData[index].enabled = !platformsData[index].enabled;
    showToast('Failed to update platform: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function resetPlatforms() {
  if (!confirm('Reset all platforms to defaults? This cannot be undone.')) return;
  showSpinner();
  try {
    const data = await apiCall('/api/platforms/reset', { method: 'POST' });
    platformsData = Array.isArray(data) ? data : (data.platforms || []);
    renderPlatformsTable();
    showToast('Platforms reset to defaults.', 'info');
  } catch (err) {
    showToast('Failed to reset platforms: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

// ============================================================================
// 7. TOOLS GRID
// ============================================================================

const toolColors = {
  orderflow: '#2563eb',
  merge: '#10b981',
  split: '#f59e0b',
  crop: '#ef4444',
  pdf2img: '#8b5cf6',
  img2pdf: '#0ea5e9',
};

function renderToolsGrid() {
  const grid = document.getElementById('toolsGrid');
  if (!grid) return;
  if (!toolsData.length) {
    grid.innerHTML = '<div class="sc-empty-state">No tools found.</div>';
    return;
  }
  grid.innerHTML = toolsData.map((tool, i) => {
    const color = toolColors[tool.id] || toolColors[tool.key] || '#64748b';
    return `
      <div class="sc-card sc-tool-card" style="padding:20px;">
        <div class="sc-tool-inner" style="display:flex;align-items:flex-start;gap:14px;">
          <div style="width:48px;height:48px;border-radius:10px;background:${color};display:flex;align-items:center;justify-content:center;color:#fff;font-size:20px;flex-shrink:0;">
            ${getToolIcon(tool.id || tool.key)}
          </div>
          <div style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:15px;">${escapeHtml(tool.name || tool.id || '')}</strong>
              <label class="sc-toggle" title="${tool.enabled !== false ? 'Disable' : 'Enable'} this tool">
                <input type="checkbox" ${tool.enabled !== false ? 'checked' : ''} onchange="toggleTool(${i}, this.checked)">
                <span class="sc-toggle-slider"></span>
              </label>
            </div>
            <div class="sc-tool-desc" style="color:#64748b;font-size:13px;margin-top:4px;">${escapeHtml(tool.description || '')}</div>
            ${tool.route ? `<a href="${escapeHtml(tool.route)}" target="_blank" style="font-size:12px;color:#2563eb;margin-top:6px;display:inline-block;">${escapeHtml(tool.route)}</a>` : ''}
            <div style="margin-top:8px;">
              <span class="sc-badge ${tool.enabled !== false ? 'sc-badge-active' : 'sc-badge-disabled'}">${tool.enabled !== false ? 'Active' : 'Disabled'}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function getToolIcon(toolId) {
  const icons = {
    orderflow: '📦',
    merge: '🔗',
    split: '✂️',
    crop: '✂',
    pdf2img: '🖼',
    img2pdf: '📄',
  };
  return icons[toolId] || '🔧';
}

async function toggleTool(index, enabled) {
  toolsData[index].enabled = enabled;
  showSpinner();
  try {
    await apiCall('/api/tools', { method: 'POST', body: JSON.stringify(toolsData) });
    showToast(`Tool "${toolsData[index].name || toolsData[index].id}" ${enabled ? 'enabled' : 'disabled'}.`, 'success');
    renderToolsGrid();
  } catch (err) {
    toolsData[index].enabled = !enabled;
    showToast('Failed to update tool: ' + err.message, 'error');
    renderToolsGrid();
  } finally {
    hideSpinner();
  }
}

// ============================================================================
// 8. CUSTOMER SETTINGS
// ============================================================================

function fillCustomerForm(settings) {
  const s = settings || {};
  const cd = s.customerDashboard || {};
  setChecked('custLoginSignup', (cd.loginSignup !== undefined ? cd.loginSignup : s.customerLoginSignup) !== false);
  setChecked('custMobileDashboard', (cd.mobileDashboard !== undefined ? cd.mobileDashboard : s.customerMobileDashboard) !== false);
  setChecked('custPdfHistory', (cd.pdfHistory !== undefined ? cd.pdfHistory : s.customerPdfHistory) !== false);
  setChecked('custDesktopDashboard', (cd.desktopDashboard !== undefined ? cd.desktopDashboard : s.customerDesktopDashboard) !== false);
  setVal('custGoogleClientId', cd.googleClientId || s.googleClientId || '');

  const tc = s.trackingCenter || {};
  const tracking = tc.accessMode || s.trackingVisibility || 'public';
  const pubEl = document.getElementById('trackingPublic');
  const restEl = document.getElementById('trackingRestricted');
  if (pubEl) pubEl.checked = tracking === 'public';
  if (restEl) restEl.checked = tracking === 'restricted';

  const emailsList = tc.allowedEmails || s.trackingAllowedEmails || [];
  setVal('trackingAllowedEmails', Array.isArray(emailsList) ? emailsList.join('\n') : (emailsList || ''));
}

async function saveCustomerSettings() {
  showSpinner();
  try {
    const pubEl = document.getElementById('trackingPublic');
    const tracking = pubEl && pubEl.checked ? 'public' : 'restricted';
    const allowedEmailsRaw = getVal('trackingAllowedEmails');
    const allowedEmails = allowedEmailsRaw.split('\n').map(e => e.trim()).filter(Boolean);

    const payload = {
      customerDashboard: {
        loginSignup: getChecked('custLoginSignup'),
        mobileDashboard: getChecked('custMobileDashboard'),
        pdfHistory: getChecked('custPdfHistory'),
        desktopDashboard: getChecked('custDesktopDashboard'),
        googleClientId: getVal('custGoogleClientId')
      },
      trackingCenter: {
        accessMode: tracking,
        allowedEmails: allowedEmails
      }
    };
    await apiCall('/api/settings/publish', { method: 'POST', body: JSON.stringify(payload) });
    showToast('Customer & Tracking settings published live!', 'success');
  } catch (err) {
    showToast('Failed to save customer settings: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

// ============================================================================
// 9. MESSAGES
// ============================================================================

function renderMessages() {
  const container = document.getElementById('messagesContainer');
  if (!container) return;

  const searchEl = document.getElementById('msgSearch');
  const searchText = (searchEl ? searchEl.value : '').toLowerCase().trim();

  let filtered = messagesData.filter(msg => {
    if (activeMessageFilter === 'unread' && msg.read) return false;
    if (activeMessageFilter === 'read' && !msg.read) return false;
    if (activeMessageFilter === 'resolved' && !msg.resolved) return false;
    if (activeMessageFilter === 'replied' && msg.status !== 'replied') return false;
    if (searchText) {
      const hay = `${msg.name} ${msg.email} ${msg.subject || msg.topic} ${msg.message}`.toLowerCase();
      if (!hay.includes(searchText)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    container.innerHTML = '<div class="sc-empty-state" style="padding:40px;text-align:center;">No messages found.</div>';
    return;
  }

  container.innerHTML = filtered.map(msg => {
    const statusBadge = msg.resolved
      ? '<span class="sc-badge sc-badge-resolved">Resolved</span>'
      : msg.status === 'replied'
        ? '<span class="sc-badge sc-badge-replied">Replied</span>'
        : msg.read
          ? '<span class="sc-badge sc-badge-read">Read</span>'
          : '<span class="sc-badge sc-badge-new">New</span>';
    const mid = escapeHtml(msg._id || msg.id || '');
    const initial = escapeHtml((msg.name || 'U').trim().charAt(0).toUpperCase() || 'U');
    const preview = escapeHtml((msg.subject || msg.topic || '') + (msg.message ? ' — ' + msg.message : ''));

    return `
      <div class="sc-message-thread ${!msg.read ? 'unread' : ''}" id="msg-${mid}">
        <div class="sc-message-header sc-wa-row" onclick="toggleMessageExpand('${mid}')">
          <div class="sc-wa-avatar">${initial}</div>
          <div class="sc-wa-main">
            <div class="sc-wa-top">
              <span class="sc-wa-name">${escapeHtml(msg.name || 'Unknown')}</span>
              <span class="sc-wa-time ${!msg.read ? 'sc-wa-time-new' : ''}">${formatRelativeTime(msg.createdAt || msg.timestamp)}</span>
            </div>
            <div class="sc-wa-bottom">
              <span class="sc-wa-preview">${preview}</span>
              ${!msg.read ? '<span class="sc-wa-unread">1</span>' : statusBadge}
            </div>
            <div class="sc-wa-email">${escapeHtml(msg.email || '')}</div>
          </div>
        </div>
        <div class="sc-message-body sc-wa-body" id="msgbody-${mid}" style="display:none;">
          <div class="sc-wa-bubble sc-wa-bubble-user">
            <div class="sc-wa-topic">${escapeHtml(msg.subject || msg.topic || 'Message')}</div>
            <p class="sc-message-text">${escapeHtml(msg.message || msg.body || '')}</p>
            <div class="sc-wa-meta">${formatRelativeTime(msg.createdAt || msg.timestamp)}</div>
          </div>
          ${(msg.replies && msg.replies.length) ? msg.replies.map(r => `
            <div class="sc-wa-bubble sc-wa-bubble-admin">
              <div class="sc-wa-topic">Support Team</div>
              <p class="sc-message-text">${escapeHtml(r.body || r.message || '')}</p>
              <div class="sc-wa-meta">${formatRelativeTime(r.sentAt || r.timestamp)}</div>
            </div>
          `).join('') : ''}
          <div class="sc-message-actions sc-wa-actions">
            <button class="sc-btn sc-btn-sm sc-btn-primary" onclick="openReplyModal('${mid}')">Reply</button>
            ${!msg.read ? `<button class="sc-btn sc-btn-sm sc-btn-secondary" onclick="markMessageRead('${mid}')">Mark Read</button>` : ''}
            ${!msg.resolved ? `<button class="sc-btn sc-btn-sm sc-btn-success" onclick="resolveMessage('${mid}')">Resolve</button>` : ''}
            <button class="sc-btn sc-btn-sm sc-btn-danger" onclick="deleteMessage('${mid}')">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function toggleMessageExpand(id) {
  const body = document.getElementById(`msgbody-${id}`);
  if (body) {
    const isHidden = body.style.display === 'none';
    body.style.display = isHidden ? '' : 'none';
  }
}

function updateUnreadBadge() {
  const badge = document.getElementById('unreadBadge');
  if (!badge) return;
  const count = messagesData.filter(m => !m.read).length;
  badge.textContent = count > 0 ? count : '';
  badge.style.display = count > 0 ? '' : 'none';
}

async function markAllMessagesRead() {
  showSpinner();
  try {
    await apiCall('/api/messages/mark-read', { method: 'POST', body: JSON.stringify({ all: true }) });
    messagesData.forEach(m => { m.read = true; });
    renderMessages();
    updateUnreadBadge();
    showToast('All messages marked as read.', 'success');
  } catch (err) {
    showToast('Failed to mark messages read: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function deleteResolvedMessages() {
  const resolved = messagesData.filter(m => m.resolved);
  if (!resolved.length) { showToast('No resolved messages to delete.', 'info'); return; }
  if (!confirm(`Delete ${resolved.length} resolved message(s)?`)) return;
  showSpinner();
  try {
    await Promise.all(resolved.map(m =>
      apiCall('/api/messages/delete', { method: 'POST', body: JSON.stringify({ id: m._id || m.id }) })
    ));
    messagesData = messagesData.filter(m => !m.resolved);
    renderMessages();
    updateUnreadBadge();
    showToast('Resolved messages deleted.', 'success');
  } catch (err) {
    showToast('Failed to delete resolved messages: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

function openReplyModal(id) {
  currentReplyMessageId = id;
  const msg = messagesData.find(m => (m._id || m.id) === id);
  if (!msg) return;
  setVal('replyTo', msg.email || '');
  setVal('replySubject', `Re: ${msg.subject || msg.topic || 'Your enquiry'}`);
  setVal('replyBody', '');
  const modal = document.getElementById('replyModal');
  if (modal) modal.style.display = '';
}

function hideReplyModal() {
  const modal = document.getElementById('replyModal');
  if (modal) modal.style.display = 'none';
  currentReplyMessageId = null;
}

async function handleSendReply() {
  if (!currentReplyMessageId) return;
  const body = getVal('replyBody').trim();
  if (!body) { showToast('Reply body cannot be empty.', 'warning'); return; }
  showSpinner();
  try {
    const recipient = getVal('replyTo');
    const subj = getVal('replySubject');
    await apiCall('/api/messages/reply', {
      method: 'POST',
      body: JSON.stringify({
        messageId: currentReplyMessageId,
        id: currentReplyMessageId,
        recipientEmail: recipient,
        email: recipient,
        to: recipient,
        subject: subj,
        replyBody: body,
        reply: body,
        message: body,
        body
      }),
    });
    hideReplyModal();
    showToast('Reply sent!', 'success');
    await loadMessages();
  } catch (err) {
    showToast('Failed to send reply: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function markMessageRead(id) {
  try {
    await apiCall('/api/messages/mark-read', { method: 'POST', body: JSON.stringify({ id }) });
    const msg = messagesData.find(m => (m._id || m.id) === id);
    if (msg) msg.read = true;
    renderMessages();
    updateUnreadBadge();
  } catch (err) {
    showToast('Failed to mark read: ' + err.message, 'error');
  }
}

async function resolveMessage(id) {
  try {
    await apiCall('/api/messages/resolve', { method: 'POST', body: JSON.stringify({ id, resolved: true }) });
    const msg = messagesData.find(m => (m._id || m.id) === id);
    if (msg) msg.resolved = true;
    renderMessages();
  } catch (err) {
    showToast('Failed to resolve message: ' + err.message, 'error');
  }
}

async function deleteMessage(id) {
  if (!confirm('Delete this message?')) return;
  try {
    await apiCall('/api/messages/delete', { method: 'POST', body: JSON.stringify({ id }) });
    messagesData = messagesData.filter(m => (m._id || m.id) !== id);
    renderMessages();
    updateUnreadBadge();
    showToast('Message deleted.', 'success');
  } catch (err) {
    showToast('Failed to delete message: ' + err.message, 'error');
  }
}

// ============================================================================
// 9b. SUPPORT CHATS (Customer Live Support System)
// ============================================================================

let adminChatsList = [];
let activeChatUserId = null;
let activeChatMessages = [];
let adminChatsPollTimer = null;
let isPollingAdminChats = false;

async function loadSupportChats(isSilent = false) {
  if (!isSilent) showSpinner();
  try {
    const res = await apiCall('/api/admin/chats');
    adminChatsList = res.conversations || [];
    updateAdminChatsBadge(res.totalUnread || 0);

    const searchInput = document.getElementById('adminChatSearch');
    const query = searchInput ? searchInput.value.trim() : '';
    renderAdminChatsList(query);

    // If a conversation is actively open, refresh its thread
    if (activeChatUserId) {
      const activeConv = adminChatsList.find(c => c.userId === activeChatUserId);
      if (activeConv) {
        // Fetch full thread silently
        const threadRes = await apiCall(`/api/admin/chats/${encodeURIComponent(activeChatUserId)}`);
        if (threadRes && threadRes.conversation) {
          activeChatMessages = threadRes.conversation.messages || [];
          renderAdminChatThread(threadRes.conversation);
        }
      }
    }

    // Start 3-second live polling
    startAdminChatsPolling();
  } catch (err) {
    if (!isSilent) showToast('Failed to load support chats: ' + err.message, 'error');
  } finally {
    if (!isSilent) hideSpinner();
  }
}

function startAdminChatsPolling() {
  if (adminChatsPollTimer) clearInterval(adminChatsPollTimer);
  let _msgTick = 0;
  checkNewMessagesBadge();
  adminChatsPollTimer = setInterval(() => {
    if (currentSection === 'support-chats') {
      pollAdminChats();
    } else {
      checkAdminChatsBadge();
    }
    if (++_msgTick % 5 === 0) checkNewMessagesBadge();
  }, 3000); // 3 seconds live poll per requirement
}

async function pollAdminChats() {
  if (currentSection !== 'support-chats' || isPollingAdminChats) return;
  isPollingAdminChats = true;
  try {
    // 1. Fetch conversations list silently
    const res = await apiCall('/api/admin/chats');
    if (res && res.success) {
      adminChatsList = res.conversations || [];
      updateAdminChatsBadge(res.totalUnread || 0);
      const searchInput = document.getElementById('adminChatSearch');
      renderAdminChatsList(searchInput ? searchInput.value.trim() : '');
    }

    // 2. If a conversation thread is open, poll its messages
    if (activeChatUserId) {
      const threadRes = await apiCall(`/api/admin/chats/${encodeURIComponent(activeChatUserId)}`);
      if (threadRes && threadRes.success && threadRes.conversation) {
        const conv = threadRes.conversation;
        const newMsgs = conv.messages || [];

        // Check if messages have changed
        let hasChanged = false;
        if (newMsgs.length !== activeChatMessages.length) {
          hasChanged = true;
        } else if (newMsgs.length > 0 && activeChatMessages.length > 0) {
          const lastNew = newMsgs[newMsgs.length - 1];
          const lastCur = activeChatMessages[activeChatMessages.length - 1];
          if (lastNew.id !== lastCur.id || lastNew.timestamp !== lastCur.timestamp || lastNew.text !== lastCur.text) {
            hasChanged = true;
          }
        }

        if (hasChanged) {
          activeChatMessages = newMsgs;
          renderAdminChatThread(conv);

          // Clear unread badge in list for currently active conversation
          const item = adminChatsList.find(c => c.userId === activeChatUserId);
          if (item) item.unreadByAdmin = 0;
          const totalUnread = adminChatsList.reduce((sum, c) => sum + (c.unreadByAdmin || 0), 0);
          updateAdminChatsBadge(totalUnread);
          const searchInput = document.getElementById('adminChatSearch');
          renderAdminChatsList(searchInput ? searchInput.value.trim() : '');
        }
      }
    }
  } catch (e) {
    // Silent fail for polling
  } finally {
    isPollingAdminChats = false;
  }
}

async function checkAdminChatsBadge() {
  try {
    const res = await apiCall('/api/admin/chats');
    if (res) updateAdminChatsBadge(res.totalUnread || 0);
  } catch (e) {}
}

function updateAdminChatsBadge(count) {
  if (window.ShipCropAdminNotify) window.ShipCropAdminNotify(count || 0);
  const badge = document.getElementById('chatsNavUnreadBadge');
  if (!badge) return;
  const num = parseInt(count, 10) || 0;
  if (num > 0) {
    badge.textContent = num > 99 ? '99+' : num;
    badge.style.display = '';
  } else {
    badge.textContent = '0';
    badge.style.display = 'none';
  }
}

function renderAdminChatsList(query = '') {
  const container = document.getElementById('adminChatsList');
  if (!container) return;

  const q = query.toLowerCase();
  const filtered = adminChatsList.filter(c => {
    if (!q) return true;
    const name = (c.userName || '').toLowerCase();
    const email = (c.userEmail || '').toLowerCase();
    const lastMsg = (c.lastMessage || '').toLowerCase();
    return name.includes(q) || email.includes(q) || lastMsg.includes(q);
  });

  if (!filtered.length) {
    container.innerHTML = `
      <div style="padding: 30px 16px; text-align: center; color: #94a3b8; font-size: 13px;">
        ${query ? 'No matching conversations.' : 'No customer support chats yet.'}
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(c => {
    const isActive = c.userId === activeChatUserId;
    const hasUnread = (c.unreadByAdmin || 0) > 0;
    const preview = escapeAdminHtml(c.lastMessage || 'No messages yet');
    const timeStr = formatAdminChatTime(c.updatedAt);
    const displayName = escapeAdminHtml(c.userName || c.userEmail || 'Customer');

    const initial = escapeAdminHtml((c.userName || c.userEmail || 'C').trim().charAt(0).toUpperCase() || 'C');
    return `
      <div class="sc-admin-chat-item sc-wa-row ${isActive ? 'active' : ''}" onclick="selectAdminChat('${escapeAdminHtml(c.userId)}')">
        <div class="sc-wa-avatar">${initial}</div>
        <div class="sc-wa-main">
          <div class="sc-wa-top">
            <span class="sc-wa-name">${displayName}</span>
            <span class="sc-wa-time ${hasUnread ? 'sc-wa-time-new' : ''}">${timeStr}</span>
          </div>
          <div class="sc-wa-bottom">
            <span class="sc-wa-preview">${c.lastSender === 'admin' ? 'You: ' : ''}${preview}</span>
            ${hasUnread ? `<span class="sc-wa-unread">${c.unreadByAdmin}</span>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');
}

async function selectAdminChat(userId) {
  activeChatUserId = userId;
  activeChatMessages = [];
  renderAdminChatsList(document.getElementById('adminChatSearch')?.value || '');

  const layout = document.querySelector('.sc-admin-chats-layout');
  if (layout) layout.classList.add('thread-open');
  const secChats = document.getElementById('section-support-chats');
  if (secChats) secChats.classList.add('chat-thread-active');

  const emptyPlaceholder = document.getElementById('adminChatEmptyPlaceholder');
  const activeWrap = document.getElementById('adminChatActiveWrap');
  if (emptyPlaceholder) emptyPlaceholder.style.display = 'none';
  if (activeWrap) activeWrap.style.display = 'flex';

  showSpinner();
  try {
    const res = await apiCall(`/api/admin/chats/${encodeURIComponent(userId)}`);
    if (res && res.conversation) {
      activeChatMessages = res.conversation.messages || [];
      renderAdminChatThread(res.conversation);

      // Decrement unread badge in list
      const item = adminChatsList.find(c => c.userId === userId);
      if (item) item.unreadByAdmin = 0;
      const totalUnread = adminChatsList.reduce((sum, c) => sum + (c.unreadByAdmin || 0), 0);
      updateAdminChatsBadge(totalUnread);
      renderAdminChatsList(document.getElementById('adminChatSearch')?.value || '');
    }
  } catch (err) {
    showToast('Failed to load conversation: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

function closeAdminChatThread() {
  activeChatUserId = null;
  activeChatMessages = [];
  const layout = document.querySelector('.sc-admin-chats-layout');
  if (layout) layout.classList.remove('thread-open');
  const secChats = document.getElementById('section-support-chats');
  if (secChats) secChats.classList.remove('chat-thread-active');

  const emptyPlaceholder = document.getElementById('adminChatEmptyPlaceholder');
  const activeWrap = document.getElementById('adminChatActiveWrap');
  if (emptyPlaceholder) emptyPlaceholder.style.display = 'flex';
  if (activeWrap) activeWrap.style.display = 'none';

  renderAdminChatsList(document.getElementById('adminChatSearch')?.value || '');
}
window.closeAdminChatThread = closeAdminChatThread;

function renderAdminChatThread(conv) {
  const nameEl = document.getElementById('adminChatHeaderName');
  const emailEl = document.getElementById('adminChatHeaderEmail');
  const badgeEl = document.getElementById('adminChatHeaderBadge');
  const scrollEl = document.getElementById('adminChatMessagesScroll');

  if (nameEl) nameEl.textContent = conv.userName || 'Customer';
  if (emailEl) emailEl.textContent = conv.userEmail || conv.userMobile || 'No contact email';
  if (badgeEl) badgeEl.textContent = `User ID: ${conv.userId}`;
  activeChatAiEnabled = conv.aiEnabled !== false;
  const aiBtn = document.getElementById('btnAiToggleChat');
  if (aiBtn) aiBtn.textContent = activeChatAiEnabled ? '🤖 AI: On' : '🤖 AI: Off';

  if (!scrollEl) return;

  const msgs = conv.messages || [];
  if (!msgs.length) {
    scrollEl.innerHTML = '<div style="padding: 40px; text-align: center; color: #94a3b8; font-size: 13px;">No messages in this conversation yet.</div>';
    return;
  }

  scrollEl.innerHTML = msgs.map(m => {
    const isAdmin = m.sender === 'admin';
    const timeStr = formatAdminChatTime(m.timestamp);
    const safeText = escapeAdminHtml(m.text);
    const senderLabel = m.ai ? '🤖 ShipCrop Assistant (AI)' : (isAdmin ? 'Support Team' : escapeAdminHtml(m.senderName || 'Customer'));

    return `<div class="sc-admin-msg-bubble ${isAdmin ? 'sc-admin-msg-admin' : 'sc-admin-msg-user'}"><div class="sc-admin-msg-sender">${senderLabel}</div><div class="sc-admin-msg-text">${safeText}</div><div class="sc-admin-msg-meta">${timeStr}</div></div>`;
  }).join('');

  setTimeout(() => {
    scrollEl.scrollTop = scrollEl.scrollHeight;
  }, 50);
}

async function handleAdminSendReply(e) {
  if (e) e.preventDefault();
  if (!activeChatUserId) return;

  const input = document.getElementById('adminChatReplyInput');
  const btn = document.getElementById('btnAdminSendReply');
  if (!input) return;

  const replyText = input.value.trim();
  if (!replyText) return;

  if (replyText.length > 1000) {
    showToast('Reply exceeds maximum 1000 characters.', 'error');
    return;
  }

  if (btn) btn.disabled = true;
  try {
    const res = await apiCall(`/api/admin/chats/${encodeURIComponent(activeChatUserId)}/reply`, {
      method: 'POST',
      body: JSON.stringify({ text: replyText })
    });

    if (res && res.success && res.conversation) {
      input.value = '';
      const countEl = document.getElementById('adminChatReplyCount');
      if (countEl) countEl.textContent = '0 / 1000';

      activeChatMessages = res.conversation.messages || [];
      renderAdminChatThread(res.conversation);

      // Update in list
      const item = adminChatsList.find(c => c.userId === activeChatUserId);
      if (item) {
        item.lastMessage = replyText;
        item.lastSender = 'admin';
        item.updatedAt = new Date().toISOString();
      }
      renderAdminChatsList(document.getElementById('adminChatSearch')?.value || '');
      showToast('Reply sent successfully to customer.', 'success');
    }
  } catch (err) {
    showToast('Failed to send reply: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function formatAdminChatTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now - d;
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch (e) {
    return '';
  }
}

function escapeAdminHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

window.selectAdminChat = selectAdminChat;
window.handleAdminSendReply = handleAdminSendReply;
window.loadSupportChats = loadSupportChats;
window.pollAdminChats = pollAdminChats;
window.startAdminChatsPolling = startAdminChatsPolling;
window.showApp = showApp;
window.navigateTo = navigateTo;

// ============================================================================
// 10. FILE MANAGER
// ============================================================================

const categoryBadges = {
  logo: { label: '🏷️ Logo / Icon', bg: '#dbeafe', color: '#1e40af' },
  banner: { label: '📢 Promo Banner', bg: '#fef3c7', color: '#92400e' },
  qrcode: { label: '📱 QR Code', bg: '#dcfce7', color: '#166534' },
  docs: { label: '📄 Document', bg: '#f3e8ff', color: '#6b21a8' },
  general: { label: '📦 General Media', bg: '#f1f5f9', color: '#475569' },
};

function renderFilesGrid(files) {
  const grid = document.getElementById('filesGrid');
  if (!grid) return;

  const searchVal = (document.getElementById('fileSearchInput')?.value || '').toLowerCase().trim();
  const list = Array.isArray(files) ? files : [];

  const filtered = list.filter(f => {
    const fn = (f.filename || f.name || '').toLowerCase();
    const cat = f.category || (fn.startsWith('logo_') ? 'logo' : (fn.startsWith('banner_') ? 'banner' : (fn.startsWith('qrcode_') ? 'qrcode' : (fn.startsWith('docs_') ? 'docs' : 'general'))));

    if (activeFileCategoryFilter !== 'all' && cat !== activeFileCategoryFilter) {
      return false;
    }
    if (searchVal && !fn.includes(searchVal)) {
      return false;
    }
    return true;
  });

  if (!filtered.length) {
    grid.innerHTML = `<div class="sc-empty-state" style="padding:40px;text-align:center;grid-column:1/-1;">No files found ${activeFileCategoryFilter !== 'all' ? `in category "${activeFileCategoryFilter}"` : ''} ${searchVal ? `matching "${escapeHtml(searchVal)}"` : ''}.</div>`;
    return;
  }

  grid.innerHTML = filtered.map(file => {
    const name = file.filename || file.name || '';
    const size = file.size != null ? formatBytes(file.size) : '';
    const url = file.url || `/assets/uploads/${name}`;
    const fnLower = name.toLowerCase();
    const isImage = /\.(jpg|jpeg|png|gif|webp|svg|ico)$/i.test(fnLower);
    const isPdf = /\.pdf$/i.test(fnLower);

    const cat = file.category || (fnLower.startsWith('logo_') ? 'logo' : (fnLower.startsWith('banner_') ? 'banner' : (fnLower.startsWith('qrcode_') ? 'qrcode' : (fnLower.startsWith('docs_') ? 'docs' : 'general'))));
    const badgeInfo = categoryBadges[cat] || categoryBadges.general;

    const preview = isImage
      ? `<div style="height:140px;background:#f8fafc;display:flex;align-items:center;justify-content:center;overflow:hidden;border-bottom:1px solid #e2e8f0;padding:8px;">
           <img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:4px;" loading="lazy">
         </div>`
      : `<div style="height:140px;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:42px;background:#f8fafc;border-bottom:1px solid #e2e8f0;color:#64748b;">
           ${isPdf ? '📄' : '📁'}
           <span style="font-size:12px;font-weight:600;margin-top:4px;">${isPdf ? 'PDF File' : 'Document'}</span>
         </div>`;

    let displayName = name;
    if (/^(logo|banner|qrcode|docs|general)_\d+-?/i.test(name)) {
      displayName = name.replace(/^(logo|banner|qrcode|docs|general)_\d+-?/i, '');
    }
    const shortName = displayName.length > 22 ? displayName.substring(0, 11) + '…' + displayName.slice(-8) : displayName;

    return `
      <div class="sc-card" style="overflow:hidden;display:flex;flex-direction:column;border:1px solid var(--border);border-radius:10px;box-shadow:0 1px 3px rgba(0,0,0,0.05);transition:transform .2s ease;">
        ${preview}
        <div style="padding:12px;flex:1;display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span class="sc-badge" style="background:${badgeInfo.bg};color:${badgeInfo.color};font-size:11px;font-weight:600;padding:2px 8px;">${badgeInfo.label}</span>
            ${size ? `<span style="font-size:11px;color:#94a3b8;">${size}</span>` : ''}
          </div>
          <div title="${escapeHtml(name)}" style="font-size:13px;font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;">${escapeHtml(shortName)}</div>
          <div style="font-size:11px;color:var(--text-muted);word-break:break-all;font-family:monospace;background:#f8fafc;padding:3px 6px;border-radius:4px;">${escapeHtml(url)}</div>
        </div>
        <div style="padding:8px 12px;display:flex;gap:8px;border-top:1px solid #f1f5f9;background:#fafafa;">
          <button class="sc-btn sc-btn-sm sc-btn-primary" style="flex:1;" onclick="copyFileUrl('${escapeHtml(url)}')" title="Copy URL for Site Settings">📋 Copy Link</button>
          <button class="sc-btn sc-btn-sm sc-btn-danger" onclick="deleteFile('${escapeHtml(name)}')" title="Delete File">🗑</button>
        </div>
      </div>
    `;
  }).join('');
}

async function uploadFiles(files) {
  const progressEl = document.getElementById('uploadProgress');
  const fileArr = Array.from(files);
  const selectedCat = document.querySelector('input[name="fileCategory"]:checked')?.value || 'general';

  for (let i = 0; i < fileArr.length; i++) {
    const file = fileArr[i];
    if (progressEl) {
      progressEl.style.display = 'block';
      progressEl.textContent = `Uploading ${i + 1}/${fileArr.length}: ${file.name} (${selectedCat})…`;
    }
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('category', selectedCat);

      const res = await fetch(getApiBaseUrl() + `/api/admin/upload?category=${encodeURIComponent(selectedCat)}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${adminToken}`,
          'X-File-Category': selectedCat
        },
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `Upload failed (${res.status})`);
      }
    } catch (err) {
      showToast(`Failed to upload ${file.name}: ${err.message}`, 'error');
    }
  }
  if (progressEl) progressEl.style.display = 'none';
  showToast('Files uploaded successfully!', 'success');
  await loadFiles();
  // Reset fileInput
  const fileInput = document.getElementById('fileInput');
  if (fileInput) fileInput.value = '';
}

async function deleteFile(filename) {
  if (!confirm(`Delete file "${filename}"?`)) return;
  showSpinner();
  try {
    await apiCall('/api/admin/upload/delete', { method: 'POST', body: JSON.stringify({ filename }) });
    showToast('File deleted.', 'success');
    await loadFiles();
  } catch (err) {
    showToast('Failed to delete file: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function copyFileUrl(url) {
  try {
    await navigator.clipboard.writeText(url);
    showToast('Link copied! You can now paste it in Site Settings or anywhere on the website.', 'success');
  } catch {
    showToast('Could not copy URL — please copy manually: ' + url, 'warning');
  }
}

// ============================================================================
// 11. SEO MANAGER
// ============================================================================

function fillSeoForm() {
  const pageSelect = document.getElementById('seoPageSelect');
  if (!pageSelect) return;
  const pageId = pageSelect.value;
  const data = seoData[pageId] || {};
  setVal('seoTitle', data.title || '');
  setVal('seoDescription', data.description || '');
  setVal('seoCanonical', data.canonical || '');
  setVal('seoRobots', data.robots || 'index, follow');
  setVal('seoKeywords', Array.isArray(data.focusKeywords) ? data.focusKeywords.join(', ') : (data.focusKeywords || ''));
  updateSeoCount('seoTitle', 'seoTitleCount', 60);
  updateSeoCount('seoDescription', 'seoDescCount', 160);
}

function updateSeoCount(fieldId, countId, max) {
  const field = document.getElementById(fieldId);
  const counter = document.getElementById(countId);
  if (!field || !counter) return;
  const len = field.value.length;
  counter.textContent = `${len}/${max}`;
  counter.style.color = len > max ? '#ef4444' : '#64748b';
}

async function saveSeo() {
  const pageSelect = document.getElementById('seoPageSelect');
  if (!pageSelect) return;
  showSpinner();
  try {
    const pageId = pageSelect.value;
    const payload = {
      pageId,
      title: getVal('seoTitle'),
      description: getVal('seoDescription'),
      canonical: getVal('seoCanonical'),
      robots: getVal('seoRobots'),
      focusKeywords: getVal('seoKeywords'),
    };
    await apiCall('/api/admin/seo', { method: 'POST', body: JSON.stringify(payload) });
    if (!seoData[pageId]) seoData[pageId] = {};
    Object.assign(seoData[pageId], payload);
    showToast('SEO data saved!', 'success');
  } catch (err) {
    showToast('Failed to save SEO: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

async function regenerateSitemap() {
  if (!confirm('Regenerate the sitemap? This may take a moment.')) return;
  showSpinner();
  try {
    await apiCall('/api/admin/sitemap/regenerate', { method: 'POST' });
    showToast('Sitemap regenerated!', 'success');
  } catch (err) {
    showToast('Failed to regenerate sitemap: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

// ============================================================================
// 12. ANALYTICS
// ============================================================================

function renderAnalyticsStats(summary) {
  const el = document.getElementById('analyticsStats');
  if (!el) return;
  const s = summary || {};
  const totalLabels = s.totalLabelsProcessed ?? s.totalLabels ?? s.totalCrops ?? 0;
  const activePlat = s.activePlatforms ?? 4;
  const activeTools = s.activePdfTools ?? 10;
  const inquiries = s.totalInquiries ?? 0;

  el.innerHTML = `
    <div class="sc-stat-card">
      <div class="sc-stat-icon blue">📊</div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${totalLabels}</div>
        <div class="sc-stat-label">Labels Processed</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon green">🛍️</div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${activePlat}</div>
        <div class="sc-stat-label">Active Platforms</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon yellow">🛠️</div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${activeTools}</div>
        <div class="sc-stat-label">Active Tools</div>
      </div>
    </div>
    <div class="sc-stat-card">
      <div class="sc-stat-icon purple">📩</div>
      <div class="sc-stat-info">
        <div class="sc-stat-value">${inquiries}</div>
        <div class="sc-stat-label">Customer Enquiries</div>
      </div>
    </div>
  `;
}

function renderPlatformShare(data) {
  const el = document.getElementById('platformShareChart');
  if (!el) return;
  if (!data || !data.length) {
    el.innerHTML = '<div class="sc-empty-state">No platform data available.</div>';
    return;
  }
  el.innerHTML = data.map(d => {
    const share = d.share != null ? d.share : (d.percent || 0);
    const count = d.count || 0;
    const color = d.color || '#2563eb';
    return `
      <div style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;font-weight:500;">
          <span style="color:var(--text-primary);">${escapeHtml(d.name || d.platform || '')}</span>
          <span style="color:var(--text-secondary);font-size:12px;">${share}% (${count} labels)</span>
        </div>
        <div style="background:var(--bg-main, #f1f5f9);border-radius:4px;height:8px;overflow:hidden;">
          <div style="width:${Math.max(4, share)}%;background:${color};height:100%;border-radius:4px;transition:width .4s ease;"></div>
        </div>
      </div>
    `;
  }).join('');
}

function renderCourierShare(data) {
  const el = document.getElementById('courierShareChart');
  if (!el) return;
  if (!data || !data.length) {
    el.innerHTML = '<div class="sc-empty-state">No courier data available.</div>';
    return;
  }
  const colors = ['#10b981', '#f59e0b', '#2563eb', '#8b5cf6'];
  el.innerHTML = data.map((d, i) => {
    const share = d.percent != null ? d.percent : (d.share || 0);
    const count = d.count || 0;
    const color = colors[i % colors.length];
    return `
      <div style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;font-weight:500;">
          <span style="color:var(--text-primary);">${escapeHtml(d.name || d.courier || '')}</span>
          <span style="color:var(--text-secondary);font-size:12px;">${share}% (${count} labels)</span>
        </div>
        <div style="background:var(--bg-main, #f1f5f9);border-radius:4px;height:8px;overflow:hidden;">
          <div style="width:${Math.max(4, share)}%;background:${color};height:100%;border-radius:4px;transition:width .4s ease;"></div>
        </div>
      </div>
    `;
  }).join('');
}

function renderLoginTrendsDetailed(loginStats) {
  const el = document.getElementById('loginTrendsDetailed');
  if (!el) return;
  const rawTrends = (loginStats && (loginStats.trends || loginStats.daily)) || [];
  let trends = rawTrends;
  if (!Array.isArray(trends) && typeof rawTrends === 'object') {
    trends = Object.keys(rawTrends).map(k => ({ date: k, count: rawTrends[k] }));
  }
  if (!trends || !trends.length) {
    trends = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - (i * 24 * 60 * 60 * 1000));
      trends.push({ date: d.toISOString().slice(5, 10), count: 0 });
    }
  }
  const max = Math.max(...trends.map(t => t.count || 0), 10);
  el.innerHTML = `
    <div style="display:flex;align-items:flex-end;gap:8px;height:120px;padding:12px 0;border-bottom:1px solid var(--border);">
      ${trends.slice(-7).map(t => {
        const count = t.count || 0;
        const pct = Math.max(10, Math.round((count / max) * 100));
        const barColor = count > 0 ? '#10b981' : 'rgba(16, 185, 129, 0.25)';
        const dateShort = (t.date || '').slice(5) || t.date || '';
        return `
          <div style="flex:1;display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end;" title="${escapeHtml(t.date || '')}: ${count} logins">
            <span style="font-size:10px;color:var(--text-muted);margin-bottom:4px;font-weight:600;">${count}</span>
            <div style="width:100%;max-width:32px;background:${barColor};border-radius:4px 4px 0 0;height:${pct}%;transition:all .3s ease;"></div>
            <span style="font-size:10px;color:var(--text-muted);margin-top:6px;">${escapeHtml(dateShort)}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderToolsShare(data) {
  const el = document.getElementById('toolsShareChart');
  if (!el) return;
  if (!data || !data.length) {
    el.innerHTML = '<div class="sc-empty-state">No PDF tool clicks recorded yet.</div>';
    return;
  }
  const colors = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#0ea5e9'];
  el.innerHTML = data.map((d, i) => {
    const share = d.share != null ? d.share : (d.percent || 0);
    const count = d.count || 0;
    const color = colors[i % colors.length];
    return `
      <div style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;font-weight:500;">
          <span style="color:var(--text-primary);">${escapeHtml(d.name || d.tool || '')}</span>
          <span style="color:var(--text-secondary);font-size:12px;">${share}% (${count} clicks)</span>
        </div>
        <div style="background:var(--bg-main, #f1f5f9);border-radius:4px;height:8px;overflow:hidden;">
          <div style="width:${Math.max(4, share)}%;background:${color};height:100%;border-radius:4px;transition:width .4s ease;"></div>
        </div>
      </div>
    `;
  }).join('');
}

function renderLocationShare(data) {
  const el = document.getElementById('locationShareChart');
  if (!el) return;
  if (!data || !data.length) {
    el.innerHTML = '<div class="sc-empty-state">No location data yet. Jab koi shipcrop.com par click karega, uska country / state / city yahan dikhega.</div>';
    return;
  }
  const colors = ['#0071e3', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#0ea5e9'];
  el.innerHTML = data.map((d, i) => {
    const share = d.share != null ? d.share : (d.percent || 0);
    const count = d.count || 0;
    const color = colors[i % colors.length];
    return `
      <div style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;gap:10px;font-size:14px;margin-bottom:4px;font-weight:500;">
          <span style="color:var(--text-primary);">📍 ${escapeHtml(d.name || 'Unknown')}</span>
          <span style="color:var(--text-secondary);font-size:12.5px;white-space:nowrap;">${share}% (${count} clicks)</span>
        </div>
        <div style="background:var(--bg-main, #f1f5f9);border-radius:4px;height:8px;overflow:hidden;">
          <div style="width:${Math.max(4, share)}%;background:${color};height:100%;border-radius:4px;transition:width .4s ease;"></div>
        </div>
      </div>
    `;
  }).join('');
}

function renderRecentEvents(events) {
  const el = document.getElementById('recentEventsList');
  if (!el) return;
  if (!events || !events.length) {
    el.innerHTML = '<div class="sc-empty-state">No recent live activity logged yet.</div>';
    return;
  }
  el.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:8px;">
      ${events.slice(0, 15).map(ev => {
        const time = ev.timestamp ? formatRelativeTime(ev.timestamp) : 'Recent';
        let icon = '⚡';
        let text = '';
        if (ev.type === 'crop_labels') {
          icon = '📄';
          text = `Cropped <strong>${ev.count || 1}</strong> labels for <span style="font-weight:600;color:var(--primary);">${escapeHtml(ev.platform || 'General')}</span>`;
        } else if (ev.type === 'platform_click') {
          icon = '🛍️';
          text = `Selected platform: <strong style="color:var(--primary);">${escapeHtml(ev.platform || '')}</strong>`;
        } else if (ev.type === 'tool_click') {
          icon = '🛠️';
          text = `Clicked PDF tool: <strong style="color:var(--primary);">${escapeHtml(ev.tool || '')}</strong>`;
        } else if (ev.action) {
          icon = '⚡';
          const toolName = (ev.tool || ev.platform || '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
          text = `<strong style="color:var(--primary);">${escapeHtml(toolName)}</strong> — ${escapeHtml(ev.action)}${ev.count ? ' (' + ev.count + ')' : ''}${ev.courier ? ' · ' + escapeHtml(ev.courier) : ''}`;
        } else {
          text = 'New activity on ShipCrop';
        }
        return `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:var(--bg-main, #f8fafc);border-radius:6px;font-size:12.5px;border:1px solid var(--border);">
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:14px;">${icon}</span>
              <div>${text}${ev.location ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">📍 ${escapeHtml(ev.location)}</div>` : ''}</div>
            </div>
            <span style="font-size:11px;color:var(--text-muted);white-space:nowrap;margin-left:10px;">${escapeHtml(time)}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function startLiveSync() {
  if (liveSyncTimer) clearInterval(liveSyncTimer);
  liveSyncTimer = setInterval(async () => {
    if (!adminToken) return;
    try {
      if (currentSection === 'dashboard') {
        const [statsRes, loginStatsRes] = await Promise.all([
          apiCall('/api/admin/stats'),
          apiCall('/api/admin/login-stats'),
        ]);
        const stats = (statsRes && statsRes.stats) ? statsRes.stats : (statsRes || {});
        const loginStats = (loginStatsRes && loginStatsRes.stats) ? loginStatsRes.stats : (loginStatsRes || {});
        renderDashboardStats(stats);
        renderServerStatus(stats);
        renderLoginTrends(loginStats);
      } else if (currentSection === 'analytics') {
        const [reports, loginStatsRes] = await Promise.all([
          apiCall('/api/admin/reports'),
          apiCall('/api/admin/login-stats'),
        ]);
        const loginStats = (loginStatsRes && loginStatsRes.stats) ? loginStatsRes.stats : (loginStatsRes || {});
        renderAnalyticsStats(reports.summary || reports);
        renderPlatformShare(reports.marketplacesShare || reports.platformShare || []);
        renderToolsShare(reports.toolsShare || []);
        renderCourierShare(reports.courierShare || []);
    renderLocationShare(reports.locationShare || []);
        renderRecentEvents(reports.recentEvents || []);
        renderLoginTrendsDetailed(loginStats);
      } else if (currentSection === 'customers') {
        const usersRes = await apiCall('/api/admin/users').catch(() => ({ users: [], totalUsers: 0 }));
        usersData = Array.isArray(usersRes.users) ? usersRes.users : [];
        const totalEl = document.getElementById('custTotalCount');
        const todayEl = document.getElementById('custTodayCount');
        if (totalEl) totalEl.textContent = usersRes.totalUsers ?? usersData.length;
        const todayStr = new Date().toISOString().slice(0, 10);
        const todayCount = usersData.filter(u => u.lastLogin && u.lastLogin.slice(0, 10) === todayStr).length;
        if (todayEl) todayEl.textContent = todayCount;
        renderUsersTable(usersData);
      }
    } catch {
      // Background silent fail
    }
  }, 15000);
}

// ============================================================================
// 13. SECURITY
// ============================================================================

async function handleChangePassword(e) {
  e.preventDefault();
  const currentPassword = getVal('currentPassword');
  const newPassword = getVal('newPassword');
  const confirmPassword = getVal('confirmPassword');
  const errorEl = document.getElementById('passwordError');

  if (errorEl) errorEl.style.display = 'none';

  if (!currentPassword || !newPassword || !confirmPassword) {
    if (errorEl) { errorEl.textContent = 'All fields are required.'; errorEl.style.display = ''; }
    return;
  }
  if (newPassword !== confirmPassword) {
    if (errorEl) { errorEl.textContent = 'New passwords do not match.'; errorEl.style.display = ''; }
    return;
  }
  if (newPassword.length < 8) {
    if (errorEl) { errorEl.textContent = 'New password must be at least 8 characters.'; errorEl.style.display = ''; }
    return;
  }

  showSpinner();
  try {
    await apiCall('/api/admin/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    showToast('Password changed successfully!', 'success');
    document.getElementById('changePasswordForm').reset();
  } catch (err) {
    if (errorEl) { errorEl.textContent = err.message || 'Failed to change password.'; errorEl.style.display = ''; }
    showToast('Failed to change password: ' + err.message, 'error');
  } finally {
    hideSpinner();
  }
}

// ============================================================================
// 14. UTILITY FUNCTIONS
// ============================================================================

async function apiCall(endpoint, options = {}) {
  const url = endpoint.startsWith('http') ? endpoint : (getApiBaseUrl() + endpoint);
  const currentToken = adminToken || (typeof localStorage !== 'undefined' ? localStorage.getItem('sc_admin_token') : null) || (typeof window !== 'undefined' ? window.adminToken : null);
  const headers = {
    'Authorization': `Bearer ${currentToken}`,
    ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(url, {
    ...options,
    headers,
  });
  if (res.status === 401) {
    adminToken = null;
    try { localStorage.removeItem('sc_admin_token'); } catch (e) {}
    try { document.cookie = 'sc_admin_token=; Max-Age=0; path=/;'; } catch (e) {}
    showLogin();
    const authErr = new Error('Session expired. Please log in again.');
    authErr.status = 401;
    authErr.isAuthError = true;
    throw authErr;
  }
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const errData = await res.json();
      errMsg = errData.error || errData.message || errMsg;
    } catch { /* ignore */ }
    throw new Error(errMsg);
  }
  // Try to parse JSON, fall back to text
  const contentType = res.headers.get('Content-Type') || '';
  if (contentType.includes('application/json')) {
    return res.json();
  }
  return res.text();
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const colorMap = {
    success: '#10b981',
    error: '#ef4444',
    warning: '#f59e0b',
    info: '#0ea5e9',
  };
  const iconMap = {
    success: '✓',
    error: '✕',
    warning: '⚠',
    info: 'ℹ',
  };

  const toast = document.createElement('div');
  toast.className = 'sc-toast';
  toast.style.cssText = `
    display:flex;align-items:flex-start;gap:10px;
    background:#fff;
    border-left:4px solid ${colorMap[type] || colorMap.info};
    border-radius:8px;
    box-shadow:0 4px 24px rgba(0,0,0,0.12);
    padding:14px 16px;
    min-width:260px;max-width:380px;
    animation:sc-toast-in .25s ease;
    position:relative;
    pointer-events:all;
  `;
  toast.innerHTML = `
    <span style="color:${colorMap[type] || colorMap.info};font-weight:700;font-size:16px;line-height:1;">${iconMap[type] || 'ℹ'}</span>
    <span style="flex:1;font-size:14px;line-height:1.4;">${escapeHtml(message)}</span>
    <button onclick="this.parentElement.remove()" style="background:none;border:none;cursor:pointer;color:#94a3b8;font-size:16px;line-height:1;padding:0;margin:0 0 0 8px;" aria-label="Close">×</button>
  `;
  container.appendChild(toast);

  // Add animation style if not already present
  if (!document.getElementById('sc-toast-style')) {
    const style = document.createElement('style');
    style.id = 'sc-toast-style';
    style.textContent = `
      @keyframes sc-toast-in { from { opacity:0; transform:translateX(30px); } to { opacity:1; transform:translateX(0); } }
      @keyframes sc-toast-out { from { opacity:1; transform:translateX(0); } to { opacity:0; transform:translateX(30px); } }
    `;
    document.head.appendChild(style);
  }

  setTimeout(() => {
    toast.style.animation = 'sc-toast-out .25s ease forwards';
    setTimeout(() => toast.remove(), 260);
  }, 3500);
}

function showSpinner() {
  const el = document.getElementById('scSpinner');
  if (el) el.style.display = '';
}

function hideSpinner() {
  const el = document.getElementById('scSpinner');
  if (el) el.style.display = 'none';
}

function formatBytes(bytes) {
  if (bytes == null || isNaN(bytes)) return 'N/A';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(Math.abs(bytes)) / Math.log(k));
  const val = bytes / Math.pow(k, i);
  return `${val % 1 === 0 ? val : val.toFixed(1)} ${sizes[i]}`;
}

function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString;
  const diff = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diff < 30) return 'just now';
  if (diff < 60) return `${diff} seconds ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)} minute${Math.floor(diff / 60) === 1 ? '' : 's'} ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} hour${Math.floor(diff / 3600) === 1 ? '' : 's'} ago`;
  if (diff < 2592000) return `${Math.floor(diff / 86400)} day${Math.floor(diff / 86400) === 1 ? '' : 's'} ago`;
  if (diff < 31536000) return `${Math.floor(diff / 2592000)} month${Math.floor(diff / 2592000) === 1 ? '' : 's'} ago`;
  return `${Math.floor(diff / 31536000)} year${Math.floor(diff / 31536000) === 1 ? '' : 's'} ago`;
}

function formatUptime(seconds) {
  if (seconds == null || isNaN(seconds)) return 'N/A';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(' ');
}

function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function debounce(fn, wait) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

// ============================================================================
// FORM HELPERS
// ============================================================================

function setVal(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value ?? '';
}

function getVal(id) {
  const el = document.getElementById(id);
  return el ? el.value : '';
}

function setChecked(id, checked) {
  const el = document.getElementById(id);
  if (el) el.checked = !!checked;
}

function getChecked(id) {
  const el = document.getElementById(id);
  return el ? el.checked : false;
}


// Data backup download (Security section)
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#btnDownloadBackup')) return;
  const status = document.getElementById('backupStatus');
  try {
    if (status) status.textContent = 'Preparing backup...';
    const data = await apiCall('/api/admin/backup');
    const blob = new Blob([JSON.stringify(data.backup || data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'shipcrop-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
    if (status) status.textContent = 'Backup downloaded.';
  } catch (err) {
    if (status) status.textContent = 'Backup failed. Please try again.';
  }
});


// Browser notification: naya message/support chat aane par popup (Ship ki request)
function shipCropShowNotification(title, body) {
  try {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'default') {
      Notification.requestPermission();
      return;
    }
    if (Notification.permission === 'granted') {
      const n = new Notification(title, { body: body, icon: 'assets/shipcrop-icon.png' });
      n.onclick = () => { window.focus(); n.close(); };
    }
  } catch (e) {}
}
// Permission ke liye pehle click par poochho (browser ka rule hai)
document.addEventListener('click', function _askNotifOnce() {
  try {
    if ('Notification' in window && Notification.permission === 'default' && adminToken) {
      Notification.requestPermission();
    }
  } catch (e) {}
  document.removeEventListener('click', _askNotifOnce);
});

let _lastUnreadChats = null;
function shipCropAdminNotify(totalUnread) {
  if (_lastUnreadChats !== null && totalUnread > _lastUnreadChats) {
    shipCropShowNotification(
      'ShipCrop Support — Naya Message',
      'Ek user ne support chat mein message bheja hai. Admin panel kholkar reply karo.'
    );
  }
  _lastUnreadChats = totalUnread;
}
window.ShipCropAdminNotify = shipCropAdminNotify;

// Contact Messages: naya message aane par notification + badge
let _lastUnreadMessages = null;
async function checkNewMessagesBadge() {
  if (!adminToken) return;
  try {
    const data = await apiCall('/api/messages');
    const msgs = (data && data.messages) || [];
    const unread = msgs.filter(m => !m.read && !m.resolved);
    const count = unread.length;
    const badge = document.getElementById('unreadBadge');
    if (badge) {
      badge.textContent = count > 99 ? '99+' : count;
      badge.style.display = count > 0 ? '' : 'none';
    }
    if (_lastUnreadMessages !== null && count > _lastUnreadMessages && unread.length) {
      const latest = unread[0];
      shipCropShowNotification(
        'ShipCrop — Naya Message',
        (latest.name || 'Koi user') + ': ' + (latest.topic || latest.subject || 'Contact message aaya hai')
      );
      if (currentSection === 'messages') loadMessages();
    }
    _lastUnreadMessages = count;
  } catch (e) {}
}

// ============================================================================
// ADMIN APP SHORTCUT + PUSH NOTIFICATION (Ship ki request)
// Phone par app icon install hoga, message aane par notification aayega —
// app band ho tab bhi (Web Push).
// ============================================================================
let _deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  _deferredInstallPrompt = e;
});

function _b64UrlToUint8(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

async function shipCropEnablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    showToast('Is browser mein push notification support nahi hai. Chrome use karo.', 'error');
    return false;
  }
  const reg = await navigator.serviceWorker.register('sw-admin.js');
  await navigator.serviceWorker.ready;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    showToast('Notification ke liye Allow dabana padega.', 'error');
    return false;
  }
  const keyRes = await apiCall('/api/admin/push-key');
  if (!keyRes || !keyRes.publicKey) throw new Error('Push key nahi mili');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: _b64UrlToUint8(keyRes.publicKey)
    });
  }
  await apiCall('/api/admin/push-subscribe', {
    method: 'POST',
    body: JSON.stringify({ subscription: sub.toJSON() })
  });
  return true;
}

document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('btnInstallAdminApp');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try {
      if (!location.hostname.endsWith('shipcrop.com')) {
        showToast('App asli website shipcrop.com/admin.html se install hoga. Wahan login karke ye button dabao.', 'error');
        return;
      }
      // 1) Notification on karo (push)
      const pushOk = await shipCropEnablePush();
      // 2) App install prompt
      if (_deferredInstallPrompt) {
        _deferredInstallPrompt.prompt();
        await _deferredInstallPrompt.userChoice;
        _deferredInstallPrompt = null;
        showToast(pushOk ? 'Ho gaya! App install + notification dono on hain. Ab message aane par phone par notification aayega.' : 'App install ho gaya.', 'success');
      } else if (window.matchMedia('(display-mode: standalone)').matches) {
        showToast('App pehle se install hai. Notification on ho gaya hai.', 'success');
      } else {
        showToast('Notification on ho gaya. App icon ke liye Chrome menu (⋮) → "Add to Home screen" dabao.', 'success');
      }
    } catch (err) {
      showToast('Notification on nahi hua: ' + err.message, 'error');
    }
  });
});


// Reply box: likhne par apne aap bada, khali ho to chhota ek line
document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('adminChatReplyInput');
  if (!input) return;
  const grow = () => {
    input.style.height = '48px';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  };
  input.addEventListener('input', grow);
});
