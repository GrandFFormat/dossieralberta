(function () {
  if (typeof DOSSIER === "undefined") return;

  const $ = (sel, root = document) => root.querySelector(sel);
  const placeName = (id) => (DOSSIER.places.find((p) => p.id === id) || {}).name || id;

  const state = {
    place: localStorage.getItem("da-place") || "all",
    query: "",
    seeAll: false,
    moreActivity: false,
    challenges: new Set(JSON.parse(localStorage.getItem("da-challenges") || "[]")),
  };

  const els = {
    tickerText: $("#ticker-text"),
    tickerTrack: $("#ticker-track"),
    placesBtn: $("#places-btn"),
    placesMenu: $("#places-menu"),
    menuBtn: $("#menu-btn"),
    nav: $("#site-nav"),
    search: $("#q"),
    contrast: $("#contrast-btn"),
    count: $("#stat-count"),
    unit: $("#stat-unit"),
    bills: $("#stat-bills"),
    votes: $("#stat-votes"),
    session: $("#session-text"),
    notice: $("#notice"),
    filterLine: $("#filter-line"),
    flaggedCount: $("#flagged-count"),
    flaggedGrid: $("#flagged-grid"),
    flaggedEmpty: $("#flagged-empty"),
    activeList: $("#active-list"),
    activeEmpty: $("#active-empty"),
    seeAll: $("#see-all"),
    timeline: $("#timeline"),
    moreActivity: $("#more-activity"),
    mlas: $("#mla-list"),
    ministries: $("#ministry-list"),
    lexicon: $("#lexicon-list"),
    infoBtn: $("#info-btn"),
    infoPop: $("#info-pop"),
    sheet: $("#sheet"),
    sheetBody: $("#sheet-body"),
    toast: $("#toast"),
    follow: $("#follow-form"),
    sponsor: $("#sponsor-form"),
  };

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => els.toast.classList.remove("show"), 2400);
  }

  function billByNumber(num) {
    return DOSSIER.bills.find((bill) => String(bill.number) === String(num));
  }

  function matches(bill) {
    const query = state.query.trim().toLowerCase();
    const placeOk = state.place === "all" || bill.places.includes(state.place);
    const haystack = [bill.number, bill.title, bill.summary, bill.stage, bill.sponsor]
      .join(" ")
      .toLowerCase();
    return placeOk && (!query || haystack.includes(query));
  }

  function shareIcon() {
    return '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M8 12h8M14 8l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><rect x="4" y="5" width="10" height="14" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
  }

  function card(bill) {
    const pressed = state.challenges.has(bill.number);
    return `
      <article class="bill-card">
        <div class="bill-card-top">
          <span class="bill-no">Bill ${bill.number}</span>
          <span class="flag-count" title="Readers who flagged this">${bill.readers}</span>
        </div>
        <h3><button type="button" data-open="${bill.number}">${escapeHtml(bill.title)}</button></h3>
        <p class="blurb">${escapeHtml(bill.summary)}</p>
        <div class="card-foot">
          <span class="status"><i class="dot ${bill.tone}"></i> ${escapeHtml(bill.stage)}</span>
          <button type="button" class="challenge" data-challenge="${bill.number}" aria-pressed="${pressed}">
            ${pressed ? "Challenge noted" : "Sign in to challenge"}
          </button>
          <button type="button" class="icon-btn" data-share="${bill.number}" aria-label="Copy a link to Bill ${bill.number}">
            ${shareIcon()}
          </button>
        </div>
      </article>`;
  }

  function activeRow(bill, lead) {
    return `
      <article class="active-bill${lead ? " featured" : ""}">
        <div>
          ${bill.clear ? '<div class="clear-label">In the clear</div>' : ""}
          <span class="bill-no">Bill ${bill.number}</span>
          <h3><button type="button" data-open="${bill.number}">${escapeHtml(bill.title)}</button></h3>
          ${lead ? `<p>${escapeHtml(bill.summary)}</p>` : ""}
          <p class="sponsor-line">Brought by ${escapeHtml(bill.sponsor)} · Updated ${escapeHtml(bill.updated)}</p>
        </div>
        <div class="active-side">
          <span class="pill">${escapeHtml(bill.status)}</span>
          <button type="button" class="text-link" data-open="${bill.number}">Open the sheet</button>
        </div>
      </article>`;
  }

  function renderTicker() {
    const line = DOSSIER.ticker.join("  ·  ");
    els.tickerText.textContent = line;
    const item = (text) => `<span>${escapeHtml(text)}</span>`;
    const once = DOSSIER.ticker.map(item).join("");
    els.tickerTrack.innerHTML = once + once;
  }

  function renderPlaces() {
    els.placesMenu.innerHTML = DOSSIER.places.map((place) => `
      <button type="button" data-place="${place.id}" ${place.id === state.place ? 'aria-current="true"' : ""}>
        ${escapeHtml(place.name)}
      </button>`).join("");
    els.placesBtn.textContent = state.place === "all" ? "Places" : placeName(state.place);
  }

  function renderFilterLine() {
    const bits = [];
    if (state.place !== "all") bits.push(placeName(state.place));
    if (state.query.trim()) bits.push(`“${state.query.trim()}”`);
    if (!bits.length) {
      els.filterLine.hidden = true;
      els.filterLine.innerHTML = "";
      return;
    }
    els.filterLine.hidden = false;
    els.filterLine.innerHTML = `Showing ${escapeHtml(bits.join(" · "))} <button type="button" class="chip" id="clear-filter">Clear</button>`;
  }

  function renderBills() {
    const visible = DOSSIER.bills.filter(matches);
    const flagged = visible.filter((bill) => bill.flagged);
    const active = visible.filter((bill) => bill.active);
    const narrowed = state.place !== "all" || state.query.trim() !== "";
    const activeShown = state.seeAll || narrowed ? visible : active;

    els.flaggedGrid.innerHTML = flagged.map(card).join("");
    els.flaggedEmpty.hidden = flagged.length > 0;
    if (!flagged.length) {
      els.flaggedEmpty.innerHTML = "No flagged bill in this demo matches that search. <button type='button' class='text-link' id='clear-filter-2'>Clear the filter</button>";
    }
    els.flaggedCount.textContent = flagged.length
      ? `${flagged.length} bill${flagged.length === 1 ? "" : "s"} readers asked to see in plain language.`
      : "No flagged bill for this view.";

    els.activeList.innerHTML = activeShown.map((bill, index) => activeRow(bill, index === 0)).join("");
    els.activeEmpty.hidden = activeShown.length > 0;
    els.seeAll.hidden = state.seeAll || narrowed || visible.length <= active.length;
    renderFilterLine();
  }

  function renderTimeline() {
    const groups = DOSSIER.timeline.filter((group) => state.moreActivity || !group.more);
    els.timeline.innerHTML = groups.map((group) => `
      <li class="time-block">
        <time datetime="${escapeHtml(group.date)}">${escapeHtml(group.date)}</time>
        <ul>${group.entries.map((entry) => `<li>${escapeHtml(entry)}</li>`).join("")}</ul>
      </li>`).join("");
    const hidden = DOSSIER.timeline.some((group) => group.more);
    els.moreActivity.hidden = !hidden || state.moreActivity;
  }

  function renderDirectory() {
    els.mlas.innerHTML = DOSSIER.mlas.map((mla) => `
      <li>
        <strong>${escapeHtml(mla.riding)}</strong>
        <span>A member · ${escapeHtml(mla.focus)}</span>
        <span class="region">${escapeHtml(mla.region)}</span>
      </li>`).join("");

    els.ministries.innerHTML = DOSSIER.ministries.map((ministry) => `
      <li>
        <strong>${escapeHtml(ministry.name)}</strong>
        <span>${escapeHtml(ministry.mandate)}</span>
      </li>`).join("");

    const first = DOSSIER.lexicon.slice(0, 4);
    const rest = DOSSIER.lexicon.slice(4);
    const term = (entry) => `<dt>${escapeHtml(entry.term)}</dt><dd>${escapeHtml(entry.meaning)}</dd>`;
    els.lexicon.innerHTML = `
      ${first.map(term).join("")}
      <div class="lex-extra" id="lex-extra" hidden>${rest.map(term).join("")}</div>
      <button type="button" class="text-link" id="lex-more">All terms</button>`;
  }

  function renderCountdown() {
    const target = new Date(DOSSIER.nextSittingISO).getTime();
    const diff = target - Date.now();
    let value = 0;
    let unit = "Days";
    if (diff <= 0) {
      value = 0;
      unit = "The House is sitting";
    } else {
      const minutes = Math.floor(diff / 60000);
      const hours = Math.floor(minutes / 60);
      const days = Math.floor(hours / 24);
      if (days >= 2) {
        value = days;
        unit = "Days";
      } else if (hours >= 2) {
        value = hours;
        unit = "Hours";
      } else {
        value = Math.max(minutes, 0);
        unit = "Minutes";
      }
    }
    els.count.textContent = String(value);
    els.unit.textContent = unit;
    els.bills.textContent = String(DOSSIER.billsIntroduced);
    els.votes.textContent = String(DOSSIER.votesRecorded);
    const live = diff <= 0
      ? `The House sits ${DOSSIER.nextSittingLabel}.`
      : `Next sitting ${DOSSIER.nextSittingLabel} at ${DOSSIER.nextSittingTime} New bills show up here the day after they are tabled. Figures on this demo are illustrative.`;
    els.session.textContent = live;
    els.count.parentElement.setAttribute("aria-label", `${value} ${unit} until the next sitting`);
  }

  function openSheet(number) {
    const bill = billByNumber(number);
    if (!bill) return;
    const pressed = state.challenges.has(bill.number);
    const where = bill.places.map(placeName).join(", ");
    els.sheetBody.innerHTML = `
      <p class="sheet-kicker">Bill ${bill.number} · ${escapeHtml(bill.status)}</p>
      <h3>${escapeHtml(bill.title)}</h3>
      <p>${escapeHtml(bill.summary)}</p>
      <h4>What it changes</h4>
      <ul>${bill.changes.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
      <p class="sheet-meta">Brought by ${escapeHtml(bill.sponsor)} · Updated ${escapeHtml(bill.updated)} · Reaches ${escapeHtml(where)}</p>
      <p class="disclaimer">Illustrative sheet. It is not a legal opinion and it does not record how any real member voted. The official text lives with the Legislative Assembly of Alberta.</p>
      <div class="hero-actions">
        <button type="button" class="btn btn-red" data-challenge="${bill.number}" aria-pressed="${pressed}">
          ${pressed ? "Challenge noted" : "Challenge this reading"}
        </button>
        <button type="button" class="btn btn-ghost" data-share="${bill.number}">Copy link</button>
      </div>`;
    if (!els.sheet.open) els.sheet.showModal();
    history.replaceState(null, "", `#bill-${bill.number}`);
  }

  function setChallenge(number) {
    const num = Number(number);
    if (state.challenges.has(num)) state.challenges.delete(num);
    else state.challenges.add(num);
    localStorage.setItem("da-challenges", JSON.stringify([...state.challenges]));
    renderBills();
    if (els.sheet.open) openSheet(num);
    toast(state.challenges.has(num) ? "Challenge kept on this device." : "Challenge removed.");
  }

  async function copyLink(number) {
    const url = new URL(location.href);
    url.hash = `bill-${number}`;
    try {
      await navigator.clipboard.writeText(url.toString());
      toast("Link copied.");
    } catch (err) {
      toast(url.toString());
    }
  }

  function closePlaces() {
    els.placesMenu.hidden = true;
    els.placesBtn.setAttribute("aria-expanded", "false");
  }

  function choosePlace(id) {
    state.place = id;
    localStorage.setItem("da-place", id);
    renderPlaces();
    renderBills();
    closePlaces();
    if (id !== "all") {
      document.getElementById("bills").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  renderTicker();
  renderPlaces();
  renderBills();
  renderTimeline();
  renderDirectory();
  renderCountdown();
  setInterval(renderCountdown, 30000);

  if (localStorage.getItem("da-contrast") === "on") {
    document.body.classList.add("contrast");
    els.contrast.setAttribute("aria-pressed", "true");
  }
  if (sessionStorage.getItem("da-notice") === "off") els.notice.hidden = true;

  const hashBill = location.hash.match(/^#bill-(\d+)$/);
  if (hashBill) openSheet(hashBill[1]);

  els.placesBtn.addEventListener("click", () => {
    const open = els.placesMenu.hidden;
    els.placesMenu.hidden = !open;
    els.placesBtn.setAttribute("aria-expanded", String(open));
  });

  els.menuBtn.addEventListener("click", () => {
    const open = !els.nav.classList.contains("open");
    els.nav.classList.toggle("open", open);
    els.menuBtn.setAttribute("aria-expanded", String(open));
  });

  els.nav.addEventListener("click", (event) => {
    if (event.target.closest("a")) {
      els.nav.classList.remove("open");
      els.menuBtn.setAttribute("aria-expanded", "false");
    }
  });

  els.contrast.addEventListener("click", () => {
    const on = document.body.classList.toggle("contrast");
    els.contrast.setAttribute("aria-pressed", String(on));
    localStorage.setItem("da-contrast", on ? "on" : "off");
  });

  els.search.addEventListener("input", () => {
    state.query = els.search.value;
    renderBills();
  });

  $("#search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    document.getElementById("bills").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  $("#notice-accept").addEventListener("click", () => {
    sessionStorage.setItem("da-notice", "off");
    els.notice.hidden = true;
    toast("Preference kept for this visit.");
  });
  $("#notice-refuse").addEventListener("click", () => {
    sessionStorage.setItem("da-notice", "off");
    localStorage.removeItem("da-place");
    state.place = "all";
    renderPlaces();
    renderBills();
    els.notice.hidden = true;
    toast("Nothing stored. Place reset.");
  });

  els.infoBtn.addEventListener("click", () => {
    const open = els.infoPop.hidden;
    els.infoPop.hidden = !open;
    els.infoBtn.setAttribute("aria-expanded", String(open));
  });

  els.seeAll.addEventListener("click", () => {
    state.seeAll = true;
    renderBills();
  });

  els.moreActivity.addEventListener("click", () => {
    state.moreActivity = true;
    renderTimeline();
  });

  document.body.addEventListener("click", (event) => {
    const place = event.target.closest("[data-place]");
    if (place) {
      choosePlace(place.dataset.place);
      return;
    }
    if (event.target.id === "clear-filter" || event.target.id === "clear-filter-2") {
      state.place = "all";
      state.query = "";
      els.search.value = "";
      localStorage.setItem("da-place", "all");
      renderPlaces();
      renderBills();
      return;
    }
    const opener = event.target.closest("[data-open]");
    if (opener) {
      openSheet(opener.dataset.open);
      return;
    }
    const challenge = event.target.closest("[data-challenge]");
    if (challenge) {
      setChallenge(challenge.dataset.challenge);
      return;
    }
    const share = event.target.closest("[data-share]");
    if (share) {
      copyLink(share.dataset.share);
      return;
    }
    if (event.target.id === "lex-more") {
      const extra = $("#lex-extra");
      const open = extra.hidden;
      extra.hidden = !open;
      event.target.textContent = open ? "Fewer terms" : "All terms";
    }
    if (!event.target.closest(".places")) closePlaces();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closePlaces();
      els.nav.classList.remove("open");
      els.menuBtn.setAttribute("aria-expanded", "false");
    }
  });

  els.follow.addEventListener("submit", (event) => {
    event.preventDefault();
    const email = $("#follow-email").value.trim();
    $("#follow-note").textContent = `Noted for this demo only. Nothing was sent to ${email}.`;
    els.follow.reset();
  });

  els.sponsor.addEventListener("submit", (event) => {
    event.preventDefault();
    const town = $("#sponsor-town").value.trim();
    $("#sponsor-note").textContent = `${town} is noted on this device. This demo does not send mail.`;
    els.sponsor.reset();
  });

  const sections = [...document.querySelectorAll("#overview, #bills, #archives, #about, #mlas, #ministries, #lexicon")];
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      const id = visible.target.id;
      document.querySelectorAll(".site-nav a").forEach((link) => {
        const on = link.getAttribute("href") === `#${id}`;
        if (on) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      });
    }, { rootMargin: "-40% 0px -50% 0px", threshold: [0.1, 0.4] });
    sections.forEach((section) => observer.observe(section));
  }
})();
