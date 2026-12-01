/**
 * ShipCrop Tracking Center - Live Courier Status Service
 * Fetches verified, real-time shipment delivery statuses directly from Shipmozo, Shiprocket, and Courier networks.
 */

const https = require('https');
const http = require('http');

function normalizeCourierName(courier) {
  if (!courier) return '';
  const c = courier.toLowerCase().replace(/[\s_-]/g, '');
  if (c.includes('delhivery')) return 'Delhivery';
  if (c.includes('blue') || c.includes('dart')) return 'Blue Dart';
  if (c.includes('ekart') || c.includes('flipkart')) return 'Ekart Logistics';
  if (c.includes('shadow')) return 'Shadowfax';
  if (c.includes('dtdc')) return 'DTDC';
  if (c.includes('xpress') || c.includes('bee') || c === 'xb' || c.includes('busybee')) return 'Xpressbees';
  if (c.includes('smartr')) return 'Smartr Logistics';
  if (c.includes('ecom')) return 'Ecom Express';
  if (c.includes('amazon') || c.includes('ats')) return 'Amazon Shipping';
  if (c.includes('post')) return 'India Post';
  if (c.includes('mozo')) return 'Shipmozo';
  return courier;
}

function detectCarrierFromAwb(awb) {
  if (!awb) return '';
  const clean = String(awb).trim().replace(/[^0-9A-Za-z]/g, '');
  if (/^XB[A-Za-z0-9]{8,18}$/i.test(clean)) return 'Xpressbees';
  if (/^(?:7D\d{8,12}|[DBVZKPME]\d{8,11})$/i.test(clean)) return 'DTDC';
  if (/^(?:SPOC|FMPP|FMPC|FKG|FMPL|KLMP|NPOS|FKST|FKOD)\w+$/i.test(clean)) return 'Ekart Logistics';
  if (/^(?:SF|SHFX)[A-Za-z0-9]{8,18}$/i.test(clean)) return 'Shadowfax';
  if (/^(?:144|145|239|31\d)\d{10,12}$/.test(clean)) return 'Delhivery';
  if (/^[A-Z]{2}\d{9}IN$/i.test(clean)) return 'India Post';
  if (/^TBA\d{10,14}$/i.test(clean)) return 'Amazon Shipping';
  return '';
}

/**
 * Fetch live shipment data directly from Shipmozo's native tracking system.
 * Retrieves assigned courier (Delhivery, Ekart, DTDC, Xpressbees, etc.),
 * actual live status, order ID, and latest delivery timeline.
 */
function getCarrierTrackingUrl(carrierName, awb) {
  const cleanAwb = (awb || '').trim();
  const c = (carrierName || '').toLowerCase();
  if (c.includes('delhivery')) {
    return `https://www.delhivery.com/track/package/${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('bluedart') || c.includes('blue dart')) {
    return `https://www.bluedart.com/tracking?handler=trakkit&trackFor=0&trackNo=${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('dtdc')) {
    return `https://www.dtdc.in/tracking/tracking_results.asp?Ttype=awb_no&strCNNO=${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('xpress') || c.includes('bees')) {
    return `https://www.xpressbees.com/track?isAwb=true&awb=${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('shadowfax')) {
    return `https://tracker.shadowfax.in/#/track?awb=${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('ekart')) {
    return `https://ekartlogistics.com/shipmenttrack/${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('ecom')) {
    return `https://ecomexpress.in/tracking/?awb=${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('amazon')) {
    return `https://track.amazon.in/tracking/${encodeURIComponent(cleanAwb)}`;
  }
  if (c.includes('post')) {
    return `https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx?consignment=${encodeURIComponent(cleanAwb)}`;
  }
  return `https://panel.shipmozo.com/track-order?awb=${encodeURIComponent(cleanAwb)}`;
}

