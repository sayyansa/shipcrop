/**
 * ShipCrop — ShipMozo Order Tracking
 * Live status from ShipMozo's official public tracking endpoint (open CORS).
 * Ship's instruction 2026-12-13: only ShipMozo tracking for now, fully functional,
 * actual status shown properly like ShipMozo's own track page.
 */
(function () {
  'use strict';

  var API = 'https://webparex.in/public/api/customer/btp/track-order?tracking_number=';
  var OFFICIAL = 'https://panel.shipmozo.com/track-order';
  var RECENT_KEY = 'shipcrop_smz_recent';

  var form = document.getElementById('smzForm');
  var input = document.getElementById('smzAwb');
  var btn = document.getElementById('smzBtn');
  var out = document.getElementById('smzOut');
  var recentBox = document.getElementById('smzRecent');
  if (!form || !input || !out) return;

  function esc(s) {
    return (s == null ? '' : String(s))
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function officialUrl(awb) {
    return awb ? OFFICIAL + '?awb=' + encodeURIComponent(awb) : OFFICIAL;
  }

  /* ---------- status helpers ---------- */
  function statusInfo(raw, cancelled) {
    var s = (raw || '').toUpperCase();
    if (cancelled || s.indexOf('CANCEL') !== -1) return { label: 'Cancelled', color: 'red', step: -1 };
    if (s.indexOf('RTO_DELIVERED') !== -1 || s.indexOf('RTO DELIVERED') !== -1) return { label: 'RTO Delivered', color: 'orange', step: 2 };
    if (s.indexOf('RTO') !== -1 || s.indexOf('RETURN') !== -1) return { label: 'RTO / Returning', color: 'orange', step: 2 };
    if (s.indexOf('DELIVERED') !== -1 && s.indexOf('UNDELIVERED') === -1) return { label: 'Delivered', color: 'green', step: 4 };
    if (s.indexOf('OUT FOR DELIVERY') !== -1 || s.indexOf('OUT_FOR_DELIVERY') !== -1) return { label: 'Out for Delivery', color: 'blue', step: 3 };
    if (s.indexOf('UNDELIVERED') !== -1 || s.indexOf('FAILED') !== -1 || s.indexOf('EXCEPTION') !== -1 || s.indexOf('NDR') !== -1)
      return { label: 'Delivery Attempt Failed', color: 'orange', step: 3 };
    if (s.indexOf('IN TRANSIT') !== -1 || s.indexOf('IN_TRANSIT') !== -1 || s.indexOf('SHIPPED') !== -1 ||
        s.indexOf('DISPATCH') !== -1 || s.indexOf('REACHED') !== -1 || s.indexOf('HUB') !== -1)
      return { label: 'In Transit', color: 'indigo', step: 2 };
    if (s.indexOf('PICKUP_PENDING') !== -1 || s.indexOf('PICKUP PENDING') !== -1)
      return { label: 'Pickup Pending', color: 'grey', step: 0 };
    if (s.indexOf('PICKED') !== -1 || s.indexOf('PICKUP') !== -1 || s.indexOf('PICK_UP') !== -1)
      return { label: 'Picked Up', color: 'indigo', step: 1 };
    if (s.indexOf('BOOKED') !== -1 || s.indexOf('CREATED') !== -1 || s.indexOf('MANIFEST') !== -1 ||
        s.indexOf('ORDER') !== -1 || s.indexOf('PENDING') !== -1)
      return { label: 'Order Booked', color: 'grey', step: 0 };
    return { label: raw ? raw.replace(/_/g, ' ') : 'Status Updated', color: 'blue', step: 2 };
  }

  var STEP_LABELS = ['Booked', 'Picked Up', 'In Transit', 'Out for Delivery', 'Delivered'];

  function stepsHtml(step) {
    if (step < 0) return '';
    var h = '<div class="smz-steps" aria-hidden="true">';
    for (var i = 0; i < STEP_LABELS.length; i++) {
      var cls = i < step ? 'done' : (i === step ? (step === 4 ? 'done' : 'now') : '');
      h += '<div class="smz-step ' + cls + '">' + STEP_LABELS[i] + '</div>';
    }
    return h + '</div>';
  }

  /* ---------- recent searches ---------- */
  function getRecent() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveRecent(awb) {
    var list = getRecent().filter(function (a) { return a !== awb; });
    list.unshift(awb);
    list = list.slice(0, 5);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (e) {}
    renderRecent();
  }
  function renderRecent() {
    if (!recentBox) return;
    var list = getRecent();
    if (!list.length) { recentBox.innerHTML = ''; return; }
    recentBox.innerHTML = '<span>Recent:</span>' + list.map(function (a) {
      return '<button type="button" class="smz-chip" data-awb="' + esc(a) + '">' + esc(a) + '</button>';
    }).join('');
    recentBox.querySelectorAll('.smz-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        input.value = chip.getAttribute('data-awb');
        track(input.value);
      });
    });
  }

  /* ---------- rendering ---------- */
  function showLoading(awb) {
    out.innerHTML = '<div class="smz-result smz-loading"><div class="smz-spinner"></div>' +
      'Checking live status for <strong>' + esc(awb) + '</strong>…</div>';
  }

  function showError(title, msg, awb) {
    out.innerHTML = '<div class="smz-error"><h3>' + esc(title) + '</h3><p>' + esc(msg) + '</p>' +
      '<a class="smz-official" href="' + officialUrl(awb) + '" target="_blank" rel="noopener">Check on ShipMozo Official Page ↗</a></div>';
  }

  function scanList(item) {
    var scans = [];
    if (Array.isArray(item.scan) && item.scan.length) scans = item.scan.slice();
    else if (Array.isArray(item.brief_details) && item.brief_details.length) scans = item.brief_details.slice().reverse();
    return scans;
  }

  function renderResult(awb, item) {
    var cancelled = item.order_cancelled === 'YES';
    var info = statusInfo(item.current_status, cancelled);
    var courier = (item.courier || item.parent_courier || 'ShipMozo').trim();
    var scans = scanList(item);
    var latest = scans[0] || null;

    var meta = '';
    meta += '<div><small>Courier</small><strong>' + esc(courier) + '</strong></div>';
    if (item.order_id) meta += '<div><small>Order ID</small><strong>' + esc(item.order_id) + '</strong></div>';
    if (item.expected_delivery_date) meta += '<div><small>Expected Delivery</small><strong>' + esc(item.expected_delivery_date) + '</strong></div>';
    if (latest && (latest.date || latest.time)) {
      meta += '<div><small>Last Update</small><strong>' + esc([latest.date, latest.time].filter(Boolean).join(', ')) + '</strong></div>';
    }
    if (latest && latest.location) meta += '<div><small>Current Location</small><strong>' + esc(latest.location) + '</strong></div>';

    var timeline = '';
    if (scans.length) {
      timeline = '<div class="smz-timeline"><h3>Tracking History (' + scans.length + ' updates)</h3>' + scans.map(function (sc, i) {
        var st = (sc.status || sc.remark || sc.activity || 'Update').toString().replace(/_/g, ' ');
        var loc = sc.location || sc.city || '';
        var when = [sc.date, sc.time].filter(Boolean).join(', ');
        return '<div class="smz-scan' + (i === 0 ? ' latest' : '') + (i >= 10 ? ' hidden-scan' : '') + '">' +
          '<div class="smz-scan-status">' + esc(st) + '</div>' +
          (loc ? '<div class="smz-scan-loc">📍 ' + esc(loc) + '</div>' : '') +
          (when ? '<div class="smz-scan-time">' + esc(when) + '</div>' : '') +
          '</div>';
      }).join('') +
        (scans.length > 10 ? '<button type="button" class="smz-showall" id="smzShowAll">Show all ' + scans.length + ' updates</button>' : '') +
        '</div>';
    }

    out.innerHTML =
      '<div class="smz-result">' +
        '<div class="smz-result-head"><div>' +
          '<span class="smz-status ' + info.color + '">' + esc(info.label) + '</span>' +
          '<div class="smz-awb">' + esc(awb) + '</div>' +
        '</div></div>' +
        stepsHtml(info.step) +
        '<div class="smz-meta">' + meta + '</div>' +
        timeline +
        '<a class="smz-official" href="' + officialUrl(awb) + '" target="_blank" rel="noopener">View on ShipMozo Official Page ↗</a>' +
      '</div>';
    var showAll = document.getElementById('smzShowAll');
    if (showAll) {
      showAll.addEventListener('click', function () {
        out.querySelectorAll('.hidden-scan').forEach(function (el) { el.classList.remove('hidden-scan'); });
        showAll.remove();
      });
    }
    out.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ---------- tracking ---------- */
  function track(rawAwb) {
    var awb = (rawAwb || '').trim().replace(/\s+/g, '');
    if (!awb) {
      showError('Enter your AWB number', 'Please type the AWB / tracking number from your shipping label, then press Track Order.', '');
      input.focus();
      return;
    }
    if (awb.length < 6) {
      showError('AWB number looks too short', 'Please check the AWB / tracking number on your label and try again.', awb);
      return;
    }
    input.value = awb;
    btn.disabled = true;
    btn.textContent = 'Tracking…';
    showLoading(awb);

    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 20000) : null;

    fetch(API + encodeURIComponent(awb), ctrl ? { signal: ctrl.signal } : {})
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) {
        if (json && String(json.result) === '1' && Array.isArray(json.data) && json.data.length) {
          saveRecent(awb);
          renderResult(awb, json.data[0]);
          try {
            var u = new URL(window.location.href);
            u.searchParams.set('awb', awb);
            window.history.replaceState(null, '', u.toString());
          } catch (e) {}
        } else {
          showError('Tracking number not found',
            'ShipMozo has no record for "' + awb + '". This tracker works only for ShipMozo shipments — AWB numbers from Meesho, Shiprocket or other platforms will not work here. If this is a ShipMozo AWB, please re-check the number on your label; a newly booked order may take a few hours to appear.',
            awb);
        }
      })
      .catch(function () {
        // Fallback: ShipCrop server proxy (live site par; preview par ye nahi chalta)
        return fetch('/api/tracking/live-status?awb=' + encodeURIComponent(awb) + '&courier=shipmozo')
          .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
          .then(function (data) {
            if (data && data.isLive) {
              saveRecent(awb);
              renderResult(awb, {
                order_id: data.orderId || '',
                courier: data.fullCourier || data.partnerCourier || data.courier || 'ShipMozo',
                current_status: data.rawStatus || data.status || '',
                order_cancelled: data.orderCancelled ? 'YES' : 'NO',
                expected_delivery_date: data.expectedDeliveryDate || '',
                scan: Array.isArray(data.scans) ? data.scans : []
              });
            } else if (data && data.status === 'Tracking Not Available') {
              showError('Tracking number not found',
                'ShipMozo has no record for "' + awb + '". This tracker works only for ShipMozo shipments — AWB numbers from Meesho, Shiprocket or other platforms will not work here. If this is a ShipMozo AWB, please re-check the number on your label; a newly booked order may take a few hours to appear.',
                awb);
            } else {
              throw new Error('no data');
            }
          })
          .catch(function () {
            showError('Could not fetch live status',
            'The live tracking service did not respond. Please check your internet connection and try again, or open the official ShipMozo tracking page.',
            awb);
          });
      })
      .finally(function () {
        if (timer) clearTimeout(timer);
        btn.disabled = false;
        btn.textContent = 'Track Order';
      });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    track(input.value);
  });

  renderRecent();

  // Deep link: tracking.html?awb=XXXX auto-tracks
  try {
    var q = new URLSearchParams(window.location.search).get('awb');
    if (q) { input.value = q; track(q); }
  } catch (e) {}
})();
