/**
 * ContextBridge AI - Website interactions
 * Handles: mobile nav, FAQ accordion, footer year.
 * No dependencies.
 */
(() => {
  "use strict";

  // ---------- Mobile nav ----------
  const navToggle = document.getElementById("nav-toggle");
  const nav = document.getElementById("site-nav");

  function closeNav() {
    if (!navToggle || !nav) return;
    navToggle.setAttribute("aria-expanded", "false");
    navToggle.setAttribute("aria-label", "Open menu");
    nav.classList.remove("is-open");
    document.body.classList.remove("nav-open");
  }

  function openNav() {
    if (!navToggle || !nav) return;
    navToggle.setAttribute("aria-expanded", "true");
    navToggle.setAttribute("aria-label", "Close menu");
    nav.classList.add("is-open");
    document.body.classList.add("nav-open");
  }

  if (navToggle && nav) {
    navToggle.addEventListener("click", () => {
      const isOpen = navToggle.getAttribute("aria-expanded") === "true";
      if (isOpen) {
        closeNav();
      } else {
        openNav();
      }
    });

    // Close menu when a nav link is clicked
    nav.addEventListener("click", (event) => {
      const link = event.target.closest("a");
      if (link) closeNav();
    });

    // Close on Escape
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && navToggle.getAttribute("aria-expanded") === "true") {
        closeNav();
        navToggle.focus();
      }
    });

    // Reset nav state when resizing to desktop
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (window.innerWidth > 760) {
          closeNav();
        }
      }, 100);
    });
  }

  // ---------- FAQ accordion ----------
  const faqButtons = Array.from(document.querySelectorAll(".faq-question"));

  function setFaqState(button, expanded) {
    const answerId = button.getAttribute("aria-controls");
    const answer = answerId ? document.getElementById(answerId) : null;
    const item = button.closest(".faq-item");

    button.setAttribute("aria-expanded", String(expanded));
    if (item) item.classList.toggle("is-open", expanded);

    if (answer) {
      if (expanded) {
        answer.style.maxHeight = answer.scrollHeight + "px";
      } else {
        answer.style.maxHeight = "0px";
      }
    }
  }

  faqButtons.forEach((button) => {
    const answerId = button.getAttribute("aria-controls");
    const answer = answerId ? document.getElementById(answerId) : null;
    if (answer) {
      answer.style.maxHeight = "0px";
    }

    button.addEventListener("click", () => {
      const isExpanded = button.getAttribute("aria-expanded") === "true";

      // Close other items (single-open accordion)
      faqButtons.forEach((other) => {
        if (other !== button) setFaqState(other, false);
      });

      setFaqState(button, !isExpanded);
    });
  });

  // Recalculate open FAQ height on resize (for text wrapping changes)
  window.addEventListener("resize", () => {
    faqButtons.forEach((button) => {
      if (button.getAttribute("aria-expanded") === "true") {
        const answerId = button.getAttribute("aria-controls");
        const answer = answerId ? document.getElementById(answerId) : null;
        if (answer) answer.style.maxHeight = answer.scrollHeight + "px";
      }
    });
  });

  // ---------- Footer year ----------
  const yearEl = document.getElementById("footer-year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }
})();
