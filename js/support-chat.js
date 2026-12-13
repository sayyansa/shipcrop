/**
 * ShipCrop Support Chat — Client Controller
 * Complete end-to-end support chat widget with user authentication check,
 * 20-30s polling, unread badges, rate limiting, and XSS safety.
 */

(function () {
  'use strict';

  // Prevent multiple initializations
  if (window.ShipCropSupportChat) return;

  class SupportChatController {
    constructor() {
      this.isOpen = false;
      this.messages = [];
      this.pollInterval = null;
      this.backgroundPollInterval = null;
      this.unreadCount = 0;
      this.currentUser = null;
      this.isSending = false;
      this.isLoadingMessages = false;

      this.init();
    }

    getApiBase() {
      if (typeof window !== 'undefined') {
        if (window.SHIPCROP_API_BASE) return window.SHIPCROP_API_BASE;
        // GitHub Pages preview par backend nahi hota: login/chat asli site ke API se chalao
        if (window.location.hostname.endsWith('.github.io')) return 'https://shipcrop.com';
        if (window.location.protocol === 'file:') return 'http://localhost:3000';
        const host = window.location.hostname;
        const port = window.location.port;
        if (host === 'localhost' || host === '127.0.0.1') {
          return `${window.location.protocol}//${host}${port ? `:${port}` : ''}`;
        }
      }
      return '';
    }

    async init() {
      // 1. Build and inject DOM elements
      this.injectWidgetDOM();

      // 2. Attach global event listeners
      this.attachEventListeners();

      // 3. Resolve user auth state
      await this.checkAuthStatus();

      // 4. Listen for auth changes from mobile-auth.js
      window.addEventListener('shipcrop-auth-changed', (e) => {
        this.currentUser = e.detail?.user || null;
        if (this.currentUser) {
          this.fetchUnreadCount();
          this.startBackgroundPolling();
        } else {
          this.stopActivePolling();
          this.stopBackgroundPolling();
          this.setUnreadBadge(0);
          this.closeChat();
        }
      });

      // 5. Initial unread check and background poll if logged in
      if (this.currentUser) {
        this.fetchUnreadCount();
        this.startBackgroundPolling();
      }
    }

    async checkAuthStatus() {
      // Check memory / cache first
      if (window.shipCropMobileAuth && window.shipCropMobileAuth.currentUser) {
        this.currentUser = window.shipCropMobileAuth.currentUser;
        return;
      }
      try {
        const stored = localStorage.getItem('shipcrop_auth_user') || localStorage.getItem('shipcrop_user_cache');
        if (stored) {
          this.currentUser = JSON.parse(stored);
        }
      } catch (e) {}

      // Verify with backend
      try {
        const res = await fetch(`${this.getApiBase()}/api/auth/me`, { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.authenticated && data.user) {
            this.currentUser = data.user;
          } else {
            this.currentUser = null;
          }
        }
      } catch (e) {}
    }

    isLoggedIn() {
      return !!(this.currentUser && (this.currentUser.id || this.currentUser.email));
    }

    injectWidgetDOM() {
      // If already present, don't duplicate
      if (document.getElementById('scFloatingChatBtn')) return;

      const container = document.createElement('div');
      container.id = 'scSupportChatWidgetRoot';
      container.innerHTML = `
        <!-- Floating Chat Button -->
        <button type="button" id="scFloatingChatBtn" class="sc-floating-chat-btn" aria-label="Chat with Support" title="Chat with ShipCrop Support">
          <svg class="icon-chat-open" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
          <svg class="icon-chat-close" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
          <span id="scChatUnreadBadge" class="sc-chat-unread-badge" style="display:none">0</span>
        </button>

        <!-- Guest Login Popup Modal -->
        <div id="scChatGuestModal" class="sc-chat-guest-modal" aria-hidden="true" role="dialog">
          <div class="sc-chat-guest-card">
            <button type="button" class="sc-chat-guest-close" id="btnScGuestClose" aria-label="Close popup">&times;</button>
            <div class="sc-chat-guest-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
              </svg>
            </div>
            <h3 class="sc-chat-guest-title">Please login to chat with support</h3>
            <p class="sc-chat-guest-desc">Direct support chat is available for logged-in ShipCrop users. Log in to continue your conversation.</p>
            <button type="button" class="sc-chat-guest-login-btn" id="btnScGuestLogin">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path><polyline points="10 17 15 12 10 7"></polyline><line x1="15" y1="12" x2="3" y2="12"></line></svg>
              <span>Log In / Sign Up</span>
            </button>
            <button type="button" class="sc-chat-guest-cancel-btn" id="btnScGuestCancel">Not now</button>
          </div>
        </div>

        <!-- User Chat Window -->
        <div id="scChatWindow" class="sc-chat-window" aria-hidden="true" role="dialog">
          <!-- Header -->
          <div class="sc-chat-header">
            <div class="sc-chat-header-user">
              <div class="sc-chat-header-avatar">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
              </div>
              <div class="sc-chat-header-info">
                <span class="sc-chat-header-title">ShipCrop Support</span>
                <span class="sc-chat-header-status">
                  <span class="sc-chat-status-dot"></span>
                  <span>Direct Team Support</span>
                </span>
              </div>
            </div>
            <div class="sc-chat-header-actions">
              <button type="button" class="sc-chat-close-btn" id="btnScChatClose" aria-label="Minimize Chat">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>

          <!-- Messages Body -->
          <div class="sc-chat-body" id="scChatBody">
            <div class="sc-chat-welcome-card" id="scChatWelcome">
              <div class="sc-chat-welcome-icon">💬</div>
              <div class="sc-chat-welcome-title">Welcome to ShipCrop Support!</div>
              <div class="sc-chat-welcome-text">Have a question about thermal label cropping, courier layouts, or your account? Ask below and our support team will reply.</div>
            </div>
            <div id="scChatMessagesList"></div>
          </div>

          <!-- Error Alert Banner -->
          <div id="scChatErrorToast" class="sc-chat-error-toast" style="display:none; margin: 0 14px 8px;"></div>

          <!-- Footer / Input Form -->
          <form class="sc-chat-footer" id="scChatForm">
            <div class="sc-chat-input-row">
              <textarea id="scChatInput" class="sc-chat-textarea" placeholder="Type your message... (Max 1000 characters)" maxlength="1000" rows="1" required></textarea>
              <button type="submit" class="sc-chat-send-btn" id="btnScChatSend" aria-label="Send Message" title="Send Message">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="22" y1="2" x2="11" y2="13"></line>
                  <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                </svg>
              </button>
            </div>
            <div class="sc-chat-char-count" id="scChatCharCount">0 / 1000</div>
          </form>
        </div>
      `;

      document.body.appendChild(container);
    }

    attachEventListeners() {
      // Floating button click / tap
      const floatBtn = document.getElementById('scFloatingChatBtn');
      if (floatBtn) {
        let lastFloatTap = 0;
        const triggerHandler = (e) => {
          if (e && e.type === 'touchend') e.preventDefault();
          const now = Date.now();
          if (now - lastFloatTap < 300) return;
          lastFloatTap = now;
          this.handleChatTrigger();
        };
        floatBtn.addEventListener('click', triggerHandler);
        floatBtn.addEventListener('touchend', triggerHandler, { passive: false });
      }

      // Contact page / Help section buttons
      document.addEventListener('click', (e) => {
        const btn = e.target.closest('#btnContactHubChat, [data-action="open-support-chat"], .btn-contact-hub-chat');
        if (btn) {
          e.preventDefault();
          this.handleChatTrigger();
        }
      });

      // Guest popup close & cancel
      const guestClose = document.getElementById('btnScGuestClose');
      const guestCancel = document.getElementById('btnScGuestCancel');
      const guestModal = document.getElementById('scChatGuestModal');

      if (guestClose) {
        guestClose.addEventListener('click', () => this.closeGuestModal());
        guestClose.addEventListener('touchend', (e) => { e.preventDefault(); this.closeGuestModal(); }, { passive: false });
      }
      if (guestCancel) {
        guestCancel.addEventListener('click', () => this.closeGuestModal());
        guestCancel.addEventListener('touchend', (e) => { e.preventDefault(); this.closeGuestModal(); }, { passive: false });
      }
      if (guestModal) {
        guestModal.addEventListener('click', (e) => {
          if (e.target === guestModal) this.closeGuestModal();
        });
      }

      // Guest Login button
      const guestLogin = document.getElementById('btnScGuestLogin');
      if (guestLogin) {
        guestLogin.addEventListener('click', () => {
          this.closeGuestModal();
          if (window.shipCropMobileAuth && typeof window.shipCropMobileAuth.openAuthModal === 'function') {
            window.shipCropMobileAuth.openAuthModal('login');
          } else {
            window.location.href = 'index.html?auth=login';
          }
        });
      }

      // Chat window close button
      const chatClose = document.getElementById('btnScChatClose');
      if (chatClose) {
        chatClose.addEventListener('click', () => this.closeChat());
        chatClose.addEventListener('touchend', (e) => { e.preventDefault(); this.closeChat(); }, { passive: false });
      }

      // Input character counter and autosize
      const chatInput = document.getElementById('scChatInput');
      const charCount = document.getElementById('scChatCharCount');
      if (chatInput) {
        chatInput.addEventListener('input', () => {
          const len = chatInput.value.length;
          if (charCount) {
            charCount.textContent = `${len} / 1000`;
            charCount.classList.toggle('warning', len > 950);
          }
          // Auto height adjust
          chatInput.style.height = 'auto';
          chatInput.style.height = Math.min(chatInput.scrollHeight, 100) + 'px';
        });

        chatInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            this.handleSendMessage();
          }
        });
      }

      // Chat form submit
      const chatForm = document.getElementById('scChatForm');
      if (chatForm) {
        chatForm.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleSendMessage();
        });
      }
    }

    async handleChatTrigger() {
      // Refresh current auth status before deciding
      await this.checkAuthStatus();

      if (!this.isLoggedIn()) {
        this.openGuestModal();
      } else {
        this.toggleChat();
      }
    }

    openGuestModal() {
      const modal = document.getElementById('scChatGuestModal');
      if (modal) {
        modal.classList.add('is-open');
        modal.setAttribute('aria-hidden', 'false');
      }
    }

    closeGuestModal() {
      const modal = document.getElementById('scChatGuestModal');
      if (modal) {
        modal.classList.remove('is-open');
        modal.setAttribute('aria-hidden', 'true');
      }
    }

    toggleChat() {
      if (this.isOpen) {
        this.closeChat();
      } else {
        this.openChat();
      }
    }

    openChat() {
      this.isOpen = true;
      const win = document.getElementById('scChatWindow');
      const floatBtn = document.getElementById('scFloatingChatBtn');
      if (win) {
        win.classList.add('is-open');
        win.setAttribute('aria-hidden', 'false');
      }
      if (floatBtn) {
        floatBtn.classList.add('is-active');
      }

      // Mark unread badge as cleared in UI
      this.setUnreadBadge(0);

      // Stop background polling while open
      this.stopBackgroundPolling();

      // Load conversation messages
      this.loadMessages();

      // Start active polling while open (every 3 seconds)
      this.startActivePolling();

      // Focus input
      setTimeout(() => {
        const input = document.getElementById('scChatInput');
        if (input) input.focus();
      }, 300);
    }

    closeChat() {
      this.isOpen = false;
      const win = document.getElementById('scChatWindow');
      const floatBtn = document.getElementById('scFloatingChatBtn');
      if (win) {
        win.classList.remove('is-open');
        win.setAttribute('aria-hidden', 'true');
      }
      if (floatBtn) {
        floatBtn.classList.remove('is-active');
      }

      // Stop active polling when closed
      this.stopActivePolling();

      // Resume background unread poll while closed (every 3 seconds)
      if (this.isLoggedIn()) {
        this.fetchUnreadCount();
        this.startBackgroundPolling();
      }
    }

    setUnreadBadge(count) {
      this.unreadCount = Math.max(0, parseInt(count, 10) || 0);
      const badge = document.getElementById('scChatUnreadBadge');
      if (!badge) return;
      if (this.unreadCount > 0) {
        badge.textContent = this.unreadCount > 99 ? '99+' : this.unreadCount;
        badge.style.display = '';
      } else {
        badge.textContent = '0';
        badge.style.display = 'none';
      }
    }

    async fetchUnreadCount() {
      if (!this.isLoggedIn() || this.isOpen) return;
      try {
        const res = await fetch(`${this.getApiBase()}/api/chat/poll`, {
          credentials: 'include'
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.success) {
            this.setUnreadBadge(data.unreadCount || 0);
          }
        }
      } catch (e) {}
    }

    startBackgroundPolling() {
      this.stopBackgroundPolling();
      if (!this.isLoggedIn() || this.isOpen) return;
      this.backgroundPollInterval = setInterval(() => {
        if (!this.isOpen && this.isLoggedIn()) {
          this.fetchUnreadCount();
        } else {
          this.stopBackgroundPolling();
        }
      }, 3000); // Check unread every 3 seconds while chat is closed
    }

    stopBackgroundPolling() {
      if (this.backgroundPollInterval) {
        clearInterval(this.backgroundPollInterval);
        this.backgroundPollInterval = null;
      }
    }

    startActivePolling() {
      this.stopActivePolling();
      if (!this.isOpen || !this.isLoggedIn()) return;
      this.pollInterval = setInterval(() => {
        if (this.isOpen && this.isLoggedIn()) {
          this.loadMessages(true);
        } else {
          this.stopActivePolling();
        }
      }, 3000); // 3 seconds live poll per requirement
    }

    stopActivePolling() {
      if (this.pollInterval) {
        clearInterval(this.pollInterval);
        this.pollInterval = null;
      }
    }

    async loadMessages(isSilentPoll = false) {
      if (!this.isLoggedIn() || this.isLoadingMessages) return;
      this.isLoadingMessages = true;

      try {
        const res = await fetch(`${this.getApiBase()}/api/chat/messages`, {
          credentials: 'include'
        });

        if (res.status === 401) {
          this.currentUser = null;
          this.stopActivePolling();
          this.stopBackgroundPolling();
          this.closeChat();
          this.openGuestModal();
          return;
        }

        if (res.ok) {
          const data = await res.json();
          if (data && data.success && data.conversation) {
            const newMessages = data.conversation.messages || [];

            // Detect if new messages arrived
            let hasChanged = false;
            if (!isSilentPoll) {
              hasChanged = true;
            } else if (newMessages.length !== this.messages.length) {
              hasChanged = true;
            } else if (newMessages.length > 0 && this.messages.length > 0) {
              const lastNew = newMessages[newMessages.length - 1];
              const lastCur = this.messages[this.messages.length - 1];
              if (lastNew.id !== lastCur.id || lastNew.timestamp !== lastCur.timestamp || lastNew.text !== lastCur.text) {
                hasChanged = true;
              }
            }

            if (hasChanged) {
              this.messages = newMessages;
              this.renderMessages();
            }
          }
        }
      } catch (err) {
        if (!isSilentPoll) {
          this.showError('Unable to load chat messages. Please check your network connection.');
        }
      } finally {
        this.isLoadingMessages = false;
      }
    }

    async handleSendMessage() {
      if (this.isSending) return;

      const input = document.getElementById('scChatInput');
      const sendBtn = document.getElementById('btnScChatSend');
      if (!input) return;

      const rawText = input.value.trim();
      if (!rawText) return;

      if (rawText.length > 1000) {
        this.showError('Message exceeds maximum 1000 characters.');
        return;
      }

      this.isSending = true;
      if (sendBtn) sendBtn.disabled = true;
      this.clearError();

      // Send dabate hi input khali + message turant dikhao (server ka wait nahi)
      input.value = '';
      input.style.height = 'auto';
      const ccEl = document.getElementById('scChatCharCount');
      if (ccEl) ccEl.textContent = '0 / 1000';
      const tempMsg = {
        id: 'temp_' + Date.now(),
        sender: 'user',
        senderName: 'You',
        text: rawText,
        timestamp: new Date().toISOString(),
        sending: true
      };
      this.messages.push(tempMsg);
      this.renderMessages();

      try {
        const res = await fetch(`${this.getApiBase()}/api/chat/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          credentials: 'include',
          body: JSON.stringify({ text: rawText })
        });

        const data = await res.json();

        if (res.status === 401) {
          this.currentUser = null;
          this.stopActivePolling();
          this.stopBackgroundPolling();
          this.closeChat();
          this.openGuestModal();
          return;
        }

        if (res.status === 429) {
          this.showError(data.error || 'Too many messages. Please wait a moment.');
          return;
        }

        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to send message.');
        }

        // Server ne confirm kiya: temp message ko asli se badlo
        if (data.conversation && Array.isArray(data.conversation.messages)) {
          this.messages = data.conversation.messages;
        } else if (data.message) {
          this.messages = this.messages.filter(m => m.id !== tempMsg.id);
          this.messages.push(data.message);
        }
        this.renderMessages();
      } catch (err) {
        // Fail hua to message wapas input mein daal do, khoye nahi
        this.messages = this.messages.filter(m => m.id !== tempMsg.id);
        this.renderMessages();
        if (!input.value) input.value = rawText;
        this.showError(err.message || 'Failed to send message. Please try again.');
      } finally {
        this.isSending = false;
        if (sendBtn) sendBtn.disabled = false;
        if (input) input.focus();
      }
    }

    renderMessages() {
      const container = document.getElementById('scChatMessagesList');
      const welcomeCard = document.getElementById('scChatWelcome');
      const body = document.getElementById('scChatBody');
      if (!container) return;

      if (this.messages.length > 0) {
        if (welcomeCard) welcomeCard.style.display = 'none';
      } else {
        if (welcomeCard) welcomeCard.style.display = '';
      }

      container.innerHTML = this.messages.map(msg => {
        const isUser = msg.sender === 'user';
        const senderName = isUser ? 'You' : (msg.senderName || 'ShipCrop Support');
        const formattedTime = this.formatTime(msg.timestamp);
        const safeText = this.escapeHtml(msg.text);

        return `
          <div class="sc-chat-msg ${isUser ? 'is-user' : 'is-admin'}">
            <span class="sc-chat-msg-sender">${this.escapeHtml(senderName)}</span>
            <div class="sc-chat-bubble">${safeText}</div>
            <span class="sc-chat-msg-time">${formattedTime}</span>
          </div>
        `;
      }).join('');

      // Auto scroll to bottom
      if (body) {
        setTimeout(() => {
          body.scrollTop = body.scrollHeight;
        }, 50);
      }
    }

    showError(msg) {
      const el = document.getElementById('scChatErrorToast');
      if (el) {
        el.textContent = msg;
        el.style.display = 'block';
        setTimeout(() => {
          el.style.display = 'none';
        }, 5000);
      }
    }

    clearError() {
      const el = document.getElementById('scChatErrorToast');
      if (el) el.style.display = 'none';
    }

    formatTime(isoString) {
      if (!isoString) return '';
      try {
        const d = new Date(isoString);
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch (e) {
        return '';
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

  // Mount globally
  function initSupportChat() {
    if (!window.ShipCropSupportChat) {
      window.ShipCropSupportChat = new SupportChatController();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSupportChat);
  } else {
    initSupportChat();
  }
})();
