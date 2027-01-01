(function() {
'use strict';
// Landing animations run if hero section or demo container exists on page
const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const addCls = (el, c) => el && el.classList.add(c);
const rmCls = (el, c) => el && el.classList.remove(c);
const ShipCropAnimations = {
_rotatorTimer: null,
_demoTimer: null,
_demoTimeouts: [],
_downloadTimer: null,
initHeroReveal: function() {
const heroTitle = $('.hero-title.hero-animated');
let words = $$('.hero-word');
const sub = $('.hero-subtitle.hero-animated');
const cta = $('.hero-cta-wrap.hero-animated');
const demo = $('#heroDemoContainer');
if (heroTitle && words.length === 0) {
heroTitle.innerHTML = heroTitle.textContent.trim().split(/\s+/).map(w => `<span class="hero-word">${w}</span>`).join(' ');
words = $$('.hero-word');
}
const isInitial = !heroTitle || !heroTitle.dataset.revealedOnce;
    if (heroTitle) heroTitle.dataset.revealedOnce = 'true';
    if (!isInitial || reducedMotion()) {
words.forEach(w => addCls(w, 'revealed'));
[sub, cta, demo].forEach(el => addCls(el, 'revealed'));
return;
}
words.forEach((w, i) => setTimeout(() => addCls(w, 'revealed'), i * 90));
const base = words.length * 90;
if (sub) setTimeout(() => addCls(sub, 'revealed'), base + 80);
if (cta) setTimeout(() => addCls(cta, 'revealed'), base + 220);
if (demo) setTimeout(() => addCls(demo, 'revealed'), base + 380);
},
initMarketplaceRotator: function() {
const sub = $('.hero-subtitle');
// Platform pages name their own marketplace in #heroPlatformName; keep that
// static and correct there. The rotating word is for the homepage only.
if (sub && !document.getElementById('heroPlatformName') && !sub.querySelector('.marketplace-rotator') && sub.textContent.includes('Crop and organize')) {
sub.innerHTML = 'Crop and organize <span class="marketplace-rotator" id="marketplaceRotator" aria-label="Supported marketplaces"><span class="rotator-track" id="rotatorTrack"><span class="rotator-item is-active">Amazon</span><span class="rotator-item">Flipkart</span><span class="rotator-item">Meesho</span><span class="rotator-item">Healthmug</span></span></span> shipping labels for easy printing.';
}
if (this._rotatorTimer) clearInterval(this._rotatorTimer);
const items = $$('.rotator-item');
if (items.length <= 1) return;
let idx = items.findIndex(it => it.classList.contains('is-active'));
if (idx === -1) { idx = 0; addCls(items[0], 'is-active'); }
const rotate = () => {
if (reducedMotion()) return;
const prev = items[idx];
idx = (idx + 1) % items.length;
const next = items[idx];
rmCls(prev, 'is-active');
addCls(prev, 'is-exiting');
addCls(next, 'is-active');
setTimeout(() => rmCls(prev, 'is-exiting'), 460);
};
this._rotatorTimer = setInterval(rotate, 2400);
},
_clearDemoTimeouts: function() {
if (this._demoTimeouts) {
this._demoTimeouts.forEach(t => clearTimeout(t));
this._demoTimeouts = [];
}
},
initProductDemo: function() {
const body = $('#demoBody');
const cursor = $('#mockCursor');
const ripple = $('#cursorRipple');
const stUpload = $('#demoStageUpload');
const stCropper = $('#demoStageCropper');
const btnUpload = $('#demoBtnUploadFake');
const tabAz = $('#demoTabAz');
const frame = $('#demoCropFrame');
const btnDl = $('#demoBtnDownloadFake');
const pill = $('#demoSuccessPill');
if (!body || !cursor || !stUpload || !stCropper) return;
if (this._demoTimer) clearInterval(this._demoTimer);
this._clearDemoTimeouts();
if (reducedMotion() || window.innerWidth <= 768) {
if (window.innerWidth <= 768) {
rmCls(stUpload, 'is-hidden');
rmCls(stCropper, 'is-visible');
cursor.style.display = 'none';
return;
}
addCls(stUpload, 'is-hidden');
addCls(stCropper, 'is-visible');
addCls(frame, 'snapped');
cursor.style.display = 'none';
return;
}
cursor.style.display = 'block';
const getPos = (el) => {
if (!el) return { x: 180, y: 140 };
const b = body.getBoundingClientRect(), r = el.getBoundingClientRect();
return { x: Math.round((r.left - b.left) + r.width / 2), y: Math.round((r.top - b.top) + r.height / 2) };
};
const setPos = (x, y) => { cursor.style.transform = `translate(${x}px, ${y}px)`; };
const click = () => {
if (!ripple) return;
rmCls(ripple, 'is-clicking');
void ripple.offsetWidth;
addCls(ripple, 'is-clicking');
};
const queue = (fn, delay) => this._demoTimeouts.push(setTimeout(fn, delay));
const cycle = () => {
rmCls(stUpload, 'is-hidden');
rmCls(stCropper, 'is-visible');
rmCls(btnUpload, 'is-pressed');
rmCls(btnDl, 'is-pressed');
rmCls(frame, 'snapped');
rmCls(pill, 'is-shown');
setPos(280, 220);
queue(() => { const p = getPos(btnUpload); setPos(p.x, p.y); }, 600);
queue(() => { click(); addCls(btnUpload, 'is-pressed'); }, 1350);
queue(() => {
rmCls(btnUpload, 'is-pressed');
addCls(stUpload, 'is-hidden');
addCls(stCropper, 'is-visible');
}, 1700);
queue(() => { const p = getPos(tabAz); setPos(p.x, p.y); }, 2200);
queue(() => { click(); addCls(frame, 'snapped'); }, 2950);
queue(() => { const p = getPos(btnDl); setPos(p.x, p.y); }, 3600);
queue(() => { click(); addCls(btnDl, 'is-pressed'); }, 4350);
queue(() => { rmCls(btnDl, 'is-pressed'); addCls(pill, 'is-shown'); }, 4700);
queue(() => { setPos(300, 220); }, 5300);
};
cycle();
this._demoTimer = setInterval(cycle, 7200);
},
initBeforeAfterSlider: function() {
const container = $('#baSliderContainer');
const beforeLayer = $('#baBeforeLayer');
const handle = $('#baSliderHandle');
if (!container || !beforeLayer || !handle) return;
let isDragging = false;
const update = (clientX) => {
const rect = container.getBoundingClientRect();
if (rect.width <= 0) return;
const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
handle.style.left = `${pct}%`;
beforeLayer.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
container.setAttribute('aria-valuenow', Math.round(pct));
};
const onMove = (e) => {
if (!isDragging) return;
const x = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
update(x);
};
const onStop = () => {
if (!isDragging) return;
isDragging = false;
window.removeEventListener('pointermove', onMove);
window.removeEventListener('pointerup', onStop);
window.removeEventListener('mousemove', onMove);
window.removeEventListener('mouseup', onStop);
window.removeEventListener('touchmove', onMove);
window.removeEventListener('touchend', onStop);
};
const onStart = (e) => {
isDragging = true;
const x = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
update(x);
window.addEventListener('pointermove', onMove);
window.addEventListener('pointerup', onStop);
window.addEventListener('mousemove', onMove);
window.addEventListener('mouseup', onStop);
window.addEventListener('touchmove', onMove, { passive: true });
window.addEventListener('touchend', onStop);
};
container.addEventListener('pointerdown', onStart);
container.addEventListener('mousedown', onStart);
container.addEventListener('touchstart', onStart, { passive: true });
container.addEventListener('keydown', (e) => {
const cur = parseInt(container.getAttribute('aria-valuenow') || '50', 10);
if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
e.preventDefault();
const next = e.key === 'ArrowLeft' ? Math.max(0, cur - 5) : Math.min(100, cur + 5);
handle.style.left = `${next}%`;
beforeLayer.style.clipPath = `inset(0 ${100 - next}% 0 0)`;
container.setAttribute('aria-valuenow', next);
}
});
},
initHowItWorksAnimation: function() {
const section = $('#howItWorks');
const lineFill = $('#howLineFill');
const vertFill = $('#howLineVerticalFill');
if (!section) return;
const trigger = () => { addCls(lineFill, 'drawn'); addCls(vertFill, 'drawn'); };
if (reducedMotion()) { trigger(); return; }
if ('IntersectionObserver' in window) {
new IntersectionObserver((entries, obs) => {
entries.forEach(e => {
if (e.isIntersecting) { trigger(); obs.unobserve(e.target); }
});
}, { threshold: 0.2 }).observe(section);
} else {
trigger();
}
},
initCardEntrances: function() {
const groups = [$('#platformCardsGroup'), $('#pdfToolsGrid') || $('.pdf-tools-grid')].filter(Boolean);
if (groups.length === 0) return;
if (reducedMotion()) {
groups.forEach(g => $$('.ecommerce-card, .pdf-tool-card', g).forEach(c => addCls(c, 'card-revealed')));
return;
}
if ('IntersectionObserver' in window) {
const obs = new IntersectionObserver((entries) => {
entries.forEach(entry => {
if (entry.isIntersecting) {
entry.target.querySelectorAll('.ecommerce-card, .pdf-tool-card').forEach((card, idx) => {
setTimeout(() => addCls(card, 'card-revealed'), idx * 75);
});
obs.unobserve(entry.target);
}
});
}, { threshold: 0.12 });
groups.forEach(g => obs.observe(g));
} else {
groups.forEach(g => g.querySelectorAll('.ecommerce-card, .pdf-tool-card').forEach(c => addCls(c, 'card-revealed')));
}
},
initStatisticsCounter: function() {
const section = $('#statsSection');
if (!section) return;
const run = () => {
$$('.stat-card', section).forEach((c, i) => setTimeout(() => addCls(c, 'revealed'), i * 80));
$$('.stat-number', section).forEach(el => {
const target = parseInt(el.getAttribute('data-target') || '0', 10);
if (reducedMotion() || target === 0) { el.textContent = target; return; }
const duration = 1200;
const start = performance.now();
const tick = (now) => {
const p = Math.min(1, (now - start) / duration);
el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
if (p < 1) requestAnimationFrame(tick);
else el.textContent = target;
};
requestAnimationFrame(tick);
});
};
if (reducedMotion()) { run(); return; }
if ('IntersectionObserver' in window) {
new IntersectionObserver((entries, obs) => {
entries.forEach(e => {
if (e.isIntersecting) { run(); obs.unobserve(e.target); }
});
}, { threshold: 0.25 }).observe(section);
} else {
run();
}
},
initHeroParallax: function() {
const hero = $('#heroSection');
const win = $('#demoWindowParallax');
if (!hero || !win) return;
let rAF = null;
hero.addEventListener('mousemove', (e) => {
if (window.innerWidth < 1024 || reducedMotion()) return;
if (rAF) cancelAnimationFrame(rAF);
rAF = requestAnimationFrame(() => {
const r = hero.getBoundingClientRect();
const rx = Math.max(-10, Math.min(10, ((e.clientX - r.left) / r.width - 0.5) * 20));
const ry = Math.max(-10, Math.min(10, ((e.clientY - r.top) / r.height - 0.5) * 20));
win.style.transform = `translate3d(${rx.toFixed(1)}px, ${ry.toFixed(1)}px, 0)`;
});
}, { passive: true });
hero.addEventListener('mouseleave', () => {
if (rAF) cancelAnimationFrame(rAF);
win.style.transform = 'translate3d(0, 0, 0)';
});
window.addEventListener('resize', () => {
if (window.innerWidth < 1024) win.style.transform = 'none';
}, { passive: true });
},
showDownloadSuccess: function() {
const pill = $('#downloadSuccessPill');
if (!pill) return;
if (this._downloadTimer) clearTimeout(this._downloadTimer);
addCls(pill, 'is-active');
this._downloadTimer = setTimeout(() => {
rmCls(pill, 'is-active');
this._downloadTimer = null;
}, 1600);
},
init: function() {
if (document.readyState === 'loading') {
document.addEventListener('DOMContentLoaded', () => this.start());
} else {
this.start();
}
},
start: function() {
const hasHero = !!document.querySelector('.hero-section') || !!document.querySelector('#heroDemoContainer');
if (!hasHero) return;
this.initHeroReveal();
this.initMarketplaceRotator();
this.initProductDemo();
this.initBeforeAfterSlider();
this.initHowItWorksAnimation();
this.initCardEntrances();
this.initStatisticsCounter();
this.initHeroParallax();

let resizeDebounce = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeDebounce);
  resizeDebounce = setTimeout(() => {
    ShipCropAnimations.initProductDemo();
  }, 250);
});
}
};
window.ShipCropAnimations = ShipCropAnimations;
ShipCropAnimations.init();
})();