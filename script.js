(function () {
  if (typeof DOSSIER === "undefined") return;

  const $ = (sel, root = document) => root.querySelector(sel);
  const placeName = (id) => (DOSSIER.places.find((place) => place.id === id) || {}).name || id;
  const railOrder = ["all", "rockies", "banff", "canmore", "jasper", "grande-prairie", "edmonton", "red-deer", "calgary", "lethbridge", "medicine-hat", "fort-mcmurray"];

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
    menuBtn: $("#menu-btn"),
    nav: $("#site-nav"),
    search: $("#q"),
    contrast: $("#contrast-btn"),
    days: $("#days"),
    unit: $("#unit"),
    bills: $("#stat-bills"),
    votes: $("#stat-votes"),
    when: $("#session-when"),
    rail: $("#place-rail"),
    lead: $("#lead"),
    asked: $("#asked"),
    floor: $("#floor-head"),
    flagged: $("#flagged"),
    flaggedCount: $("#flagged-count"),
    docket: $("#docket"),
    docketCount: $("#docket-count"),
    docketEmpty: $("#docket-empty"),
    seeAll: $("#see-all"),
    timeline: $("#timeline"),
    moreActivity: $("#more-activity"),
    mlas: $("#mla-list"),
    ministries: $("#ministry-list"),
    lexicon: $("#lexicon-list"),
    sheet: $("#sheet"),
    sheetBody: $("#sheet-body"),
    toast: $("#toast"),
    follow: $("#follow-form"),
    sponsor: $("#sponsor-form"),
    mast: $("#mast"),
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
    const haystack = [bill.number, bill.title, bill.summary, bill.stage, bill.sponsor].join(" ").toLowerCase();
    return placeOk && (!query || haystack.includes(query));
  }

  function reaches(bill) {
    const names = bill.places.map(placeName);
    if (names.length > 3) return `${names.slice(0, 3).join(", ")} +${names.length - 3}`;
    return names.join(", ");
  }

  function renderTicker() {
    const line = DOSSIER.ticker.join(". ");
    els.tickerText.textContent = line;
    const once = DOSSIER.ticker.map((item) => `<span>${escapeHtml(item)}</span>`).join("");
    els.tickerTrack.innerHTML = once + once;
  }

  function renderRail() {
    const places = railOrder
      .map((id) => DOSSIER.places.find((place) => place.id === id))
      .filter(Boolean);
    els.rail.innerHTML = places.map((place) => `
      <button type="button" data-place="${place.id}" aria-pressed="${place.id === state.place}">
        ${escapeHtml(place.name)}
      </button>`).join("");
  }

  function leadBill(bill) {
    const challenged = state.challenges.has(bill.number);
    return `
      <article class="lead-bill">
        <p class="eyebrow">Bill ${bill.number} · ${escapeHtml(bill.status)}</p>
        <h3><button type="button" data-open="${bill.number}">${escapeHtml(bill.title)}</button></h3>
        <p class="blurb">${escapeHtml(bill.summary)}</p>
        <p class="meta">${bill.clear ? '<span class="mark">Plain sheet</span> · ' : ""}${escapeHtml(bill.stage)} · reaches ${escapeHtml(reaches(bill))} · ${escapeHtml(bill.sponsor)}</p>
        <button type="button" class="text-btn" data-challenge="${bill.number}" aria-pressed="${challenged}">
          ${challenged ? "Question noted" : "Question this reading"}
        </button>
      </article>`;
  }

  function askedBill(bill) {
    return `
      <article class="ask">
        <p class="eyebrow">Bill ${bill.number}</p>
        <h3><button type="button" data-open="${bill.number}">${escapeHtml(bill.title)}</button></h3>
        <p class="meta">${escapeHtml(bill.summary)}</p>
      </article>`;
  }

  function lineBill(bill) {
    return `
      <article class="bill-line">
        <button type="button" class="title" data-open="${bill.number}">${escapeHtml(bill.title)}</button>
        <span class="stage">${escapeHtml(bill.status)}</span>
        <p class="meta">Bill ${bill.number} · ${escapeHtml(bill.stage)} · ${escapeHtml(reaches(bill))}</p>
      </article>`;
  }

  function renderDocket() {
    const visible = DOSSIER.bills.filter(matches).sort((a, b) => b.number - a.number);
    const flagged = visible.filter((bill) => bill.flagged);
    const recent = visible.filter((bill) => bill.active);
    const narrowed = state.place !== "all" || state.query.trim() !== "";
    const shown = state.seeAll || narrowed ? visible : recent;
    const lead = shown[0];
    const flaggedRest = flagged.filter((bill) => !lead || bill.number !== lead.number);
    const rest = shown.slice(1);

    els.lead.innerHTML = lead ? leadBill(lead) : "";
    els.asked.hidden = flaggedRest.length === 0;
    els.flagged.innerHTML = flaggedRest.map(askedBill).join("");
    els.flaggedCount.textContent = flaggedRest.length
      ? `${flagged.length} ${flagged.length === 1 ? "bill" : "bills"} readers asked to see in plain language.`
      : "";
    els.docket.innerHTML = rest.map(lineBill).join("");
    els.docketEmpty.hidden = shown.length > 0;
    els.docketEmpty.innerHTML = shown.length
      ? ""
      : 'No bill matches. <button type="button" id="clear-filter">Clear the filter</button>';
    els.seeAll.hidden = state.seeAll || narrowed || visible.length <= recent.length;
    els.floor.hidden = rest.length === 0 && els.seeAll.hidden;

    if (state.place === "all" && !state.query.trim()) {
      els.docketCount.textContent = `${DOSSIER.billsIntroduced} bills this sitting. ${visible.length} are on this demo.`;
    } else if (state.query.trim()) {
      els.docketCount.textContent = `${visible.length} matching “${state.query.trim()}”.`;
    } else {
      els.docketCount.textContent = `${visible.length} ${visible.length === 1 ? "bill reaches" : "bills reach"} ${placeName(state.place)}.`;
    }
  }

  function renderTimeline() {
    const groups = DOSSIER.timeline.filter((group) => state.moreActivity || !group.more);
    els.timeline.innerHTML = groups.map((group) => `
      <li class="time-block">
        <time>${escapeHtml(group.date)}</time>
        <ul>${group.entries.map((entry) => `<li>${escapeHtml(entry)}</li>`).join("")}</ul>
      </li>`).join("");
    els.moreActivity.hidden = state.moreActivity || !DOSSIER.timeline.some((group) => group.more);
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
      <button type="button" class="text-btn lex-more" id="lex-more">All the words</button>`;
  }

  function renderCountdown() {
    const diff = new Date(DOSSIER.nextSittingISO).getTime() - Date.now();
    let value = 0;
    let unit = "days";
    if (diff > 0) {
      const minutes = Math.floor(diff / 60000);
      const hours = Math.floor(minutes / 60);
      const days = Math.floor(hours / 24);
      if (days >= 2) {
        value = days;
        unit = "days";
      } else if (hours >= 2) {
        value = hours;
        unit = hours === 1 ? "hour" : "hours";
      } else {
        value = Math.max(minutes, 0);
        unit = value === 1 ? "minute" : "minutes";
      }
    }
    els.days.textContent = String(value);
    els.unit.textContent = unit;
    els.bills.textContent = String(DOSSIER.billsIntroduced);
    els.votes.textContent = String(DOSSIER.votesRecorded);
    els.when.textContent = `${DOSSIER.nextSittingLabel} · ${DOSSIER.nextSittingTime}`;
    els.days.parentElement.setAttribute("aria-label", `${value} ${unit} until the next sitting`);
  }

  function openSheet(number) {
    const bill = billByNumber(number);
    if (!bill) return;
    const pressed = state.challenges.has(bill.number);
    els.sheetBody.innerHTML = `
      <p class="sheet-kicker">Bill ${bill.number} · ${escapeHtml(bill.status)}</p>
      <h3>${escapeHtml(bill.title)}</h3>
      <p>${escapeHtml(bill.summary)}</p>
      <h4>What it would change</h4>
      <ul>${bill.changes.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
      <p class="sheet-meta">Brought by ${escapeHtml(bill.sponsor)} · Updated ${escapeHtml(bill.updated)} · Reaches ${escapeHtml(bill.places.map(placeName).join(", "))}</p>
      <p class="disclaimer">Illustrative sheet. Not a legal opinion, and not a record of how any real member voted. The official text is the Assembly’s.</p>
      <div class="sheet-actions">
        <button type="button" class="btn" data-challenge="${bill.number}" aria-pressed="${pressed}">
          ${pressed ? "Question noted" : "Question this reading"}
        </button>
        <button type="button" class="btn ghost" data-share="${bill.number}">Copy link</button>
      </div>`;
    if (!els.sheet.open) els.sheet.showModal();
    history.replaceState(null, "", `#bill-${bill.number}`);
  }

  function setChallenge(number) {
    const num = Number(number);
    if (state.challenges.has(num)) state.challenges.delete(num);
    else state.challenges.add(num);
    localStorage.setItem("da-challenges", JSON.stringify([...state.challenges]));
    renderDocket();
    if (els.sheet.open) openSheet(num);
    toast(state.challenges.has(num) ? "Question kept on this device." : "Question removed.");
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

  renderTicker();
  renderRail();
  renderDocket();
  renderTimeline();
  renderDirectory();
  renderCountdown();
  setInterval(renderCountdown, 30000);

  if (localStorage.getItem("da-contrast") === "on") {
    document.body.classList.add("contrast");
    els.contrast.setAttribute("aria-pressed", "true");
  }

  const hashBill = location.hash.match(/^#bill-(\d+)$/);
  if (hashBill) openSheet(hashBill[1]);

  const onScroll = () => els.mast.classList.toggle("is-stuck", window.scrollY > 8);
  onScroll();
  document.addEventListener("scroll", onScroll, { passive: true });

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
    renderDocket();
  });
  $("#search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    document.getElementById("bills").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  els.seeAll.addEventListener("click", () => {
    state.seeAll = true;
    renderDocket();
  });
  els.moreActivity.addEventListener("click", () => {
    state.moreActivity = true;
    renderTimeline();
  });

  document.body.addEventListener("click", (event) => {
    const place = event.target.closest("[data-place]");
    if (place) {
      state.place = place.dataset.place;
      localStorage.setItem("da-place", state.place);
      renderRail();
      renderDocket();
      return;
    }
    if (event.target.id === "clear-filter") {
      state.place = "all";
      state.query = "";
      els.search.value = "";
      localStorage.setItem("da-place", "all");
      renderRail();
      renderDocket();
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
      event.target.textContent = open ? "Fewer words" : "All the words";
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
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

  const sections = ["#house", "#bills", "#members", "#lexicon", "#record"]
    .map((sel) => document.querySelector(sel))
    .filter(Boolean);
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      document.querySelectorAll(".site-nav a").forEach((link) => {
        const on = link.getAttribute("href") === `#${visible.target.id}`;
        if (on) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      });
    }, { rootMargin: "-40% 0px -45% 0px", threshold: [0.15, 0.4] });
    sections.forEach((section) => observer.observe(section));
  }
})();