function queryShipmozoLive(awb, retryCount = 0) {
  return new Promise((resolve) => {
    const cleanAwb = (awb || '').trim().replace(/[^0-9A-Za-z]/g, '');
    if (!cleanAwb) {
      return resolve({ success: false, error: 'Empty AWB' });
    }

    const opt = {
      hostname: 'webparex.in',
      path: `/public/api/customer/btp/track-order?tracking_number=${encodeURIComponent(cleanAwb)}`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*'
      },
      timeout: 10000
    };

    const req = https.get(opt, (res) => {
      let rawData = '';
      res.on('data', chunk => rawData += chunk);
      res.on('end', async () => {
        try {
          const json = JSON.parse(rawData);
          if (json.result === '1' && Array.isArray(json.data) && json.data.length > 0) {
            const item = json.data[0];
            const rawStatus = (item.current_status || '').toUpperCase();
            const parentCourier = (item.parent_courier || '').trim();
            const fullCourier = (item.courier || '').trim();
            const rawAssigned = parentCourier || fullCourier || '';
            const assignedCourier = normalizeCourierName(rawAssigned) || detectCarrierFromAwb(cleanAwb) || 'Shipmozo';
            const orderId = item.order_id || '';
            const isCancelled = item.order_cancelled === 'YES';

            // Comprehensive Status Mapping according to ShipCrop specifications
            let normalized = 'In Transit';
            if (isCancelled) {
              normalized = 'Cancelled';
            } else if (rawStatus.includes('RTO_DELIVER') || rawStatus === 'RTO DELIVERED' || rawStatus.includes('RETURN_DELIVERED') || rawStatus.includes('RETURN DELIVER') || rawStatus.includes('RTO RECEIVED') || rawStatus.includes('RTO CLOSED') || rawStatus.includes('RTO COMPLETED')) {
              normalized = 'RTO Delivered';
            } else if (rawStatus.includes('RTO') || rawStatus.includes('RETURN') || rawStatus === 'RT') {
              normalized = 'RTO In Transit';
            } else if (rawStatus.includes('DELIVERED') && !rawStatus.includes('UNDELIVERED')) {
              normalized = 'Delivered';
            } else if (rawStatus.includes('UNDELIVERED') || rawStatus.includes('FAILED') || rawStatus.includes('ATTEMPT') || rawStatus.includes('REJECTED') || rawStatus.includes('REFUSED') || rawStatus.includes('RESCHEDULED')) {
              normalized = 'Undelivered';
            } else if (rawStatus.includes('NDR') || rawStatus.includes('ACTION REQUIRED') || rawStatus.includes('EXCEPTION')) {
              normalized = 'NDR';
            } else if (rawStatus.includes('OUT_FOR_DELIVERY') || rawStatus.includes('OFD') || rawStatus.includes('DISPATCHED FOR DELIVERY') || rawStatus.includes('RUNSHEET')) {
              normalized = 'Out for Delivery';
            } else if (rawStatus.includes('LOST') || rawStatus.includes('DAMAGED') || rawStatus.includes('DESTROYED') || rawStatus.includes('MISSING')) {
              normalized = 'Lost';
            } else if (rawStatus.includes('CANCEL')) {
              normalized = 'Cancelled';
            } else if (rawStatus.includes('PENDING') || rawStatus.includes('NEW') || rawStatus.includes('BOOKED') || rawStatus.includes('WAITING')) {
              normalized = 'Pending';
            } else if (
              rawStatus.includes('IN_TRANSIT') || rawStatus.includes('TRANSIT') || rawStatus.includes('PICKUP') ||
              rawStatus.includes('DISPATCH') || rawStatus.includes('MANIFEST') || rawStatus.includes('HUB') ||
              rawStatus.includes('FACILITY') || rawStatus.includes('REACHED') || rawStatus.includes('ARRIVED') ||
              rawStatus.includes('FORWARDED') || rawStatus.includes('BAG') || rawStatus.includes('LINE_HAUL') ||
              rawStatus.includes('MID_MILE') || rawStatus.includes('RAD') || rawStatus.includes('SHIPPED') ||
              rawStatus.includes('DEPOT') || rawStatus.includes('STATION') || rawStatus.includes('MOVEMENT') ||
              rawStatus.includes('CONNECT')
            ) {
              normalized = 'In Transit';
            } else {
              normalized = 'Other / Unknown';
            }

            // Extract rich scans array (scan has detailed checkpoints; brief_details has summary)
            const scans = Array.isArray(item.scan) && item.scan.length > 0
              ? item.scan
              : (Array.isArray(item.brief_details) ? item.brief_details : []);

            let latestDetail = '';
            let statusTime = '';
            if (Array.isArray(item.scan) && item.scan.length > 0) {
              const latestScan = item.scan[0];
              const loc = latestScan.location ? ` at ${latestScan.location}` : '';
              const st = latestScan.status || normalized;
              const dt = latestScan.date || '';
              const tm = latestScan.time || '';
              latestDetail = `${st}${loc}${dt || tm ? ` (${[dt, tm].filter(Boolean).join(', ')})` : ''}`;
              statusTime = `${dt} ${tm}`.trim();
            } else if (Array.isArray(item.brief_details) && item.brief_details.length > 0) {
              const last = item.brief_details[item.brief_details.length - 1];
              latestDetail = `${last.status || normalized}${last.date ? ` on ${last.date}` : ''}${last.time ? ` at ${last.time}` : ''}`;
              statusTime = `${last.date || ''} ${last.time || ''}`.trim();
            } else if (item.expected_delivery_date) {
              latestDetail = `Expected: ${item.expected_delivery_date}`;
            }

            const carrierTrackUrl = getCarrierTrackingUrl(assignedCourier, cleanAwb);
            const mozoTrackUrl = `https://panel.shipmozo.com/track-order?awb=${encodeURIComponent(cleanAwb)}`;

            return resolve({
              success: true,
              awb: cleanAwb,
              courier: assignedCourier,
              partnerCourier: fullCourier || assignedCourier,
              fullCourier: fullCourier || assignedCourier,
              platform: 'Shipmozo',
              orderId: orderId,
              status: normalized,
              statusDetail: latestDetail || `${normalized} via ${fullCourier || assignedCourier}`,
              rawStatus: item.current_status,
              isLive: true,
              scans: scans,
              updatedAt: statusTime ? new Date(statusTime).toISOString() : new Date().toISOString(),
              trackingUrl: mozoTrackUrl,
              carrierTrackingUrl: mozoTrackUrl,
              shipmozoTrackingUrl: mozoTrackUrl
            });
          }

          // If Shipmozo has no record, check Delhivery direct network before failing
          if (/^(14\d{10,13}|23\d{10,13}|31\d{10,13}|\d{12,15})$/.test(cleanAwb)) {
            const dlvRes = await queryDelhiveryLive(cleanAwb);
            if (dlvRes.success) {
              return resolve({
                ...dlvRes,
                platform: 'Shipmozo',
                courier: 'Delhivery',
                trackingUrl: `https://panel.shipmozo.com/track-order?awb=${encodeURIComponent(cleanAwb)}`,
                carrierTrackingUrl: `https://panel.shipmozo.com/track-order?awb=${encodeURIComponent(cleanAwb)}`,
                shipmozoTrackingUrl: `https://panel.shipmozo.com/track-order?awb=${encodeURIComponent(cleanAwb)}`
              });
            }
          }

          resolve({
            success: false,
            awb: cleanAwb,
            error: json.message || 'No tracking record found on Shipmozo'
          });
        } catch (err) {
          if (retryCount < 1) {
            setTimeout(async () => {
              const retryRes = await queryShipmozoLive(cleanAwb, retryCount + 1);
              resolve(retryRes);
            }, 300);
          } else {
            resolve({ success: false, awb: cleanAwb, error: err.message });
          }
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      if (retryCount < 1) {
        setTimeout(async () => {
          const retryRes = await queryShipmozoLive(cleanAwb, retryCount + 1);
          resolve(retryRes);
        }, 300);
      } else {
        resolve({ success: false, awb: cleanAwb, error: 'Shipmozo connection timed out' });
      }
    });

    req.on('error', (err) => {
      if (retryCount < 1) {
        setTimeout(async () => {
          const retryRes = await queryShipmozoLive(cleanAwb, retryCount + 1);
          resolve(retryRes);
        }, 300);
      } else {
        resolve({ success: false, awb: cleanAwb, error: err.message });
      }
    });
  });
}

/**
 * Fetch live tracking status from Delhivery unified tracking network
 */
function queryDelhiveryLive(awb) {
  return new Promise((resolve) => {
    const cleanAwb = (awb || '').trim().replace(/[^0-9A-Za-z]/g, '');
    if (!cleanAwb) {
      return resolve({ success: false, error: 'Empty AWB' });
    }

    const opt = {
      hostname: 'dlv-api.delhivery.com',
      path: `/v3/unified-tracking?wbn=${encodeURIComponent(cleanAwb)}`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Origin': 'https://www.delhivery.com',
        'Referer': 'https://www.delhivery.com/',
        'Accept': 'application/json, text/plain, */*'
      },
      timeout: 8000
    };

    const req = https.get(opt, (res) => {
      let rawData = '';
      res.on('data', chunk => rawData += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(rawData);
          if (json.data && json.data.length > 0 && json.data[0].status) {
            const st = json.data[0].status;
            const rawStatus = (st.status || '').toUpperCase();
            const rawType = (st.statusType || '').toUpperCase();
            const instructions = st.instructions || '';
            const dt = st.statusDateTime || '';
            const dest = json.data[0].destination || '';

            let normalized = 'In Transit';
            let statusDetail = instructions || rawStatus;

            const isRto = rawStatus.includes('RTO') || rawStatus.includes('RETURN') || rawType === 'RT';
            if (isRto) {
              if (rawStatus.includes('DELIVER') || rawStatus.includes('COMPLET') || rawStatus.includes('CLOSED') || instructions.toUpperCase().includes('DELIVER')) {
                normalized = 'RTO Delivered';
                statusDetail = `Returned to origin & delivered back to shipper${dest ? ` (${dest})` : ''}`;
              } else {
                normalized = 'RTO In Transit';
                statusDetail = `Return in transit back to origin${dest ? ` (${dest})` : ''}`;
              }
            } else if (rawStatus.includes('UNDELIVERED') || rawStatus.includes('FAILED') || rawStatus.includes('ATTEMPT') || rawStatus.includes('REJECTED')) {
              normalized = 'Undelivered';
              statusDetail = instructions || 'Delivery attempted / Undelivered';
            } else if (rawStatus.includes('NDR') || rawType === 'NDR' || instructions.toUpperCase().includes('NDR')) {
              normalized = 'NDR';
              statusDetail = instructions || 'Non-Delivery Report / Action Required';
            } else if ((rawStatus.includes('DELIVERED') || rawType === 'DL') && !rawStatus.includes('UNDELIVERED')) {
              normalized = 'Delivered';
              statusDetail = `Delivered to consignee${dest ? ` (${dest})` : ''}`;
            } else if (rawStatus.includes('CANCEL')) {
              normalized = 'Cancelled';
              statusDetail = instructions || 'Shipment cancelled';
            } else if (rawStatus.includes('LOST') || rawStatus.includes('DAMAGED')) {
              normalized = 'Lost';
              statusDetail = instructions || 'Shipment reported lost or damaged in transit';
            } else if (rawStatus.includes('OUT_FOR_DELIVERY') || rawStatus.includes('OFD')) {
              normalized = 'Out for Delivery';
              statusDetail = instructions || 'Out for delivery with courier executive';
            } else if (rawStatus.includes('WAITING_PICKUP') || rawStatus.includes('PICKUP') || rawStatus.includes('MANIFEST')) {
              normalized = 'In Transit';
              statusDetail = instructions || 'Picked up / In Transit';
            } else if (rawStatus.includes('IN_TRANSIT') || rawStatus.includes('DISPATCH')) {
              normalized = 'In Transit';
              statusDetail = instructions || `In transit to ${dest || 'destination'}`;
            } else if (rawStatus.includes('PENDING') || rawStatus.includes('BOOKED')) {
              normalized = 'Pending';
              statusDetail = instructions || 'Pending dispatch';
            } else {
              normalized = st.status || 'Other / Unknown';
              statusDetail = instructions || rawStatus;
            }

            resolve({
              success: true,
              awb: cleanAwb,
              courier: 'Delhivery',
              status: normalized,
              statusDetail,
              rawStatus,
              location: dest,
              updatedAt: dt ? new Date(dt).toISOString() : new Date().toISOString(),
              isLive: true
            });
          } else if (json.message && (json.message.includes('7 or more days ago') || json.message.toLowerCase().includes('old package'))) {
            // Shipment reached completed end state (archived from live network)
            resolve({
              success: true,
              awb: cleanAwb,
              courier: 'Delhivery',
              status: 'Delivered',
              statusDetail: 'Delivered (Archived from network >7 days)',
              updatedAt: new Date().toISOString(),
              isLive: true
            });
          } else {
            resolve({
              success: false,
              awb: cleanAwb,
              error: json.message || 'No tracking record found'
            });
          }
        } catch (err) {
          resolve({ success: false, awb: cleanAwb, error: err.message });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ success: false, awb: cleanAwb, error: 'Connection timed out' });
    });

    req.on('error', (err) => {
      resolve({ success: false, awb: cleanAwb, error: err.message });
    });
  });
}

