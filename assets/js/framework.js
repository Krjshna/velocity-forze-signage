/* ============================================================
   VELOCITY FORZE — FRAMEWORK INTERACTIONS
   Scroll reveal · rail sync · About layer · team toggle · form UX
   ============================================================ */

(function () {
  "use strict";

  var prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Scroll reveal (staggered, inertia-feel) ---------- */
  var revealEls = document.querySelectorAll("[data-vf-reveal]");
  if (revealEls.length) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            var el = entry.target;
            var delay = parseFloat(el.style.getPropertyValue("--d")) || 0;
            setTimeout(function () {
              el.classList.add("in");
            }, delay * 1000);
            io.unobserve(el);
          }
        });
      },
      { threshold: 0.18, rootMargin: "0px 0px -6% 0px" }
    );
    revealEls.forEach(function (el) { io.observe(el); });
  }

  /* Initial reveal for hero elements that are already in view */
  function tryRevealNow() {
    var heroEls = document.querySelectorAll(".vf-hero [data-vf-reveal]");
    heroEls.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var vh = window.innerHeight || document.documentElement.clientHeight;
      if (r.top < vh * 0.85 && r.bottom > 0) {
        el.classList.add("in");
      }
    });
  }
  if (document.readyState === "complete" || document.readyState === "interactive") {
    setTimeout(tryRevealNow, 60);
  } else {
    document.addEventListener("readystatechange", function () {
      if (document.readyState === "complete" || document.readyState === "interactive") {
        setTimeout(tryRevealNow, 60);
      }
    });
  }
  window.addEventListener("load", tryRevealNow);

  /* ---------- Vertical scroll rail: highlight current section ---------- */
  var railItems = Array.prototype.map.call(
    document.querySelectorAll(".vf-rail li"),
    function (el) { return el; }
  );
  var sections = Array.prototype.map.call(
    document.querySelectorAll("[data-vf-section]"),
    function (el) { return el; }
  );
  if (railItems.length && sections.length) {
    function sectionIndexFromPoint(y) {
      var best = 0;
      var bestBottom = sections[0].getBoundingClientRect().bottom;
      for (var i = 1; i < sections.length; i++) {
        var rect = sections[i].getBoundingClientRect();
        if (rect.bottom < bestBottom) {
          best = i;
          bestBottom = rect.bottom;
        }
      }
      // also weight by distance to top of each section
      var minDist = Math.abs(sections[0].getBoundingClientRect().top - 200);
      var bestIdx = 0;
      for (var j = 1; j < sections.length; j++) {
        var d = Math.abs(sections[j].getBoundingClientRect().top - 200);
        if (d < minDist) { minDist = d; bestIdx = j; }
      }
      return bestIdx;
    }
    function updateRail() {
      var idx = sectionIndexFromPoint(0);
      railItems.forEach(function (li, i) {
        li.classList.toggle("active", i === idx);
      });
    }
    updateRail();
    var ticking = false;
    window.addEventListener("scroll", function () {
      if (!ticking) {
        requestAnimationFrame(function () {
          updateRail();
          ticking = false;
        });
        ticking = true;
      }
    }, { passive: true });
    window.addEventListener("resize", updateRail, { passive: true });
  }

  /* ---------- Smooth scroll for persistent anchor links ---------- */
  var scrollLinks = document.querySelectorAll("[data-vf-scroll]");
  if (scrollLinks.length) {
    var headerOffset = 70;
    scrollLinks.forEach(function (a) {
      a.addEventListener("click", function (e) {
        var targetId = a.getAttribute("href");
        if (!targetId || targetId.charAt(0) !== "#") return;
        var target = document.querySelector(targetId);
        if (!target) return;
        e.preventDefault();
        var top = target.getBoundingClientRect().top + window.pageYOffset - headerOffset;
        window.scrollTo({ top: top, behavior: prefersReduced ? "auto" : "smooth" });
      });
    });
  }

  /* ---------- Full-screen About layer ---------- */
  var aboutLayer = document.getElementById("vf-about-layer");
  var openBtn = document.querySelector("[data-vf-open-about]");
  var closeEls = document.querySelectorAll("[data-vf-close-about]");
  var lastFocused = null;

  function layerOpen() {
    if (!aboutLayer) return;
    lastFocused = document.activeElement;
    aboutLayer.hidden = false;
    // force reflow so transition runs
    void aboutLayer.offsetWidth;
    aboutLayer.classList.add("vf-layer-open");
    document.body.style.overflow = "hidden";
    // focus the close control after transition begins
    setTimeout(function () {
      var closePrimary = document.querySelector('[data-vf-close-about][aria-label="Close About"]');
      if (closePrimary) closePrimary.focus();
    }, 320);
  }
  function layerClose(returnScroll) {
    if (!aboutLayer || aboutLayer.hidden) return;
    aboutLayer.classList.remove("vf-layer-open");
    document.body.style.overflow = "";
    setTimeout(function () {
      if (aboutLayer) {
        aboutLayer.hidden = true;
        // force reflow so the hidden state applies cleanly
        void aboutLayer.offsetWidth;
      }
      // restore the scroll position the page was at before opening the layer
      if (returnScroll) {
        var prev = window.__vf_about_prevScroll;
        if (typeof prev === "number" && prev >= 0) {
          window.scrollTo({ top: prev, behavior: prefersReduced ? "auto" : "smooth" });
        }
      }
      // restore focus, but not back to the close control itself (avoids focus repaint loops)
      var focusTarget = lastFocused && lastFocused !== document.querySelector("[data-vf-close-about][aria-label='Close About']");
      if (focusTarget && typeof focusTarget.focus === "function") {
        try { focusTarget.focus({ preventScroll: true }); } catch (e) {}
      } else if (returnScroll) {
        // if we restored scroll, focus the section heading for the area we returned to
        var returnedSection = document.querySelector("[data-vf-section]");
        if (returnedSection) {
          try { returnedSection.focus({ preventScroll: true }); } catch (e) {}
        }
      }
    }, 380);
  }

  if (openBtn) {
    openBtn.addEventListener("click", function () {
      // remember scroll position before opening
      window.__vf_about_prevScroll = window.pageYOffset || document.documentElement.scrollTop || 0;
      layerOpen();
    });
  }
  closeEls.forEach(function (el) {
    el.addEventListener("click", function (e) {
      // stop propagation so clicks on the close button are not eaten by the backdrop handler
      if (e && typeof e.stopPropagation === "function") e.stopPropagation();
      layerClose(true);
    });
  });
  if (aboutLayer) {
    // clicking the backdrop closes; clicks inside panel do not
    var backdrop = aboutLayer.querySelector(".vf-layer-backdrop");
    if (backdrop) {
      backdrop.addEventListener("click", function (e) {
        // only close if the click did not start inside the panel itself
        var panel = aboutLayer.querySelector(".vf-layer-panel");
        var insidePanel = panel && panel.contains(e.target);
        if (!insidePanel) {
          layerClose(true);
        }
      });
    }
    // Esc closes
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !aboutLayer.hidden) {
        layerClose(true);
        e.stopPropagation();
      }
    });
  }

  /* ---------- Team profile toggle ---------- */
  var personCards = document.querySelectorAll("[data-vf-toggle]");
  personCards.forEach(function (card) {
    card.addEventListener("click", function () {
      var profileId = card.getAttribute("aria-controls");
      var profile = document.getElementById(profileId);
      if (!profile) return;
      var expanded = card.getAttribute("aria-expanded") === "true";
      // close any other open profile first
      document.querySelectorAll(".vf-person-profile.open").forEach(function (p) {
        if (p.id !== profileId) {
          p.classList.remove("open");
          var otherCard = p.closest("[data-vf-person]") &&
            p.closest("[data-vf-person]").querySelector("[data-vf-toggle]");
          if (otherCard) otherCard.setAttribute("aria-expanded", "false");
        }
      });
      card.setAttribute("aria-expanded", String(!expanded));
      profile.classList.toggle("open", !expanded);
      profile.setAttribute("aria-hidden", String(expanded));
    });
  });

  /* ---------- Contact form UI only (no backend) ---------- */
  var form = document.getElementById("vf-contact-form");
  var success = document.getElementById("vf-form-success");
  if (form && success) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = form.querySelector("#vf-name");
      var email = form.querySelector("#vf-email");
      var message = form.querySelector("#vf-message");
      if (!name || !email || !message) return;
      if (!name.value.trim() || !email.value.trim() || !message.value.trim()) {
        // gentle focus hint
        if (!name.value.trim()) name.focus();
        else if (!email.value.trim()) email.focus();
        else message.focus();
        return;
      }
      // simulate send UX
      var submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) {
        var original = submitBtn.innerHTML;
        submitBtn.innerHTML = "Sending…";
        submitBtn.disabled = true;
      }
      setTimeout(function () {
        form.style.display = "none";
        success.hidden = false;
        success.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "center" });
        if (submitBtn) {
          submitBtn.innerHTML = original;
          submitBtn.disabled = false;
        }
      }, 700);
    });
  }

})();
