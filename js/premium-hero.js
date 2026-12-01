/**
 * ShipCrop — Premium Hero Section Controller
 * Connects the new Hero upload dropzone, CTA buttons, and Watch Demo modal
 * seamlessly with the existing ShipCrop PDF cropping engine.
 */
(function() {
  'use strict';

  function initPremiumHero() {
    // 1. Primary CTA: "Explore Marketplaces"
    const btnHeroEcommerce = document.getElementById('btnHeroEcommerceAction');
    const fileInput = document.getElementById('fileInput');

    if (btnHeroEcommerce) {
      btnHeroEcommerce.addEventListener('click', function(e) {
        e.preventDefault();
        const ecomSection = document.getElementById('ecommerceSection');
        if (ecomSection) {
          ecomSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          window.location.hash = 'ecommerceSection';
        }
      });
    }

    // Also support any legacy trigger for upload action
    const btnHeroPrimary = document.getElementById('btnHeroUploadAction');
    if (btnHeroPrimary) {
      btnHeroPrimary.addEventListener('click', function(e) {
        e.preventDefault();
        if (fileInput) {
          fileInput.value = '';
          fileInput.click();
        } else {
          const workspace = document.getElementById('uploadSection') || document.getElementById('cropperWorkspace');
          if (workspace) workspace.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }

    // 2. Hero Upload Box Dropzone & Button
    const heroDropzone = document.getElementById('heroDashedDropzone');
    const heroBtnUpload = document.getElementById('demoBtnUploadFake') || document.getElementById('btnHeroCardUpload');
    const demoBody = document.getElementById('demoBody');

    function triggerFileUpload() {
      if (fileInput) {
        fileInput.value = '';
        fileInput.click();
      }
    }

    if (heroBtnUpload) {
      heroBtnUpload.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        triggerFileUpload();
      });
    }

    if (heroDropzone) {
      // Click anywhere inside dropzone (except child button which handles itself)
      heroDropzone.addEventListener('click', function(e) {
        if (e.target !== heroBtnUpload && !heroBtnUpload?.contains(e.target)) {
          triggerFileUpload();
        }
      });

      // Drag and drop events
      ['dragenter', 'dragover'].forEach(function(evtName) {
        heroDropzone.addEventListener(evtName, function(e) {
          e.preventDefault();
          e.stopPropagation();
          heroDropzone.classList.add('drag-over');
        }, false);
        if (demoBody) {
          demoBody.addEventListener(evtName, function(e) {
            e.preventDefault();
            e.stopPropagation();
          }, false);
        }
      });

      ['dragleave', 'drop'].forEach(function(evtName) {
        heroDropzone.addEventListener(evtName, function(e) {
          e.preventDefault();
          e.stopPropagation();
          heroDropzone.classList.remove('drag-over');
        }, false);
      });

      function handleFilesDrop(dtFiles) {
        if (dtFiles && dtFiles.length > 0) {
          const app = window.shipCropApp || window.appInstance;
          if (app && typeof app.handleMultipleFileUpload === 'function') {
            app.handleMultipleFileUpload(Array.from(dtFiles));
            const progress = document.getElementById('progressSection') || document.getElementById('cropperWorkspace');
            if (progress) {
              progress.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          } else if (fileInput) {
            fileInput.files = dtFiles;
            const changeEvt = new Event('change', { bubbles: true });
            fileInput.dispatchEvent(changeEvt);
          }
        }
      }

      heroDropzone.addEventListener('drop', function(e) {
        const dt = e.dataTransfer;
        handleFilesDrop(dt ? dt.files : null);
      });

      if (demoBody) {
        demoBody.addEventListener('drop', function(e) {
          e.preventDefault();
          e.stopPropagation();
          const dt = e.dataTransfer;
          handleFilesDrop(dt ? dt.files : null);
        });
      }
    }

    // 3. Small, Clean Video-Style Demo Animation Modal Controller
    const btnWatchDemo = document.getElementById('btnHeroWatchDemo');
    const demoModal = document.getElementById('shipcropDemoModal');
    const btnDemoClose = document.getElementById('btnDemoModalClose');
    const btnDemoTryNow = document.getElementById('btnDemoTryNow');
    const btnVideoPlayPause = document.getElementById('btnVideoPlayPause');
    const videoProgressFill = document.getElementById('videoProgressFill');
    const videoProgressTrack = document.getElementById('videoProgressTrack');
    const videoTimeDisplay = document.getElementById('videoTimeDisplay');
    const iconPause = btnVideoPlayPause ? btnVideoPlayPause.querySelector('.v-icon-pause') : null;
    const iconPlay = btnVideoPlayPause ? btnVideoPlayPause.querySelector('.v-icon-play') : null;
    const scene1 = document.getElementById('videoScene1');
    const scene2 = document.getElementById('videoScene2');
    const scene3 = document.getElementById('videoScene3');

    let videoTimer = null;
    let videoElapsed = 0; // ms
    const videoDuration = 8000; // 8 seconds cycle
    let isPlaying = false;

    function setScene(activeScene) {
      [scene1, scene2, scene3].forEach(function(s) {
        if (!s) return;
        if (s === activeScene) {
          s.classList.add('active');
        } else {
          s.classList.remove('active');
        }
      });
    }

    function renderVideoFrame() {
      const pct = Math.min(100, (videoElapsed / videoDuration) * 100);
      if (videoProgressFill) videoProgressFill.style.width = pct.toFixed(1) + '%';

      const sec = Math.min(8, Math.floor(videoElapsed / 1000) + 1);
      if (videoTimeDisplay) videoTimeDisplay.textContent = '0:0' + sec + ' / 0:08';

      // Switch scenes based on time
      if (videoElapsed < 2500) {
        setScene(scene1);
      } else if (videoElapsed < 5500) {
        setScene(scene2);
      } else {
        setScene(scene3);
      }
    }

    function tickVideo() {
      videoElapsed += 100;
      if (videoElapsed >= videoDuration) {
        videoElapsed = 0;
      }
      renderVideoFrame();
    }

    function startVideo() {
      if (isPlaying) return;
      isPlaying = true;
      if (iconPause) iconPause.classList.remove('hidden');
      if (iconPlay) iconPlay.classList.add('hidden');
      if (videoTimer) clearInterval(videoTimer);
      videoTimer = setInterval(tickVideo, 100);
    }

    function pauseVideo() {
      isPlaying = false;
      if (videoTimer) clearInterval(videoTimer);
      videoTimer = null;
      if (iconPause) iconPause.classList.add('hidden');
      if (iconPlay) iconPlay.classList.remove('hidden');
    }

    function togglePlayPause() {
      if (isPlaying) {
        pauseVideo();
      } else {
        startVideo();
      }
    }

    function openDemoModal() {
      if (demoModal) {
        demoModal.classList.remove('hidden');
        document.body.classList.add('demo-modal-open');
        videoElapsed = 0;
        renderVideoFrame();
        startVideo();
      }
    }

    function closeDemoModal() {
      if (demoModal) {
        demoModal.classList.add('hidden');
        document.body.classList.remove('demo-modal-open');
        pauseVideo();
      }
    }

    if (btnWatchDemo) {
      btnWatchDemo.addEventListener('click', function(e) {
        e.preventDefault();
        openDemoModal();
      });
    }

    if (btnDemoClose) {
      btnDemoClose.addEventListener('click', function(e) {
        e.preventDefault();
        closeDemoModal();
      });
    }

    if (btnVideoPlayPause) {
      btnVideoPlayPause.addEventListener('click', function(e) {
        e.preventDefault();
        togglePlayPause();
      });
    }

    if (videoProgressTrack) {
      videoProgressTrack.addEventListener('click', function(e) {
        const rect = videoProgressTrack.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const pct = Math.max(0, Math.min(1, clickX / rect.width));
        videoElapsed = Math.round(pct * videoDuration);
        renderVideoFrame();
      });
    }

    if (demoModal) {
      demoModal.addEventListener('click', function(e) {
        if (e.target === demoModal) {
          closeDemoModal();
        }
      });
    }

    if (btnDemoTryNow) {
      btnDemoTryNow.addEventListener('click', function(e) {
        e.preventDefault();
        closeDemoModal();
        const ecomSection = document.getElementById('ecommerceSection');
        if (ecomSection) {
          ecomSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          window.location.hash = 'ecommerceSection';
        }
      });
    }

    // Escape key closes demo modal
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && demoModal && !demoModal.classList.contains('hidden')) {
        closeDemoModal();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPremiumHero);
  } else {
    initPremiumHero();
  }
})();