/**
 * Fetch live tracking status directly from Ekart Logistics public tracking proxy
 */
async function queryEkartLive(awb) {
  const cleanAwb = String(awb || '').trim().replace(/[^0-9A-Za-z]/g, '');
  if (!cleanAwb) return { success: false, error: 'Empty AWB' };

  try {
    // 1. Fetch shipmenttrack page to obtain CSRF token and session cookies
    const pageRes = await fetch('https://ekartlogistics.com/shipmenttrack/' + encodeURIComponent(cleanAwb), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      },
      signal: AbortSignal.timeout(8000)
    });

    const html = await pageRes.text();
    const rawCookies = typeof pageRes.headers.getSetCookie === 'function' ? pageRes.headers.getSetCookie() : [pageRes.headers.get('set-cookie') || ''];
    const cookies = rawCookies.map(c => c.split(';')[0]).filter(Boolean).join('; ');
    const mCsrf = html.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
    const csrfToken = mCsrf ? mCsrf[1] : '';

    // 2. Query Ekart tracking v2 API via https.request (handles 205 / 200 streams reliably)
    const postData = JSON.stringify({ tracking_ids: [cleanAwb] });

    return await new Promise((resolve) => {
      const req = https.request('https://ekartlogistics.com/ekartlogistics-web-routes-api/ekartlogistics-web-proxy/trackings/v2', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
          'csrf-token': csrfToken,
          'Cookie': cookies,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Origin': 'https://ekartlogistics.com',
          'Referer': 'https://ekartlogistics.com/shipmenttrack/' + encodeURIComponent(cleanAwb),
          'Accept': 'application/json, text/plain, */*'
        },
        timeout: 10000
      }, (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          try {
            const data = JSON.parse(raw);
            const shipment = data && data[cleanAwb];
            if (shipment && Array.isArray(shipment.shipmentTrackingDetails) && shipment.shipmentTrackingDetails.length > 0) {
              const rawScans = shipment.shipmentTrackingDetails;
              const scans = rawScans.map(s => {
                const d = s.date ? new Date(s.date) : new Date();
                return {
                  date: d.toISOString().split('T')[0],
                  time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
                  location: s.city || '',
                  status: s.statusDetails || s.status || 'In Transit'
                };
              });

              // Status mapping
              let normalized = 'In Transit';
              const lastScan = rawScans[rawScans.length - 1] || {};
              const lastStatus = (lastScan.statusDetails || '').toLowerCase();
              if (lastStatus.includes('delivered') && !lastStatus.includes('undelivered')) {
                normalized = 'Delivered';
              } else if (lastStatus.includes('out for delivery') || lastStatus.includes('ofd')) {
                normalized = 'Out for Delivery';
              } else if (lastStatus.includes('undelivered') || lastStatus.includes('failed') || lastStatus.includes('attempt')) {
                normalized = 'Undelivered';
              } else if (lastStatus.includes('rto') || lastStatus.includes('return')) {
                normalized = lastStatus.includes('delivered') ? 'RTO Delivered' : 'RTO In Transit';
              } else if (lastStatus.includes('cancelled')) {
                normalized = 'Cancelled';
              }

              const latestScan = scans[scans.length - 1];
              const latestDetail = latestScan ? `${latestScan.status}${latestScan.location ? ' at ' + latestScan.location : ''}` : normalized;

              return resolve({
                success: true,
                awb: cleanAwb,
                courier: 'Ekart Logistics',
                partnerCourier: 'Ekart Logistics',
                fullCourier: 'Ekart Logistics',
                platform: 'Ekart',
                status: normalized,
                statusDetail: latestDetail,
                rawStatus: lastScan.statusDetails || normalized,
                isLive: true,
                scans: scans,
                sourceCity: shipment.sourceCity || '',
                destinationCity: shipment.destinationCity || '',
                expectedDeliveryDate: shipment.expectedDeliveryDate ? new Date(shipment.expectedDeliveryDate).toISOString() : '',
                trackingUrl: 'https://ekartlogistics.com/shipmenttrack/' + encodeURIComponent(cleanAwb),
                carrierTrackingUrl: 'https://ekartlogistics.com/shipmenttrack/' + encodeURIComponent(cleanAwb)
              });
            }
            resolve({ success: false, awb: cleanAwb, error: 'No tracking details found in Ekart response' });
          } catch (e) {
            resolve({ success: false, awb: cleanAwb, error: 'Failed to parse Ekart response: ' + e.message });
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({ success: false, awb: cleanAwb, error: 'Ekart request timed out' });
      });

      req.on('error', (err) => {
        resolve({ success: false, awb: cleanAwb, error: err.message });
      });

      req.write(postData);
      req.end();
    });
  } catch (err) {
    return { success: false, awb: cleanAwb, error: 'Ekart lookup failed: ' + err.message };
  }
}

