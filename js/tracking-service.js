/**
 * ShipCrop Tracking Center - Tracking Data Service & Storage Engine
 * Modular architecture compatible with Browser, Hybrid Apps (Capacitor/Cordova/WebView),
 * and future Android native API integration.
 */

(function (global) {
  'use strict';

  // 1. Courier Definitions & Verified Tracking URL Generators
  // Supports Shiprocket, Shipmozo, and ALL partner fulfillment couriers
  const SUPPORTED_COURIERS = {
    shiprocket: {
      id: 'shiprocket',
      name: 'Shiprocket',
      slug: 'shiprocket',
      color: '#2563EB',
      bgColor: '#EFF6FF',
      borderColor: '#BFDBFE',
      baseTrackingUrl: 'https://www.shiprocket.in/shipment-tracking/',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://www.shiprocket.in/shipment-tracking/';
        const cleanAwb = encodeURIComponent(awb.trim());
        return `https://shiprocket.co/tracking/${cleanAwb}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://www.shiprocket.in/shipment-tracking/';
      }
    },
    shipmozo: {
      id: 'shipmozo',
      name: 'Shipmozo',
      slug: 'shipmozo',
      color: '#059669',
      bgColor: '#ECFDF5',
      borderColor: '#A7F3D0',
      baseTrackingUrl: 'https://panel.shipmozo.com/track-order',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://panel.shipmozo.com/track-order';
        const cleanAwb = encodeURIComponent(awb.trim());
        return `https://panel.shipmozo.com/track-order?awb=${cleanAwb}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://panel.shipmozo.com/track-order';
      }
    },
    delhivery: {
      id: 'delhivery',
      name: 'Delhivery',
      slug: 'delhivery',
      color: '#DC2626',
      bgColor: '#FEF2F2',
      borderColor: '#FECACA',
      baseTrackingUrl: 'https://www.delhivery.com/track/package/',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://www.delhivery.com/tracking';
        return `https://www.delhivery.com/track/package/${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://www.delhivery.com/tracking';
      }
    },
    bluedart: {
      id: 'bluedart',
      name: 'Blue Dart',
      slug: 'bluedart',
      color: '#0284C7',
      bgColor: '#F0F9FF',
      borderColor: '#BAE6FD',
      baseTrackingUrl: 'https://www.bluedart.com/tracking',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://www.bluedart.com/tracking';
        return `https://www.bluedart.com/tracking?handler=trakkit&trackFor=0&trackNo=${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://www.bluedart.com/tracking';
      }
    },
    shadowfax: {
      id: 'shadowfax',
      name: 'Shadowfax',
      slug: 'shadowfax',
      color: '#7C3AED',
      bgColor: '#F5F3FF',
      borderColor: '#DDD6FE',
      baseTrackingUrl: 'https://tracker.shadowfax.in/',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://tracker.shadowfax.in/';
        return `https://tracker.shadowfax.in/#/track?awb=${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://tracker.shadowfax.in/';
      }
    },
    dtdc: {
      id: 'dtdc',
      name: 'DTDC',
      slug: 'dtdc',
      color: '#B91C1C',
      bgColor: '#FEF2F2',
      borderColor: '#FECACA',
      baseTrackingUrl: 'https://www.dtdc.in/tracking.asp',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://www.dtdc.in/tracking.asp';
        return `https://www.dtdc.in/tracking/tracking_results.asp?Ttype=awb_no&strCNNO=${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://www.dtdc.in/tracking.asp';
      }
    },
    xpressbees: {
      id: 'xpressbees',
      name: 'XpressBees',
      slug: 'xpressbees',
      color: '#EA580C',
      bgColor: '#FFF7ED',
      borderColor: '#FED7AA',
      baseTrackingUrl: 'https://www.xpressbees.com/track',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://www.xpressbees.com/track';
        return `https://www.xpressbees.com/track?isAwb=true&awb=${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://www.xpressbees.com/track';
      }
    },
    ecomexpress: {
      id: 'ecomexpress',
      name: 'Ecom Express',
      slug: 'ecomexpress',
      color: '#0D9488',
      bgColor: '#F0FDFA',
      borderColor: '#99F6E4',
      baseTrackingUrl: 'https://ecomexpress.in/',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://ecomexpress.in/';
        return `https://ecomexpress.in/tracking/?awb=${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://ecomexpress.in/';
      }
    },
    ekart: {
      id: 'ekart',
      name: 'Ekart Logistics',
      slug: 'ekart',
      color: '#2563EB',
      bgColor: '#EFF6FF',
      borderColor: '#BFDBFE',
      baseTrackingUrl: 'https://ekartlogistics.com/',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://ekartlogistics.com/';
        return `https://ekartlogistics.com/shipmenttrack/${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://ekartlogistics.com/';
      }
    },
    amazonshipping: {
      id: 'amazonshipping',
      name: 'Amazon Shipping',
      slug: 'amazonshipping',
      color: '#D97706',
      bgColor: '#FFFBEB',
      borderColor: '#FDE68A',
      baseTrackingUrl: 'https://track.amazon.in/',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://track.amazon.in/';
        return `https://track.amazon.in/tracking/${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://track.amazon.in/';
      }
    },
    indiapost: {
      id: 'indiapost',
      name: 'India Post',
      slug: 'indiapost',
      color: '#DC2626',
      bgColor: '#FEF2F2',
      borderColor: '#FECACA',
      baseTrackingUrl: 'https://www.indiapost.gov.in/',
      generateTrackingUrl: function (awb) {
        if (!awb || !awb.trim()) return 'https://www.indiapost.gov.in/';
        return `https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx?consignment=${encodeURIComponent(awb.trim())}`;
      },
      getOfficialPortalUrl: function () {
        return 'https://www.indiapost.gov.in/';
      }
    }
  };

  // 2. Complete Normalized Shipment Statuses
  const NORMALIZED_STATUSES = [
    'Delivered',
    'In Transit',
    'Out for Delivery',
    'Pending',
    'Tracking Not Available',
    'RTO In Transit',
    'RTO Delivered',
    'NDR',
    'Undelivered',
    'Cancelled',
    'Lost',
    'Other / Unknown'
  ];

  const STATUS_CONFIG = {
    'Delivered': {
      label: 'Delivered',
      key: 'delivered',
      color: '#059669',
      bg: '#ECFDF5',
      border: '#A7F3D0',
      badgeClass: 'status-badge-delivered',
      icon: 'check-circle'
    },
    'In Transit': {
      label: 'In Transit',
      key: 'inTransit',
      color: '#2563EB',
      bg: '#EFF6FF',
      border: '#BFDBFE',
      badgeClass: 'status-badge-intransit',
      icon: 'truck'
    },
    'Out for Delivery': {
      label: 'Out for Delivery',
      key: 'outForDelivery',
      color: '#D97706',
      bg: '#FFFBEB',
      border: '#FDE68A',
      badgeClass: 'status-badge-outfordelivery',
      icon: 'package'
    },
    'Pending': {
      label: 'Pending',
      key: 'pending',
      color: '#64748B',
      bg: '#F8FAFC',
      border: '#E2E8F0',
      badgeClass: 'status-badge-pending',
      icon: 'clock'
    },
    'Tracking Not Available': {
      label: 'Tracking Not Available',
      key: 'unavailable',
      color: '#64748B',
      bg: '#F1F5F9',
      border: '#CBD5E1',
      badgeClass: 'status-badge-unavailable',
      icon: 'external-link'
    },
    'RTO In Transit': {
      label: 'RTO In Transit',
      key: 'rtoInTransit',
      color: '#9333EA',
      bg: '#FAF5FF',
      border: '#E9D5FF',
      badgeClass: 'status-badge-rto-transit',
      icon: 'rotate-ccw'
    },
    'RTO Delivered': {
      label: 'RTO Delivered',
      key: 'rtoDelivered',
      color: '#6B21A8',
      bg: '#F3E8FF',
      border: '#D8B4FE',
      badgeClass: 'status-badge-rto-delivered',
      icon: 'check-circle'
    },
    'NDR': {
      label: 'NDR',
      key: 'ndr',
      color: '#EA580C',
      bg: '#FFF7ED',
      border: '#FED7AA',
      badgeClass: 'status-badge-ndr',
      icon: 'alert-triangle'
    },
    'Undelivered': {
      label: 'Undelivered',
      key: 'undelivered',
      color: '#DC2626',
      bg: '#FEF2F2',
      border: '#FECACA',
      badgeClass: 'status-badge-undelivered',
      icon: 'alert-triangle'
    },
    'Cancelled': {
      label: 'Cancelled',
      key: 'cancelled',
      color: '#4B5563',
      bg: '#F3F4F6',
      border: '#E5E7EB',
      badgeClass: 'status-badge-cancelled',
      icon: 'slash'
    },
    'Lost': {
      label: 'Lost',
      key: 'lost',
      color: '#991B1B',
      bg: '#FEF2F2',
      border: '#FCA5A5',
      badgeClass: 'status-badge-lost',
      icon: 'help-circle'
    },
    'Other / Unknown': {
      label: 'Other / Unknown',
      key: 'other',
      color: '#475569',
      bg: '#F1F5F9',
      border: '#CBD5E1',
      badgeClass: 'status-badge-unknown',
      icon: 'help-circle'
    },
    // Backward compatibility aliases
    'RTO': {
      label: 'RTO In Transit',
      key: 'rtoInTransit',
      color: '#9333EA',
      bg: '#FAF5FF',
      border: '#E9D5FF',
      badgeClass: 'status-badge-rto-transit',
      icon: 'rotate-ccw'
    },
    'Unknown': {
      label: 'Other / Unknown',
      key: 'other',
      color: '#475569',
      bg: '#F1F5F9',
      border: '#CBD5E1',
      badgeClass: 'status-badge-unknown',
      icon: 'help-circle'
    }
  };

  // 3. IndexedDB Client-Side Storage Manager
  const DB_NAME = 'ShipCropTrackingDB';
  const DB_VERSION = 2;
  const STORE_SHIPMENTS = 'shipments';
  const STORE_BLOBS = 'pdf_blobs';

  class TrackingDatabase {
    constructor() {
      this.db = null;
      this.isReady = false;
      this._initPromise = this._openDatabase();
    }

    _openDatabase() {
      return new Promise((resolve) => {
        if (!('indexedDB' in window)) {
          console.warn('[TrackingDB] IndexedDB not available. Using in-memory & localStorage fallback.');
          this.isReady = false;
          resolve(null);
          return;
        }

        try {
          const request = indexedDB.open(DB_NAME, DB_VERSION);

          request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_SHIPMENTS)) {
              const shipmentStore = db.createObjectStore(STORE_SHIPMENTS, { keyPath: 'id' });
              shipmentStore.createIndex('awb', 'awb', { unique: false });
              shipmentStore.createIndex('courier', 'courier', { unique: false });
              shipmentStore.createIndex('orderId', 'orderId', { unique: false });
              shipmentStore.createIndex('status', 'status', { unique: false });
              shipmentStore.createIndex('createdAt', 'createdAt', { unique: false });
            }
            if (!db.objectStoreNames.contains(STORE_BLOBS)) {
              db.createObjectStore(STORE_BLOBS, { keyPath: 'blobId' });
            }
          };

          request.onsuccess = (event) => {
            this.db = event.target.result;
            this.isReady = true;
            resolve(this.db);
          };

          request.onerror = (event) => {
            console.warn('[TrackingDB] Failed to open IndexedDB:', event.target.error);
            this.isReady = false;
            resolve(null);
          };
        } catch (err) {
          console.warn('[TrackingDB] Error initializing IndexedDB:', err);
          this.isReady = false;
          resolve(null);
        }
      });
    }

    async ready() {
      if (this.isReady && this.db) return this.db;
      return this._initPromise;
    }

    async getAllShipments() {
      await this.ready();
      if (!this.db) {
        const raw = this._getLocalStorageShipments();
        return raw.map(it => {
          if (!it.status || it.status.toLowerCase() === 'active') {
            return { ...it, status: 'Tracking Not Available', isVerifiedLive: false };
          }
          return it;
        });
      }

      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction(STORE_SHIPMENTS, 'readonly');
          const store = tx.objectStore(STORE_SHIPMENTS);
          const req = store.getAll();
          req.onsuccess = () => {
            const list = req.result || [];
            // Sanitize any legacy records with 'Active' status
            const sanitized = list.map(item => {
              if (!item.status || item.status.toLowerCase() === 'active') {
                return { ...item, status: 'Tracking Not Available', isVerifiedLive: false };
              }
              return item;
            });
            resolve(sanitized);
          };
          req.onerror = () => resolve(this._getLocalStorageShipments());
        } catch (e) {
          resolve(this._getLocalStorageShipments());
        }
      });
    }

    async saveShipment(shipment) {
      await this.ready();
      this._saveLocalStorageShipment(shipment);
      if (!this.db) return shipment;

      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction(STORE_SHIPMENTS, 'readwrite');
          const store = tx.objectStore(STORE_SHIPMENTS);
          store.put(shipment);
          tx.oncomplete = () => resolve(shipment);
          tx.onerror = () => resolve(shipment);
        } catch (e) {
          resolve(shipment);
        }
      });
    }

    async saveShipmentsBatch(shipments) {
      await this.ready();
      shipments.forEach(s => this._saveLocalStorageShipment(s));
      if (!this.db || !shipments.length) return shipments;

      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction(STORE_SHIPMENTS, 'readwrite');
          const store = tx.objectStore(STORE_SHIPMENTS);
          shipments.forEach(s => store.put(s));
          tx.oncomplete = () => resolve(shipments);
          tx.onerror = () => resolve(shipments);
        } catch (e) {
          resolve(shipments);
        }
      });
    }

    async deleteShipment(id) {
      await this.ready();
      this._deleteLocalStorageShipment(id);
      if (!this.db) return true;

      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction(STORE_SHIPMENTS, 'readwrite');
          const store = tx.objectStore(STORE_SHIPMENTS);
          store.delete(id);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    }

    // PDF Blob Store
    async storePDFBlob(blobId, blob, fileName) {
      await this.ready();
      if (!blobId || !blob) return null;

      if (!global.__shipcrop_blob_cache) global.__shipcrop_blob_cache = new Map();
      global.__shipcrop_blob_cache.set(blobId, { blob, fileName });

      if (!this.db) return blobId;

      return new Promise((resolve) => {
        try {
          if (!this.db.objectStoreNames.contains(STORE_BLOBS)) {
            console.warn('[TrackingDB] STORE_BLOBS does not exist in db');
            resolve(blobId);
            return;
          }
          const tx = this.db.transaction(STORE_BLOBS, 'readwrite');
          const store = tx.objectStore(STORE_BLOBS);
          store.put({ blobId, blob, fileName, savedAt: new Date().toISOString() });
          tx.oncomplete = () => resolve(blobId);
          tx.onerror = () => resolve(blobId);
        } catch (e) {
          console.warn('[TrackingDB] Failed to save PDF blob:', e);
          resolve(blobId);
        }
      });
    }

    async getPDFBlob(blobId) {
      if (!blobId) return null;
      if (global.__shipcrop_blob_cache && global.__shipcrop_blob_cache.has(blobId)) {
        return global.__shipcrop_blob_cache.get(blobId);
      }

      await this.ready();
      if (!this.db) return null;

      return new Promise((resolve) => {
        try {
          if (!this.db.objectStoreNames.contains(STORE_BLOBS)) {
            resolve(null);
            return;
          }
          const tx = this.db.transaction(STORE_BLOBS, 'readonly');
          const store = tx.objectStore(STORE_BLOBS);
          const req = store.get(blobId);
          req.onsuccess = () => {
            if (req.result && req.result.blob) {
              if (!global.__shipcrop_blob_cache) global.__shipcrop_blob_cache = new Map();
              global.__shipcrop_blob_cache.set(blobId, {
                blob: req.result.blob,
                fileName: req.result.fileName
              });
              resolve(req.result);
            } else {
              resolve(null);
            }
          };
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    }

    // Fallbacks
    _getStorage() {
      if (typeof localStorage !== 'undefined') return localStorage;
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
      if (global && global.localStorage) return global.localStorage;
      return null;
    }

    async clearAllShipments() {
      await this.ready();
      try {
        const storage = this._getStorage();
        if (storage) storage.removeItem('shipcrop_tracking_shipments');
      } catch (e) {}

      if (!this.db) return true;
      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction([STORE_SHIPMENTS, STORE_BLOBS], 'readwrite');
          tx.objectStore(STORE_SHIPMENTS).clear();
          tx.objectStore(STORE_BLOBS).clear();
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    }

    _getLocalStorageShipments() {
      try {
        const storage = this._getStorage();
        if (!storage) return [];
        const raw = storage.getItem('shipcrop_tracking_shipments');
        return raw ? JSON.parse(raw) : [];
      } catch (e) {
        return [];
      }
    }

    _saveLocalStorageShipment(shipment) {
      try {
        const storage = this._getStorage();
        if (!storage) return;
        const list = this._getLocalStorageShipments();
        const idx = list.findIndex(s => s.id === shipment.id);
        if (idx >= 0) list[idx] = shipment;
        else list.push(shipment);
        storage.setItem('shipcrop_tracking_shipments', JSON.stringify(list));
      } catch (e) {}
    }

    _deleteLocalStorageShipment(id) {
      try {
        const storage = this._getStorage();
        if (!storage) return;
        const list = this._getLocalStorageShipments().filter(s => s.id !== id);
        storage.setItem('shipcrop_tracking_shipments', JSON.stringify(list));
      } catch (e) {}
    }
  }

  // 4. Tracking Service Class
  class TrackingService {
    constructor() {
      this.db = new TrackingDatabase();
      this.couriers = SUPPORTED_COURIERS;
      this.statuses = NORMALIZED_STATUSES;
      this.statusConfig = STATUS_CONFIG;
      this.listeners = new Set();
    }

    subscribe(callback) {
      this.listeners.add(callback);
      return () => this.listeners.delete(callback);
    }

    notify(eventType, data) {
      this.listeners.forEach(fn => {
        try { fn(eventType, data); } catch (e) { console.error(e); }
      });
    }

    getCourierConfig(courierIdOrName) {
      if (!courierIdOrName) return this.couriers.shiprocket;
      const key = courierIdOrName.toLowerCase().replace(/[\s_-]/g, '');
      if (this.couriers[key]) return this.couriers[key];
      if (key.includes('delhivery')) return this.couriers.delhivery;
      if (key.includes('blue') || key.includes('dart')) return this.couriers.bluedart;
      if (key.includes('shadow')) return this.couriers.shadowfax;
      if (key.includes('dtdc')) return this.couriers.dtdc;
      if (key.includes('xpress') || key.includes('bees')) return this.couriers.xpressbees;
      if (key.includes('ecom')) return this.couriers.ecomexpress;
      if (key.includes('ekart')) return this.couriers.ekart;
      if (key.includes('amazon') || key.includes('ats')) return this.couriers.amazonshipping;
      if (key.includes('post')) return this.couriers.indiapost;
      if (key.includes('mozo')) return this.couriers.shipmozo;
      return this.couriers.shiprocket;
    }

    /**
     * Auto-detect courier partner from AWB format
     */
    /**
     * Auto-detect courier partner from distinctive signature
     */
    detectCarrierFromAwb(awb) {
      if (!awb || typeof awb !== 'string') return null;
      const clean = awb.trim().replace(/[^0-9A-Za-z]/g, '');
      // Xpressbees (XB prefix)
      if (/^XB[A-Za-z0-9]{8,16}$/i.test(clean)) return 'XpressBees';
      // DTDC Consignment Numbers (7D..., or letter prefix + 8-10 digits)
      if (/^(?:7D\d{8,11}|[DBVZKPME]\d{8,10})$/i.test(clean)) return 'DTDC';
      // Ekart Logistics (SPOC..., FMPP..., FMPC..., FKG..., FMPL...)
      if (/^(?:SPOC|FMPP|FMPC|FKG|FMPL|KLMP|NPOS|FKST|FKOD)\w+$/i.test(clean)) return 'Ekart Logistics';
      // Shadowfax (SF...)
      if (/^SF\d{10,14}$/i.test(clean)) return 'Shadowfax';
      // Delhivery (14 digits starting 144, 145, 239, 31)
      if (/^(?:144|145|239|31\d)\d{10,12}$/.test(clean)) return 'Delhivery';
      return null;
    }

    getStatusConfig(statusName) {
      if (!statusName) return this.statusConfig['Pending'];
      if (this.statusConfig[statusName]) return this.statusConfig[statusName];
      const norm = this.normalizeStatus(statusName);
      if (this.statusConfig[norm]) return this.statusConfig[norm];

      // Dynamic fallback for custom / unknown courier statuses
      return {
        label: statusName,
        key: String(statusName).toLowerCase().replace(/[^a-z0-9]/g, '_'),
        color: '#475569',
        bg: '#F1F5F9',
        border: '#CBD5E1',
        badgeClass: 'status-badge-unknown',
        icon: 'help-circle'
      };
    }

    getShipmozoTrackingUrl(awb) {
      const cleanAwb = (awb || '').trim();
      return cleanAwb ? `https://panel.shipmozo.com/track-order?awb=${encodeURIComponent(cleanAwb)}` : 'https://panel.shipmozo.com/track-order';
    }

    /**
     * Generate official verified tracking URL for courier & AWB
     * Directly links to the official carrier tracking portal (Delhivery, Blue Dart, DTDC, Xpressbees, Shadowfax, etc.)
     * avoiding broken intermediary portal errors.
     */
    generateTrackingUrl(courier, awb, partnerCourier = null) {
      const cleanAwb = (awb || '').trim();
      const carrier = (partnerCourier || courier || '').toLowerCase();

      if (carrier.includes('delhivery')) {
        return cleanAwb ? `https://www.delhivery.com/track/package/${encodeURIComponent(cleanAwb)}` : 'https://www.delhivery.com/tracking';
      }
      if (carrier.includes('bluedart') || carrier.includes('blue dart')) {
        return cleanAwb ? `https://www.bluedart.com/tracking?handler=trakkit&trackFor=0&trackNo=${encodeURIComponent(cleanAwb)}` : 'https://www.bluedart.com/tracking';
      }
      if (carrier.includes('dtdc')) {
        return cleanAwb ? `https://www.dtdc.in/tracking/tracking_results.asp?Ttype=awb_no&strCNNO=${encodeURIComponent(cleanAwb)}` : 'https://www.dtdc.in/tracking.asp';
      }
      if (carrier.includes('xpress') || carrier.includes('bees')) {
        return cleanAwb ? `https://www.xpressbees.com/track?isAwb=true&awb=${encodeURIComponent(cleanAwb)}` : 'https://www.xpressbees.com/track';
      }
      if (carrier.includes('shadowfax')) {
        return cleanAwb ? `https://tracker.shadowfax.in/#/track?awb=${encodeURIComponent(cleanAwb)}` : 'https://tracker.shadowfax.in/';
      }
      if (carrier.includes('ekart')) {
        return cleanAwb ? `https://ekartlogistics.com/shipmenttrack/${encodeURIComponent(cleanAwb)}` : 'https://ekartlogistics.com/';
      }
      if (carrier.includes('ecom')) {
        return cleanAwb ? `https://ecomexpress.in/tracking/?awb=${encodeURIComponent(cleanAwb)}` : 'https://ecomexpress.in/';
      }
      if (carrier.includes('amazon')) {
        return cleanAwb ? `https://track.amazon.in/tracking/${encodeURIComponent(cleanAwb)}` : 'https://track.amazon.in/';
      }
      if (carrier.includes('post')) {
        return cleanAwb ? `https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx?consignment=${encodeURIComponent(cleanAwb)}` : 'https://www.indiapost.gov.in/';
      }
      if ((courier || '').toLowerCase().includes('mozo')) {
        return this.getShipmozoTrackingUrl(cleanAwb);
      }
      if ((courier || '').toLowerCase().includes('rocket')) {
        return cleanAwb ? `https://shiprocket.co/tracking/${encodeURIComponent(cleanAwb)}` : 'https://www.shiprocket.in/shipment-tracking/';
      }

      const config = this.getCourierConfig(partnerCourier || courier);
      return config.generateTrackingUrl(cleanAwb);
    }

    /**
     * Normalize tracking status string to comprehensive status system
     * Strictly maps raw and hub scan statuses into standardized categories
     * Keeps RTO In Transit and RTO Delivered strictly separate!
     */
    normalizeStatus(rawStatus) {
      if (!rawStatus) return 'Tracking Not Available';
      const s = String(rawStatus).toUpperCase().trim();

      // Rule 1: Never assign or return 'Active' as shipment status
      if (s === 'ACTIVE' || s === 'IS_ACTIVE' || s.startsWith('ACTIVE')) {
        return 'Tracking Not Available';
      }

      // Rule 2: Tracking Not Available
      if (s.includes('NOT AVAILABLE') || s.includes('UNAVAILABLE') || s.includes('NOT FOUND') || s.includes('NO TRACKING') || s === 'NO_DATA') {
        return 'Tracking Not Available';
      }

      // 1. RTO checks (strictly separate RTO Delivered vs RTO In Transit)
      if (s.includes('RTO_DELIVER') || s === 'RTO DELIVERED' || s.includes('RETURN_DELIVER') || s.includes('RETURN DELIVER') || s.includes('RTO RECEIVED') || s.includes('RTO CLOSED') || s.includes('RTO COMPLETED') || s.includes('RETURN TO ORIGIN COMPLETED') || s.includes('RETURN COMPLETED')) {
        return 'RTO Delivered';
      }
      if (s.includes('RTO') || s.includes('RETURN') || s === 'RT') {
        return 'RTO In Transit';
      }

      // 2. Undelivered / Failed delivery attempt (check BEFORE delivered to avoid 'undelivered' matching 'delivered')
      if (s.includes('UNDELIVERED') || s.includes('FAILED') || s.includes('ATTEMPT') || s.includes('REJECTED') || s.includes('REFUSED') || s.includes('RESCHEDULED')) {
        return 'Undelivered';
      }

      // 3. NDR (Non-Delivery Report)
      if (s.includes('NDR') || s.includes('ACTION REQUIRED') || s.includes('EXCEPTION') || s.includes('CUSTOMER UNCONTACTABLE')) {
        return 'NDR';
      }

      // 4. Normal Delivered (strictly non-RTO, non-undelivered)
      if ((s.includes('DELIVERED') || s.includes('DELIVERY DONE') || s.includes('DELIVERY SUCCESS') || s === 'DL') && !s.includes('UNDELIVERED')) {
        return 'Delivered';
      }

      // 5. Cancelled
      if (s.includes('CANCEL')) {
        return 'Cancelled';
      }

      // 6. Lost / Damaged
      if (s.includes('LOST') || s.includes('DAMAG') || s.includes('DESTROYED') || s.includes('MISSING')) {
        return 'Lost';
      }

      // 7. Out for Delivery
      if (s.includes('OUT_FOR_DELIVERY') || s.includes('OUT FOR DELIVERY') || s.includes('OFD') || s.includes('WITH DELIVERY COURIER') || s.includes('DISPATCHED FOR DELIVERY') || s.includes('RUNSHEET')) {
        return 'Out for Delivery';
      }

      // 7b. Pickup Pending (In Transit se pehle, warna PICKUP match ho jata hai)
      if (s.includes('PICKUP_PENDING') || s.includes('PICKUP PENDING')) {
        return 'Pending';
      }

      // 8. In Transit / Shipped / Manifested / Hub movements / Facility scans
      if (
        s.includes('TRANSIT') || s.includes('SHIPPED') || s.includes('DISPATCH') ||
        s.includes('IN FLIGHT') || s.includes('HUB') || s.includes('FACILITY') ||
        s.includes('REACHED') || s.includes('ARRIVED') || s.includes('FORWARDED') ||
        s.includes('BAG') || s.includes('MANIFEST') || s.includes('PICKUP') ||
        s.includes('PICKED') || s.includes('LINE_HAUL') || s.includes('LINEHAUL') ||
        s.includes('MID_MILE') || s.includes('RAD') || s.includes('DEPOT') ||
        s.includes('STATION') || s.includes('CENTER') || s.includes('CENTRE') ||
        s.includes('MOVEMENT') || s.includes('CONNECT') || s.includes('WAITING')
      ) {
        return 'In Transit';
      }

      // 9. Pending
      if (s.includes('PENDING') || s.includes('BOOKED') || s.includes('ORDER CREATED') || s.includes('NEW')) {
        return 'Pending';
      }

      // Fallback: strictly Other / Unknown to avoid creating developer key buttons in UI
      return 'Other / Unknown';
    }

    /**
     * Create standard shipment object
     */
    createShipment({
      id,
      awb = '',
      courier = 'Shiprocket',
      partnerCourier = '',
      orderId = '',
      status = 'Tracking Not Available',
      statusNote = '',
      pdfName = '',
      pdfSize = 0,
      pdfPage = 1,
      pdfBlobId = null,
      rawExtraction = null
    }) {
      const normalizedCourier = this.getCourierConfig(courier).name;
      const cleanAwb = (awb || '').trim();
      const cleanOrderId = (orderId || '').trim();
      const detectedPartner = partnerCourier || this.detectCarrierFromAwb(cleanAwb) || '';
      const normStatus = this.normalizeStatus(status);
      const mozoTrackUrl = this.getShipmozoTrackingUrl(cleanAwb);
      const portalUrl = 'https://panel.shipmozo.com/track-order';
      const now = new Date().toISOString();

      return {
        id: id || `sc_ship_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        awb: cleanAwb,
        courier: normalizedCourier,
        partnerCourier: detectedPartner,
        orderId: cleanOrderId,
        status: normStatus,
        statusNote: statusNote || 'Click Track to verify on Shipmozo',
        trackingUrl: mozoTrackUrl,
        carrierTrackingUrl: mozoTrackUrl,
        shipmozoTrackingUrl: mozoTrackUrl,
        scans: [],
        portalUrl,
        pdfName: pdfName || 'label.pdf',
        pdfSize: pdfSize || 0,
        pdfPage: pdfPage || 1,
        pdfBlobId: pdfBlobId || null,
        createdAt: now,
        updatedAt: now,
        isVerifiedLive: false,
        rawExtraction: rawExtraction || null
      };
    }

    async getShipments() {
      return this.db.getAllShipments();
    }

    /**
     * Add multiple shipments with strict duplicate prevention
     * @param {Array} newShipments
     * @returns {Promise<{ added: Array, duplicates: Array }>}
     */
    async addShipments(newShipments) {
      if (!Array.isArray(newShipments) || !newShipments.length) {
        return { added: [], duplicates: [] };
      }

      const existing = await this.getShipments();
      const existingKeySet = new Set(
        existing.map(s => `${(s.courier || '').toLowerCase()}::${(s.awb || '').toLowerCase()}`)
      );
      // Also track Order ID + Courier if AWB is missing
      const existingOrderKeySet = new Set(
        existing.filter(s => s.orderId).map(s => `${(s.courier || '').toLowerCase()}::order::${(s.orderId || '').toLowerCase()}`)
      );

      const toAdd = [];
      const duplicates = [];

      for (const item of newShipments) {
        const shipment = this.createShipment(item);
        const awbKey = shipment.awb ? `${shipment.courier.toLowerCase()}::${shipment.awb.toLowerCase()}` : null;
        const orderKey = shipment.orderId ? `${shipment.courier.toLowerCase()}::order::${shipment.orderId.toLowerCase()}` : null;

        const isDuplicateAwb = awbKey && existingKeySet.has(awbKey);
        const isDuplicateOrder = !shipment.awb && orderKey && existingOrderKeySet.has(orderKey);

        if (isDuplicateAwb || isDuplicateOrder) {
          duplicates.push(shipment);
        } else {
          if (awbKey) existingKeySet.add(awbKey);
          if (orderKey) existingOrderKeySet.add(orderKey);
          toAdd.push(shipment);
        }
      }

      if (toAdd.length > 0) {
        await this.db.saveShipmentsBatch(toAdd);
        this.notify('shipments:added', { count: toAdd.length, shipments: toAdd });
      }

      return { added: toAdd, duplicates };
    }

    async updateShipment(id, updates) {
      const existing = await this.getShipments();
      const current = existing.find(s => s.id === id);
      if (!current) throw new Error('Shipment not found');

      const courier = updates.courier ? this.getCourierConfig(updates.courier).name : current.courier;
      const awb = updates.awb !== undefined ? updates.awb.trim() : current.awb;
      const orderId = updates.orderId !== undefined ? updates.orderId.trim() : current.orderId;
      const partnerCourier = updates.partnerCourier !== undefined ? updates.partnerCourier : (current.partnerCourier || this.detectCarrierFromAwb(awb) || '');
      const status = updates.status ? this.normalizeStatus(updates.status) : current.status;
      const mozoUrl = this.getShipmozoTrackingUrl(awb);

      const updated = {
        ...current,
        ...updates,
        courier,
        partnerCourier,
        awb,
        orderId,
        status,
        trackingUrl: mozoUrl,
        carrierTrackingUrl: mozoUrl,
        shipmozoTrackingUrl: mozoUrl,
        updatedAt: new Date().toISOString()
      };

      await this.db.saveShipment(updated);
      this.notify('shipment:updated', updated);
      return updated;
    }

    async deleteShipment(id) {
      await this.db.deleteShipment(id);
      this.notify('shipment:deleted', { id });
      return true;
    }

    async deleteShipmentsBatch(ids) {
      if (!Array.isArray(ids)) return false;
      for (const id of ids) {
        await this.db.deleteShipment(id);
      }
      this.notify('shipments:batch_deleted', { count: ids.length, ids });
      return true;
    }

    async clearAll() {
      await this.db.clearAllShipments();
      if (global.__shipcrop_blob_cache) global.__shipcrop_blob_cache.clear();
      this.notify('shipments:cleared', {});
      return true;
    }

    async storePDFBlob(blobId, blob, fileName) {
      return this.db.storePDFBlob(blobId, blob, fileName);
    }

    async getPDFBlob(blobId) {
      return this.db.getPDFBlob(blobId);
    }

    /**
     * Resolve API Base URL whether running on http://localhost:3000, hosted domain, or file:///
     */
    _getApiBase() {
      if (typeof window !== 'undefined' && window.location) {
        if (window.location.protocol === 'file:') {
          return 'http://localhost:3000';
        }
        return '';
      }
      return 'http://localhost:3000';
    }

    /**
     * Fetch live status for a single AWB
     */
    async fetchLiveStatus(awb, courier = '', partnerCourier = '') {
      if (!awb || !awb.trim()) return null;
      const cleanAwb = awb.trim();
      const isShipmozo = (courier || '').toLowerCase().includes('mozo') || (partnerCourier || '').toLowerCase().includes('mozo');

      // 1. Direct Shipmozo native tracking query
      // Shipmozo's official tracking endpoint supports open CORS, enabling instant retrieval in both browser and server
      if (isShipmozo || (!courier && !partnerCourier)) {
        try {
          const mozoUrl = `https://webparex.in/public/api/customer/btp/track-order?tracking_number=${encodeURIComponent(cleanAwb)}`;
          const mozoRes = await fetch(mozoUrl, { method: 'GET' });
          if (mozoRes.ok) {
            const json = await mozoRes.json();
            if (json && json.result === '1' && Array.isArray(json.data) && json.data.length > 0) {
              const item = json.data[0];
              const parentCourier = (item.parent_courier || '').trim();
              const fullCourier = (item.courier || '').trim();
              const rawAssigned = fullCourier || parentCourier || '';
              const assignedCourier = rawAssigned ? (this.getCourierConfig(rawAssigned).name || rawAssigned) : (this.detectCarrierFromAwb(cleanAwb) || 'Shipmozo');
              const rawStatus = (item.current_status || '').toUpperCase();
              const isCancelled = item.order_cancelled === 'YES';

              const norm = isCancelled ? 'Cancelled' : this.normalizeStatus(rawStatus);

              const scans = Array.isArray(item.scan) && item.scan.length > 0
                ? item.scan
                : (Array.isArray(item.brief_details) ? item.brief_details : []);

              let latestDetail = '';
              let statusTime = '';
              if (Array.isArray(item.scan) && item.scan.length > 0) {
                const latestScan = item.scan[0];
                const loc = latestScan.location ? ` at ${latestScan.location}` : '';
                const st = latestScan.status || norm;
                const dt = latestScan.date || '';
                const tm = latestScan.time || '';
                latestDetail = `${st}${loc}${dt || tm ? ` (${[dt, tm].filter(Boolean).join(', ')})` : ''}`;
                statusTime = `${dt} ${tm}`.trim();
              } else if (Array.isArray(item.brief_details) && item.brief_details.length > 0) {
                const last = item.brief_details[item.brief_details.length - 1];
                latestDetail = `${last.status || norm}${last.date ? ` on ${last.date}` : ''}${last.time ? ` at ${last.time}` : ''}`;
                statusTime = `${last.date || ''} ${last.time || ''}`.trim();
              } else if (item.expected_delivery_date) {
                latestDetail = `Expected: ${item.expected_delivery_date}`;
              }

              const mozoTrackUrl = this.getShipmozoTrackingUrl(cleanAwb);

              return {
                success: true,
                awb: cleanAwb,
                courier: assignedCourier,
                partnerCourier: fullCourier || assignedCourier,
                fullCourier: fullCourier || assignedCourier,
                orderId: item.order_id || '',
                status: norm,
                statusDetail: latestDetail || `${norm} via ${fullCourier || assignedCourier}`,
                rawStatus: item.current_status,
                isLive: true,
                scans: scans,
                updatedAt: statusTime ? new Date(statusTime).toISOString() : new Date().toISOString(),
                trackingUrl: mozoTrackUrl,
                carrierTrackingUrl: mozoTrackUrl,
                shipmozoTrackingUrl: mozoTrackUrl
              };
            }
          }
        } catch (e) {
          // Proceed to server fallback
        }
      }

      // 2. Query local server /api/tracking/live-status
      const base = this._getApiBase();
      const detectedPartner = partnerCourier || '';
      const url = `${base}/api/tracking/live-status?awb=${encodeURIComponent(cleanAwb)}&courier=${encodeURIComponent(courier)}&partnerCourier=${encodeURIComponent(detectedPartner)}`;

      try {
        const response = await fetch(url, { method: 'GET' });
        if (response.ok) {
          const data = await response.json();
          if (data && data.status) {
            return {
              ...data,
              status: this.normalizeStatus(data.status)
            };
          }
        }
      } catch (err) {
        // Direct Delhivery fallback if running standalone and server not running
        if (!isShipmozo && /^(14\d{10,13}|23\d{10,13}|31\d{10,13}|\d{12,15})$/.test(cleanAwb)) {
          try {
            const proxyUrl = `https://corsproxy.io/?url=${encodeURIComponent(`https://dlv-api.delhivery.com/v3/unified-tracking?wbn=${cleanAwb}`)}`;
            const proxyRes = await fetch(proxyUrl, { method: 'GET' });
            if (proxyRes.ok) {
              const pData = await proxyRes.json();
              if (pData && pData.data && pData.data[0] && pData.data[0].status) {
                const rawSt = (pData.data[0].status.status || '').toUpperCase();
                return {
                  success: true,
                  awb: cleanAwb,
                  courier: 'Delhivery',
                  status: this.normalizeStatus(rawSt),
                  statusDetail: pData.data[0].status.instructions || rawSt,
                  isLive: true,
                  updatedAt: pData.data[0].status.statusDateTime ? new Date(pData.data[0].status.statusDateTime).toISOString() : new Date().toISOString()
                };
              }
            }
          } catch (pe) {}
        }
      }

      // If live tracking data cannot be retrieved:
      // Return 'Tracking Not Available' with open official tracking option. Never assign Active!
      return {
        success: false,
        awb: cleanAwb,
        courier: partnerCourier || courier,
        status: 'Tracking Not Available',
        statusDetail: `Tracking Not Available - Open Official ${partnerCourier || courier} Tracking`,
        isLive: false
      };
    }

    /**
     * Synchronize and fetch accurate live delivery statuses for all shipments
     * @param {Function} onProgress ({ current, total, percent })
     * @returns {Promise<{ updatedCount: number, shipments: Array }>}
     */
    async syncAllLiveStatuses(onProgress) {
      const allShipments = await this.getShipments();
      const eligible = allShipments.filter(s => s.awb && s.awb.trim());

      if (eligible.length === 0) {
        return { updatedCount: 0, shipments: allShipments };
      }

      const base = this._getApiBase();
      let updatedCount = 0;
      const updatedShipments = [...allShipments];

      // Process in controlled chunks of 10 items for incremental live progress and rock-solid stability
      const BATCH_SIZE = 10;
      for (let b = 0; b < eligible.length; b += BATCH_SIZE) {
        const chunk = eligible.slice(b, b + BATCH_SIZE);
        const batchPayload = chunk.map(s => ({
          id: s.id,
          awb: s.awb,
          courier: s.courier,
          partnerCourier: s.partnerCourier || ''
        }));

        let chunkResults = null;
        try {
          const resp = await fetch(`${base}/api/tracking/batch-status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: batchPayload })
          });

          if (resp.ok) {
            const data = await resp.json();
            if (data.success && Array.isArray(data.results)) {
              chunkResults = data.results;
            }
          }
        } catch (e) {
          chunkResults = null;
        }

        // Fallback to fetchLiveStatus for this chunk if batch API failed
        if (!chunkResults) {
          chunkResults = await Promise.all(chunk.map(async (item) => {
            try {
              const live = await this.fetchLiveStatus(item.awb, item.courier, item.partnerCourier);
              return { id: item.id, awb: item.awb, ...live };
            } catch (err) {
              return { id: item.id, awb: item.awb, success: false, status: 'Tracking Not Available' };
            }
          }));
        }

        const resultMap = new Map(chunkResults.map(r => [r.id || r.awb, r]));
        for (let i = 0; i < updatedShipments.length; i++) {
          const current = updatedShipments[i];
          const match = resultMap.get(current.id) || resultMap.get(current.awb);

          if (match && match.status) {
            const normStatus = this.normalizeStatus(match.status);
            const partner = match.fullCourier || match.partnerCourier || match.courier || current.partnerCourier || '';
            const mozoUrl = this.getShipmozoTrackingUrl(current.awb);
            updatedShipments[i] = {
              ...current,
              partnerCourier: partner,
              trackingUrl: mozoUrl,
              carrierTrackingUrl: mozoUrl,
              shipmozoTrackingUrl: mozoUrl,
              orderId: match.orderId || current.orderId || '',
              status: normStatus,
              statusNote: match.statusDetail || (normStatus === 'Tracking Not Available' ? 'Tracking Not Available - Click Open Tracking to check' : current.statusNote),
              scans: match.scans || current.scans || [],
              isVerifiedLive: match.success && match.isLive !== false,
              updatedAt: match.updatedAt || new Date().toISOString()
            };
            updatedCount++;
          }
        }

        // Save progress after each chunk to IndexedDB so progress is never lost on refresh
        await this.db.saveShipmentsBatch(updatedShipments);

        const currentCount = Math.min(b + BATCH_SIZE, eligible.length);
        const percent = Math.round((currentCount / eligible.length) * 100);
        if (typeof onProgress === 'function') {
          onProgress({
            current: currentCount,
            total: eligible.length,
            percent: percent
          });
        }
      }

      this.notify('shipments:live_synced', { count: updatedCount, shipments: updatedShipments });
      return { updatedCount, shipments: updatedShipments };
    }

    /**
     * Compute statistics for compact summary dashboard
     * Preserves separate counts for every status, including RTO In Transit, RTO Delivered, NDR, etc.
     */
    computeSummary(shipments = []) {
      const summary = {
        total: shipments.length,
        delivered: 0,
        undelivered: 0,
        inTransit: 0,
        outForDelivery: 0,
        pending: 0,
        trackingNotAvailable: 0,
        rtoInTransit: 0,
        rtoDelivered: 0,
        ndr: 0,
        cancelled: 0,
        lost: 0,
        other: 0,
        // Map of status -> count for all statuses
        statuses: {
          'Delivered': 0,
          'In Transit': 0,
          'Out for Delivery': 0,
          'Pending': 0,
          'Tracking Not Available': 0,
          'RTO In Transit': 0,
          'RTO Delivered': 0,
          'NDR': 0,
          'Undelivered': 0,
          'Cancelled': 0,
          'Lost': 0,
          'Other / Unknown': 0
        }
      };

      shipments.forEach(s => {
        const norm = this.normalizeStatus(s.status);
        if (summary.statuses[norm] === undefined) {
          summary.statuses[norm] = 0;
        }
        summary.statuses[norm]++;

        if (norm === 'Delivered') summary.delivered++;
        else if (norm === 'In Transit') summary.inTransit++;
        else if (norm === 'Out for Delivery') summary.outForDelivery++;
        else if (norm === 'Pending') summary.pending++;
        else if (norm === 'Tracking Not Available') summary.trackingNotAvailable++;
        else if (norm === 'RTO In Transit') summary.rtoInTransit++;
        else if (norm === 'RTO Delivered') summary.rtoDelivered++;
        else if (norm === 'NDR') summary.ndr++;
        else if (norm === 'Undelivered') summary.undelivered++;
        else if (norm === 'Cancelled') summary.cancelled++;
        else if (norm === 'Lost') summary.lost++;
        else summary.other++;
      });

      return summary;
    }

    /**
     * Export all current shipments to clean CSV file
     */
    exportCSV(shipments = []) {
      const headers = ['AWB / Tracking ID', 'Courier Platform', 'Carrier Partner', 'Order ID', 'Delivery Status', 'Tracking Link', 'Original PDF', 'Last Updated'];
      const rows = shipments.map(s => [
        `"${(s.awb || '').replace(/"/g, '""')}"`,
        `"${(s.courier || '').replace(/"/g, '""')}"`,
        `"${(s.partnerCourier || s.courier || '').replace(/"/g, '""')}"`,
        `"${(s.orderId || '').replace(/"/g, '""')}"`,
        `"${(s.status || '').replace(/"/g, '""')}"`,
        `"${(s.trackingUrl || '').replace(/"/g, '""')}"`,
        `"${(s.pdfName || '').replace(/"/g, '""')}"`,
        `"${(s.updatedAt || '').replace(/"/g, '""')}"`
      ]);

      const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `ShipCrop_Tracking_${Date.now()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
  }

  // Expose singleton instance & class
  global.ShipCropTrackingService = TrackingService;
  global.trackingService = new TrackingService();

})(typeof window !== 'undefined' ? window : this);
