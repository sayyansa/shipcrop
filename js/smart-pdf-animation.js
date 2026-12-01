/**
 * ShipCrop — Smart PDF Processing Animation Controller
 * Smoothly runs the 6-step visual sequence:
 * Step 1: PDF document smoothly appears (0 - 1.2s)
 * Step 2: Blue scanning line sweeps across document (1.2s - 2.8s)
 * Step 3: Shipping label automatically detected & highlighted (2.8s - 4.2s)
 * Step 4: Unwanted areas visually cropped (4.2s - 5.4s)
 * Step 5: Clean 4x6 shipping label appears (5.4s - 6.8s)
 * Step 6: Subtle success animation (6.8s - 8.2s)
 * Loops smoothly and infinitely with zero video overhead.
 */
(function() {
  'use strict';

  const SmartPdfAnimation = {
    timer: null,
    stepTimeouts: [],
    stageEl: null,
    isHovered: false,
    isPaused: false,
    currentStep: 1,

    init: function() {
      this.stageEl = document.getElementById('smartStage');
      if (!this.stageEl) return;

      // Accessibility check
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this.setStaticCompleted();
        return;
      }

      this.bindEvents();

      // Debug / Testing hook: allow ?demoStep=1..6 to inspect individual states statically
      try {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('demoStep')) {
          const step = parseInt(urlParams.get('demoStep'), 10);
          if (step >= 1 && step <= 6) {
            this.setStep(step);
            return;
          }
        }
      } catch (e) {}

      this.startLoop();
    },

    bindEvents: function() {
      const self = this;
      const windowEl = document.getElementById('smartPdfWindow');

      if (windowEl) {
        // Subtle pause on hover so user can inspect details if they wish
        windowEl.addEventListener('mouseenter', function() {
          self.isHovered = true;
        });

        windowEl.addEventListener('mouseleave', function() {
          self.isHovered = false;
        });

        // Click on the showcase smoothly scrolls to cropper workspace
        windowEl.addEventListener('click', function(e) {
          // If click is not on a specific link/button, scroll down to the actual cropping tool
          const target = e.target;
          if (target.tagName !== 'A' && target.tagName !== 'BUTTON') {
            const workspace = document.getElementById('cropperWorkspace') || document.getElementById('uploadSection');
            if (workspace) {
              workspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }
        });
      }

      // Pause when tab is not visible to conserve battery/CPU
      document.addEventListener('visibilitychange', function() {
        if (document.hidden) {
          self.isPaused = true;
          self.clearAllTimeouts();
        } else {
          self.isPaused = false;
          self.startLoop();
        }
      });
    },

    clearAllTimeouts: function() {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.stepTimeouts.forEach(function(t) {
        clearTimeout(t);
      });
      this.stepTimeouts = [];
    },

    setStep: function(stepNum) {
      if (!this.stageEl) return;
      this.currentStep = stepNum;

      // Update state classes on stage container
      this.stageEl.classList.remove(
        'smart-stage-state-1',
        'smart-stage-state-2',
        'smart-stage-state-3',
        'smart-stage-state-4',
        'smart-stage-state-5',
        'smart-stage-state-6'
      );
      this.stageEl.classList.add('smart-stage-state-' + stepNum);

      // Update timeline step pills
      const s1 = document.getElementById('step1Pill');
      const s2 = document.getElementById('step2Pill');
      const s3 = document.getElementById('step3Pill');
      const s4 = document.getElementById('step4Pill');
      const f1 = this.stageEl.querySelector('.fill-1');
      const f2 = this.stageEl.querySelector('.fill-2');
      const f3 = this.stageEl.querySelector('.fill-3');

      // Reset
      [s1, s2, s3, s4].forEach(function(el) {
        if (el) el.classList.remove('active', 'completed');
      });
      [f1, f2, f3].forEach(function(el) {
        if (el) el.classList.remove('filled');
      });

      if (stepNum === 1) {
        if (s1) s1.classList.add('active');
      } else if (stepNum === 2) {
        if (s1) s1.classList.add('completed');
        if (f1) f1.classList.add('filled');
        if (s2) s2.classList.add('active');
      } else if (stepNum === 3 || stepNum === 4) {
        if (s1) s1.classList.add('completed');
        if (s2) s2.classList.add('completed');
        if (f1) f1.classList.add('filled');
        if (f2) f2.classList.add('filled');
        if (s3) s3.classList.add('active');
      } else if (stepNum === 5 || stepNum === 6) {
        [s1, s2, s3].forEach(function(el) { if (el) el.classList.add('completed'); });
        [f1, f2, f3].forEach(function(el) { if (el) el.classList.add('filled'); });
        if (s4) s4.classList.add('active');
      }
    },

    runCycle: function() {
      const self = this;
      if (self.isPaused) return;

      self.clearAllTimeouts();

      // Step 1 (0.0s): Multiple shipping labels appear inside uploaded PDF
      self.setStep(1);

      // Step 2 (1.4s): Glowing blue 3D scanning beam sweeps & detects labels
      self.stepTimeouts.push(setTimeout(function() {
        self.setStep(2);
      }, 1400));

      // Step 3 (2.8s): Labels smoothly separate from PDF sheet along 3D Z-axis
      self.stepTimeouts.push(setTimeout(function() {
        self.setStep(3);
      }, 2800));

      // Step 4 (4.2s): Transform into clean 4×6 labels with SKU & Qty displayed
      self.stepTimeouts.push(setTimeout(function() {
        self.setStep(4);
      }, 4200));

      // Step 5 (5.6s): 3D fanned marketplace showcase (Amazon, Flipkart, Meesho, Healthmug)
      self.stepTimeouts.push(setTimeout(function() {
        self.setStep(5);
      }, 5600));

      // Step 6 (7.0s): Finished labels stack neatly with Download Ready indicator
      self.stepTimeouts.push(setTimeout(function() {
        self.setStep(6);
      }, 7000));

      // Next Loop Cycle (9.4s) - continuous smooth loop
      self.timer = setTimeout(function() {
        self.runCycle();
      }, 9400);
    },

    startLoop: function() {
      this.runCycle();
    },

    restart: function() {
      this.clearAllTimeouts();
      this.runCycle();
    },

    setStaticCompleted: function() {
      this.setStep(5);
    }
  };

  // Export for external triggers
  window.SmartPdfAnimation = SmartPdfAnimation;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      SmartPdfAnimation.init();
    });
  } else {
    SmartPdfAnimation.init();
  }
})();