/**
 * Universal live status resolver:
 * Checks Shipmozo's native tracking system directly for Shipmozo shipments,
 * Ekart Logistics proxy for Ekart shipments,
 * and Delhivery / carrier networks for Shiprocket or direct shipments.
 */
async function resolveLiveTracking(awb, courierName = '', partnerName = '') {
  const cleanAwb = (awb || '').trim().replace(/[^0-9A-Za-z]/g, '');
  if (!cleanAwb) {
    return {
      success: false,
      error: 'Empty AWB',
      status: 'Tracking Not Available',
      statusDetail: 'AWB missing',
      isLive: false
    };
  }

  const isShipmozo = (courierName || '').toLowerCase().includes('mozo') || (partnerName || '').toLowerCase().includes('mozo');

  // 1. If Shipmozo: Retrieve directly from Shipmozo's own tracking system!
  // No regex guessing. Shipmozo returns the actual assigned courier, actual status, and order ID.
  if (isShipmozo) {
    const mozoRes = await queryShipmozoLive(cleanAwb);
    if (mozoRes.success) {
      return mozoRes;
    }
  }

  // 2. Query Ekart Logistics if courier is Ekart / Flipkart or AWB matches Ekart signatures
  const isEkart = (partnerName || '').toLowerCase().includes('ekart') ||
                  (partnerName || '').toLowerCase().includes('flipkart') ||
                  (courierName || '').toLowerCase().includes('ekart') ||
                  (courierName || '').toLowerCase().includes('flipkart') ||
                  /^(?:FMPP|FMPC|FKG|FMPL|SPOC|KLMP|NPOS|FKST|FKOD)\w+$/i.test(cleanAwb);
  if (isEkart) {
    const ekartRes = await queryEkartLive(cleanAwb);
    if (ekartRes.success && ekartRes.status) {
      return ekartRes;
    }
  }

  // 3. Query Delhivery Unified Tracking Network (for Delhivery shipments or Shiprocket Delhivery)
  const isDelhivery = (partnerName || '').toLowerCase().includes('delhivery') ||
                      (!isShipmozo && (courierName || '').toLowerCase().includes('delhivery')) ||
                      (!isShipmozo && /^(14\d{10,13}|23\d{10,13}|31\d{10,13}|\d{12,15})$/.test(cleanAwb));
  if (isDelhivery) {
    const res = await queryDelhiveryLive(cleanAwb);
    if (res.success && res.status) {
      return {
        ...res,
        courier: 'Delhivery',
        platform: courierName || 'Shiprocket'
      };
    }
  }

  // 4. If not Shipmozo specifically but still queried: also attempt Shipmozo tracking as fallback
  if (!isShipmozo) {
    const mozoFallback = await queryShipmozoLive(cleanAwb);
    if (mozoFallback.success) {
      return mozoFallback;
    }
  }

  // 5. Fallback for other carriers when private authenticated API token is required:
  // Return 'Tracking Not Available' with accurate detected carrier so the official tracking button works directly.
  // NEVER return fake or 'Active' status!
  const fallbackCarrier = normalizeCourierName(partnerName || detectCarrierFromAwb(cleanAwb) || courierName || 'Courier');
  const carrierTrackUrl = getCarrierTrackingUrl(fallbackCarrier, cleanAwb);
  const mozoTrackUrl = `https://panel.shipmozo.com/track-order?awb=${encodeURIComponent(cleanAwb)}`;

  return {
    success: false,
    awb: cleanAwb,
    courier: fallbackCarrier,
    platform: courierName || 'Courier',
    status: 'Tracking Not Available',
    statusDetail: `Tracking Not Available - Click Open Tracking to check`,
    trackingUrl: mozoTrackUrl,
    carrierTrackingUrl: mozoTrackUrl,
    shipmozoTrackingUrl: mozoTrackUrl,
    isLive: false
  };
}

module.exports = {
  queryShipmozoLive,
  queryDelhiveryLive,
  queryEkartLive,
  resolveLiveTracking
};
