// DynamixAI site behaviour: header, full-screen menu, scroll reveal, sliders, light switch

{
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- header: always floating; tucks away while scrolling down,
  // comes back on scroll up, when the mouse moves, or when a finger touches the screen ----------
  const nav = document.querySelector(".nav");
  let lastY = scrollY;
  let shownAt = scrollY;   // where the page was when the header last came back
  const showNav = () => { nav.classList.remove("hide"); shownAt = scrollY; };
  addEventListener("scroll", () => {
    const y = scrollY;
    nav.classList.toggle("scrolled", y > 20);
    const menuOpen = document.body.classList.contains("menu-open");
    if (menuOpen || y < 200 || y < lastY) showNav();
    // only hide after a real scroll down, so a tap or small nudge doesn't make it flicker
    else if (y - shownAt > 80) nav.classList.add("hide");
    lastY = y;
  }, { passive: true });
  addEventListener("mousemove", showNav, { passive: true });
  addEventListener("touchstart", showNav, { passive: true });
  nav.addEventListener("focusin", showNav);

  // ---------- full-screen menu ----------
  const menuBtn = document.querySelector(".menu-btn");
  const panel = document.querySelector(".menu-panel");
  const label = menuBtn.querySelector(".txt");
  const setMenu = (open) => {
    menuBtn.setAttribute("aria-expanded", String(open));
    label.textContent = open ? "Close" : "Menu";
    panel.classList.toggle("open", open);
    document.body.classList.toggle("menu-open", open);
    panel.inert = !open;   // links can't be tabbed to while it's closed
    if (open) panel.querySelector("a").focus();
  };
  panel.inert = true;
  panel.querySelectorAll("li a").forEach((a, i) => a.style.setProperty("--i", i));
  menuBtn.addEventListener("click", () => setMenu(!panel.classList.contains("open")));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel.classList.contains("open")) { setMenu(false); menuBtn.focus(); }
  });

  // ---------- text floats in as it scrolls into view ----------
  // headings marked .split are broken into words so each word drifts in after the last
  for (const el of document.querySelectorAll(".split")) {
    const words = el.textContent.trim().split(/\s+/);
    const em = el.querySelector("em")?.textContent.trim().split(/\s+/) || [];
    const firstEm = words.length - em.length;
    el.textContent = "";
    words.forEach((word, i) => {
      const span = document.createElement(i >= firstEm && em.length ? "em" : "span");
      span.className = "w";
      span.textContent = word;
      span.style.setProperty("--i", i);
      el.append(span, " ");
    });
    el.setAttribute("data-reveal", "");
  }
  const seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) { entry.target.classList.add("in"); seen.unobserve(entry.target); }
    }
  }, { rootMargin: "0px 0px -8% 0px" });
  document.querySelectorAll("[data-reveal]").forEach((el) => seen.observe(el));

  // ---------- services slider: the card on the left is active, and the big words behind follow it ----------
  for (const slider of document.querySelectorAll(".slider")) {
    const rail = slider.querySelector(".rail");
    const slides = [...rail.querySelectorAll(".slide")];
    const words = slider.querySelectorAll(".marquee .track span");
    let active = -1;
    const setActive = (i) => {
      if (i === active) return;
      active = i;
      slides.forEach((s, j) => s.classList.toggle("active", j === i));
      words.forEach((w) => { w.textContent = `${slides[i].dataset.word} ·`; });
    };
    const nearest = () => {
      const left = rail.getBoundingClientRect().left + parseFloat(getComputedStyle(rail).paddingLeft);
      let best = 0, dist = Infinity;
      slides.forEach((s, i) => {
        const d = Math.abs(s.getBoundingClientRect().left - left);
        if (d < dist) { dist = d; best = i; }
      });
      // at the far end the last card can't reach the left, so pick it once scrolled fully
      if (rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4) best = slides.length - 1;
      return best;
    };
    rail.addEventListener("scroll", () => setActive(nearest()), { passive: true });
    const step = (dir) => {
      const i = Math.max(0, Math.min(slides.length - 1, nearest() + dir));
      rail.scrollTo({ left: slides[i].offsetLeft - slides[0].offsetLeft, behavior: reduce ? "auto" : "smooth" });
    };
    slider.querySelector(".prev")?.addEventListener("click", () => step(-1));
    slider.querySelector(".next")?.addEventListener("click", () => step(1));
    setActive(0);
  }

  // ---------- stacking step cards: see-through while sliding in, solid once landed ----------
  const stackCards = [...document.querySelectorAll(".cards-stack li")];
  if (stackCards.length) {
    const check = () => {
      for (const li of stackCards) {
        const top = parseFloat(getComputedStyle(li).top);
        li.classList.toggle("stuck", li.getBoundingClientRect().top <= top + 2);
      }
    };
    addEventListener("scroll", check, { passive: true });
    addEventListener("resize", check);
    check();
  }

  // ---------- spotlight switch, for tool pages that need sign-in ----------
  // on = signed in, light brightens; off = signed out, light dims but the page stays readable
  for (const sw of document.querySelectorAll(".switch")) {
    const apply = (on) => {
      sw.setAttribute("aria-checked", String(on));
      document.body.classList.toggle("lights-dim", !on);
    };
    apply(sw.getAttribute("aria-checked") === "true");
    sw.addEventListener("click", () => {
      const on = sw.getAttribute("aria-checked") !== "true";
      apply(on);
      sw.dispatchEvent(new CustomEvent("lightswitch", { bubbles: true, detail: { on } }));
    });
  }

  // ---------- tools carousel: front card in colour, the rest fanned out behind ----------
  const fan = document.querySelector(".fan");
  if (fan) {
    const cards = [...fan.querySelectorAll(".tool")];
    const nameEl = document.querySelector(".fan-name b");
    const statusEl = document.querySelector(".fan-name span");
    let current = 0;
    const render = () => {
      cards.forEach((card, i) => {
        let pos = i - current;
        if (pos > cards.length / 2) pos -= cards.length;
        if (pos < -cards.length / 2) pos += cards.length;
        card.dataset.pos = Math.abs(pos) > 2 ? "far" : String(pos);
        card.setAttribute("aria-hidden", String(pos !== 0));
        for (const link of card.querySelectorAll("a")) link.tabIndex = pos === 0 ? 0 : -1;
      });
      nameEl.textContent = cards[current].dataset.name;
      statusEl.textContent = `${current + 1} of ${cards.length}`;
    };
    const go = (step) => { current = (current + step + cards.length) % cards.length; render(); };
    document.querySelector(".fan-prev").addEventListener("click", () => go(-1));
    document.querySelector(".fan-next").addEventListener("click", () => go(1));
    cards.forEach((card, i) => card.addEventListener("click", (e) => {
      if (i !== current) { e.preventDefault(); current = i; render(); }
    }));
    fan.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
    });
    let startX = null;
    fan.addEventListener("touchstart", (e) => { startX = e.touches[0].clientX; }, { passive: true });
    fan.addEventListener("touchend", (e) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
      startX = null;
    });
    render();
  }

  // current year in the footer
  for (const y of document.querySelectorAll("[data-year]")) y.textContent = new Date().getFullYear();
}
