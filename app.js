const OFFICER_RANKS = [
  "Rookie",
  "Officier 1",
  "Officier 2",
  "Officier 3",
  "SLO",
  "Sergeant",
  "Sergeant Chef",
  "Lieutenant",
  "Lieutenant Chef",
];
const ADMIN_RANKS = ["Capitaine", "Commandant"];
const ALL_RANKS = [...OFFICER_RANKS, ...ADMIN_RANKS];
const PAGE_TITLES = {
  home: "Accueil",
  hierarchy: "Hiérarchie",
  divisions: "Divisions et spécialités",
  schedule: "Planning",
  dispatch: "Dispatch",
  map: "Carte",
  citizens: "Citoyens",
  administration: "Administration",
};
const CENSUS_LOCATIONS = [
  "Mission Row",
  "Vespucci",
  "Davis",
  "Vinewood",
  "Sandy Shores",
  "Paleto Bay",
];
const POLICE_STATIONS = [
  { id: "mission-row", name: "Commissariat central", district: "Mission Row", address: "Centre-ville", x: 470, y: 300 },
  { id: "vespucci", name: "Poste de Vespucci", district: "Vespucci", address: "Littoral ouest", x: 200, y: 460 },
  { id: "davis", name: "Poste de Davis", district: "Davis", address: "Secteur sud", x: 355, y: 475 },
  { id: "vinewood", name: "Poste de Vinewood", district: "Vinewood", address: "Collines nord", x: 610, y: 155 },
  { id: "sandy-shores", name: "Poste de Sandy Shores", district: "Sandy Shores", address: "Désert de Grand Senora", x: 710, y: 320 },
  { id: "paleto-bay", name: "Poste de Paleto Bay", district: "Paleto Bay", address: "Comté de Blaine", x: 800, y: 90 },
];

const app = document.querySelector("#app");
const toast = document.querySelector("#toast");
const STORAGE_KEY = "lspd-central-demo-v2";
const PASSWORD_ITERATIONS = 310000;
const LEGACY_PASSWORD_ITERATIONS = [10000, 100000, 120000, 150000, 210000, 310000, 600000];
let state;
let currentUser = null;
let saveInProgress = false;
let toastTimer;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
}

function emptyState() {
  return { users: [], requests: [], divisions: [], events: [], patrols: [], citizens: [] };
}

function normalizeState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Les données locales sont illisibles.");
  }
  const normalized = { ...emptyState(), ...value };
  for (const key of ["users", "requests", "divisions", "events", "patrols", "citizens"]) {
    if (!Array.isArray(normalized[key])) throw new Error(`La collection locale « ${key} » est invalide.`);
  }
  const accounts = [...normalized.users, ...normalized.requests];
  const usedMatricules = new Set();
  for (const account of accounts) {
    if (!account || typeof account !== "object") throw new Error("Un compte local est invalide.");
    account.email = String(account.email || "").trim().toLowerCase();
    const matricule = Number(account.matricule);
    if (Number.isInteger(matricule) && matricule >= 1 && matricule <= 99 && !usedMatricules.has(matricule)) {
      account.matricule = matricule;
      usedMatricules.add(matricule);
    } else {
      account.matricule = null;
    }
  }
  for (const account of accounts) {
    if (account.matricule === null) {
      const available = Array.from({ length: 99 }, (_, index) => index + 1)
        .find((number) => !usedMatricules.has(number));
      if (!available) throw new Error("Tous les matricules de 1 à 99 sont déjà utilisés.");
      account.matricule = available;
      usedMatricules.add(available);
    }
  }
  for (const account of normalized.users) {
    account.status = "active";
    account.serviceStatus ||= "off";
    account.patrolId ??= null;
  }
  return normalized;
}

function persistLocalState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(value) {
  if (typeof value !== "string" || !/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  return new Uint8Array(value.match(/.{2}/g).map((byte) => parseInt(byte, 16)));
}

async function derivePasswordHash(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  );
  return new Uint8Array(derived);
}

async function createPasswordCredentials(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePasswordHash(password, salt, PASSWORD_ITERATIONS);
  return {
    salt: bytesToHex(salt),
    passwordHash: bytesToHex(hash),
    passwordIterations: PASSWORD_ITERATIONS,
  };
}

async function verifyPassword(password, account) {
  const salt = hexToBytes(account.salt);
  const expected = hexToBytes(account.passwordHash);
  if (!salt || !expected || expected.length !== 32) return false;
  const iterations = Number(account.passwordIterations);
  const candidates = Number.isInteger(iterations) && iterations >= 10000
    ? [iterations]
    : LEGACY_PASSWORD_ITERATIONS;
  for (const count of candidates) {
    const actual = await derivePasswordHash(password, salt, count);
    let difference = 0;
    for (let index = 0; index < expected.length; index += 1) difference |= actual[index] ^ expected[index];
    if (difference === 0) {
      account.passwordIterations = count;
      return true;
    }
  }
  return false;
}

function isMatriculeAvailable(matricule, ignoredUserId = null, ignoredRequestId = null) {
  const number = Number(matricule);
  return (
    Number.isInteger(number) &&
    number >= 1 &&
    number <= 99 &&
    !state.users.some((user) => user.id !== ignoredUserId && user.matricule === number) &&
    !state.requests.some((request) => request.id !== ignoredRequestId && request.matricule === number)
  );
}

function rankPosition(rank) {
  return ALL_RANKS.indexOf(rank);
}

function brandMark() {
  return `
    <span class="portal-brand-mark" aria-hidden="true">
      <svg viewBox="0 0 48 48" role="img">
        <path d="M24 3 42 10v12c0 11-7.5 18.5-18 23C13.5 40.5 6 33 6 22V10L24 3Z" />
        <path d="M24 12v21M13.5 22.5h21M17 16l14 14m0-14L17 30" />
        <circle cx="24" cy="22.5" r="5.5" />
      </svg>
    </span>`;
}

function renderLogin(notice = "", email = "") {
  currentUser = null;
  app.innerHTML = `
    <section class="portal-layout">
      <aside class="portal-aside">
        <div class="portal-brand">${brandMark()}<span><strong>LSPD</strong><small>LOS SANTOS POLICE DEPARTMENT</small></span></div>
        <div class="portal-aside-copy">
          <p class="portal-kicker"><span></span> CENTRALE OPÉRATIONNELLE</p>
          <h1>Protéger.<br />Servir.<br /><em>Ensemble.</em></h1>
          <p>Le portail local des officiers du Los Santos Police Department.</p>
        </div>
        <div class="portal-aside-footer"><span class="live-dot"></span> STOCKAGE <strong>LOCAL</strong></div>
      </aside>
      <section class="portal-main">
        <div class="portal-topline"><span>ACCÈS OFFICIER</span><span>LOS SANTOS · SAN ANDREAS</span></div>
        <div class="auth-card">
          <p class="portal-kicker">BIENVENUE À LA CENTRALE</p>
          <h2>Connexion officier</h2>
          <p class="auth-description">Connectez-vous avec votre adresse e-mail fictive.</p>
          ${notice ? `<p class="form-notice" role="status">${escapeHtml(notice)}</p>` : ""}
          <form id="login-form" class="portal-form">
            <label for="login-email">Adresse e-mail</label>
            <input id="login-email" name="email" type="email" autocomplete="username" placeholder="prenom.nom@lspd.local" value="${escapeHtml(email)}" required />
            <label for="login-password">Mot de passe</label>
            <input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Votre mot de passe" required />
            <button class="portal-submit" type="submit">Se connecter <span aria-hidden="true">→</span></button>
          </form>
          <div class="auth-separator"><span>OU</span></div>
          <button class="portal-secondary" type="button" data-action="request">Demander un accès à la centrale</button>
          <p class="auth-footnote">Votre compte doit être approuvé par un Capitaine ou un Commandant. Les comptes et les données restent sur ce navigateur; ce stockage local n’est pas une protection adaptée à des informations réelles.</p>
        </div>
        <p class="portal-legal">STOCKAGE LOCAL <i>·</i> UTILISEZ UNIQUEMENT UN COMPTE FICTIF DE JEU</p>
      </section>
    </section>`;
}

function renderSetup(notice = "") {
  app.innerHTML = `
    <section class="portal-layout">
      <aside class="portal-aside">
        <div class="portal-brand">${brandMark()}<span><strong>LSPD</strong><small>LOS SANTOS POLICE DEPARTMENT</small></span></div>
        <div class="portal-aside-copy"><p class="portal-kicker"><span></span> PREMIÈRE CONFIGURATION</p>
          <h1>Ouvrir<br />la centrale<br /><em>locale.</em></h1>
          <p>Créez les comptes Capitaine et Commandant de cette centrale locale.</p>
        </div>
        <div class="portal-aside-footer"><span class="live-dot"></span> CONFIGURATION INITIALE</div>
      </aside>
      <section class="portal-main">
        <div class="portal-topline"><span>CAPITAINE ET COMMANDANT</span><span>INITIALISATION</span></div>
        <div class="auth-card request-card">
          <p class="portal-kicker">COMPTES ADMINISTRATEURS</p><h2>Configurer la centrale</h2>
          <p class="auth-description">Les comptes seront enregistrés uniquement dans le stockage local de ce navigateur.</p>
          ${notice ? `<p class="form-notice" role="status">${escapeHtml(notice)}</p>` : ""}
          <form id="setup-form" class="portal-form">
            <label for="captain-email">E-mail du Capitaine</label>
            <input id="captain-email" name="captainEmail" type="email" placeholder="capitaine@lspd.local" maxlength="120" required />
            <label for="captain-password">Mot de passe du Capitaine</label>
            <input id="captain-password" name="captainPassword" type="password" minlength="8" autocomplete="new-password" required />
            <label for="captain-matricule">Matricule du Capitaine</label>
            <input id="captain-matricule" name="captainMatricule" type="number" min="1" max="99" value="1" required />
            <label for="commander-email">E-mail du Commandant</label>
            <input id="commander-email" name="commanderEmail" type="email" placeholder="commandant@lspd.local" maxlength="120" required />
            <label for="commander-password">Mot de passe du Commandant</label>
            <input id="commander-password" name="commanderPassword" type="password" minlength="8" autocomplete="new-password" required />
            <label for="commander-matricule">Matricule du Commandant</label>
            <input id="commander-matricule" name="commanderMatricule" type="number" min="1" max="99" value="2" required />
            <button class="portal-submit" type="submit">Créer les deux comptes <span aria-hidden="true">→</span></button>
          </form>
          <p class="auth-footnote">Évitez les mots de passe utilisés ailleurs. Le stockage de ce navigateur ne synchronise pas les autres appareils.</p>
        </div>
      </section>
    </section>`;
}

function renderRequest(notice = "", email = "") {
  app.innerHTML = `
    <section class="portal-layout">
      <aside class="portal-aside">
        <div class="portal-brand">${brandMark()}<span><strong>LSPD</strong><small>LOS SANTOS POLICE DEPARTMENT</small></span></div>
        <div class="portal-aside-copy">
          <p class="portal-kicker"><span></span> REJOINDRE LES RANGS</p>
          <h1>Votre service<br />commence<br /><em>ici.</em></h1>
          <p>Les nouvelles demandes sont examinées par l’administration de la centrale.</p>
        </div>
        <div class="portal-aside-footer"><span class="live-dot"></span> ACCÈS SOUS APPROBATION</div>
      </aside>
      <section class="portal-main">
        <div class="portal-topline"><button class="back-link" type="button" data-action="login">← Retour à la connexion</button><span>DEMANDE D’ACCÈS</span></div>
        <div class="auth-card request-card">
          <p class="portal-kicker">NOUVEAU DOSSIER</p>
          <h2>Demander un accès</h2>
          <p class="auth-description">Renseignez vos informations. Un administrateur validera votre compte et votre grade.</p>
          ${notice ? `<p class="form-notice" role="status">${escapeHtml(notice)}</p>` : ""}
          <form id="request-form" class="portal-form">
            <label for="request-name">Nom et prénom</label>
            <input id="request-name" name="name" type="text" autocomplete="name" placeholder="Ex. Alex Morgan" minlength="2" maxlength="80" required />
            <label for="request-matricule">Matricule (1 à 99)</label>
            <input id="request-matricule" name="matricule" type="number" min="1" max="99" required />
            <label for="request-email">Adresse e-mail fictive</label>
            <input id="request-email" name="email" type="email" autocomplete="email" placeholder="prenom.nom@lspd.local" value="${escapeHtml(email)}" maxlength="120" required />
            <label for="request-password">Créer un mot de passe</label>
            <input id="request-password" name="password" type="password" autocomplete="new-password" placeholder="8 caractères minimum" minlength="8" required />
            <label for="request-rank">Grade demandé</label>
            <select id="request-rank" name="rank" required>
              ${OFFICER_RANKS.map((rank) => `<option value="${escapeHtml(rank)}">${escapeHtml(rank)}</option>`).join("")}
            </select>
            <button class="portal-submit" type="submit">Envoyer la demande <span aria-hidden="true">→</span></button>
          </form>
          <p class="auth-footnote">Les grades Capitaine et Commandant sont réservés aux administrateurs.</p>
        </div>
        <p class="portal-legal">CENTRALE LSPD <i>·</i> ENVIRONNEMENT DE JEU</p>
      </section>
    </section>`;
}

function isAdmin(user) {
  return ADMIN_RANKS.includes(user.rank);
}

let activePage = "home";

function renderDashboard(notice = "", page = activePage) {
  if (!currentUser) {
    renderLogin();
    return;
  }
  if (!PAGE_TITLES[page] || (!isAdmin(currentUser) && page === "administration")) {
    page = "home";
  }
  activePage = page;
  const admin = isAdmin(currentUser);
  const present = state.users.filter((user) => user.status === "active" && user.serviceStatus !== "off");
  const navigation = [
    ["home", "⌂", "Accueil"],
    ["hierarchy", "♙", "Hiérarchie"],
    ["divisions", "◇", "Divisions et spécialités"],
    ["schedule", "▦", "Planning"],
    ["dispatch", "◉", "Dispatch"],
    ["map", "⌖", "Carte des postes"],
    ["citizens", "♧", "Citoyens"],
    ...(admin ? [["administration", "▤", "Administration"]] : []),
  ];

  app.innerHTML = `
    <div class="app-shell portal-dashboard">
      <aside class="sidebar">
        <a class="brand" href="#" aria-label="Centrale LSPD">
          <span class="brand-mark">${brandMark()}</span>
          <span class="brand-copy"><strong>LSPD</strong><small>CENTRALE DE LOS SANTOS</small></span>
        </a>
        <p class="nav-label">ESPACE OFFICIER</p>
        <nav class="main-nav" aria-label="Navigation principale">
          ${navigation.map(([id, icon, title]) => `<button class="nav-link ${page === id ? "active" : ""}" type="button" data-page="${id}"><span class="nav-icon">${icon}</span>${escapeHtml(title)}${id === "administration" && state.requests.length ? `<span class="nav-count">${state.requests.length}</span>` : ""}</button>`).join("")}
        </nav>
        <div class="sidebar-bottom">
          <div class="dispatch-card"><div class="dispatch-top"><span class="live-dot"></span> CENTRALE <span class="dispatch-live">EN LIGNE</span></div><p class="dispatch-name">Los Santos Police Department</p><p class="dispatch-sub">${present.length} agent(s) en service</p></div>
          <button class="profile-button" type="button" data-action="logout"><span class="avatar">${escapeHtml(initials(currentUser.name))}</span><span class="profile-copy"><strong>${escapeHtml(currentUser.name)}</strong><small>${escapeHtml(currentUser.rank)} · Mat. ${escapeHtml(currentUser.matricule)}</small></span><span class="profile-menu">Quitter</span></button>
        </div>
      </aside>
      <section class="main-content">
        <header class="topbar"><button class="mobile-menu" type="button" data-action="toggle-menu" aria-label="Ouvrir la navigation">☰</button><div class="breadcrumb"><strong>Centrale</strong><span class="crumb-separator">/</span><span>${escapeHtml(PAGE_TITLES[page])}</span></div><div class="topbar-right"><div class="system-status"><span class="live-dot"></span> ${present.length} en service</div><div class="topbar-divider"></div><div class="clock"><strong>${new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date())}</strong><span>LOS SANTOS</span></div></div></header>
        <main class="page-content">
          ${notice ? `<p class="module-notice" data-type="success" role="status">${escapeHtml(notice)}</p>` : ""}
          ${renderPageContent(page)}
          <footer class="page-footer"><span>CENTRALE LSPD <i>·</i> LOS SANTOS</span><span>PORTAIL OFFICIER</span></footer>
        </main>
      </section>
    </div>`;
}

function pageHeading(title, description, eyebrow = "ESPACE OFFICIER") {
  return `<header class="module-header"><div><div class="module-eyebrow">${escapeHtml(eyebrow)}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div></header>`;
}

function renderPageContent(page) {
  if (page === "hierarchy") return renderHierarchyPage();
  if (page === "divisions") return renderDivisionsPage();
  if (page === "schedule") return renderSchedulePage();
  if (page === "dispatch") return renderDispatchPage();
  if (page === "map") return renderMapPage();
  if (page === "citizens") return renderCitizensPage();
  if (page === "administration") return isAdmin(currentUser) ? renderAdministrationPage() : pageHeading("Accès refusé", "Cette page est réservée aux Capitaines et Commandants.");
  return renderHomePage();
}

function renderHomePage() {
  const roster = state.users.filter((user) => user.status === "active");
  const present = roster.filter((user) => user.serviceStatus !== "off").length;
  return `
    <div class="welcome-row">
      <div><div class="eyebrow"><span class="eyebrow-line"></span> CENTRALE LOCALE <span class="eyebrow-dot">·</span> ${isAdmin(currentUser) ? "ADMINISTRATION" : "SERVICE ACTIF"}</div><h1>Bienvenue, ${escapeHtml(currentUser.name.split(" ")[0])}.</h1><p class="welcome-subtitle">Matricule ${escapeHtml(currentUser.matricule)} · ${escapeHtml(currentUser.rank)}</p></div>
      <span class="rank-chip">${escapeHtml(currentUser.rank)}</span>
    </div>
    <div class="metric-grid">
      <article class="metric-card"><div class="metric-heading">VOTRE MATRICULE <span class="metric-icon blue">#</span></div><div class="metric-value">${escapeHtml(currentUser.matricule)}</div><div class="metric-foot">Identifiant officier unique</div></article>
      <article class="metric-card"><div class="metric-heading">EFFECTIF TOTAL <span class="metric-icon green">♙</span></div><div class="metric-value">${roster.length}</div><div class="metric-foot">Compte(s) approuvé(s)</div></article>
      <article class="metric-card"><div class="metric-heading">EN SERVICE <span class="metric-icon amber">◉</span></div><div class="metric-value">${present}</div><div class="metric-foot">Effectifs actuellement présents</div></article>
      <article class="metric-card"><div class="metric-heading">ACCÈS <span class="metric-icon violet">✓</span></div><div class="metric-value rank-metric">AUTORISÉ</div><div class="metric-foot">Centrale opérationnelle</div></article>
    </div>
    <section class="quick-pages">
      <button class="quick-page panel" type="button" data-page="hierarchy"><span>♙</span><strong>Hiérarchie</strong><small>Grades et matricules</small></button>
      <button class="quick-page panel" type="button" data-page="divisions"><span>◇</span><strong>Divisions</strong><small>Divisions et spécialités</small></button>
      <button class="quick-page panel" type="button" data-page="schedule"><span>▦</span><strong>Planning</strong><small>Calendrier sur 14 jours</small></button>
      <button class="quick-page panel" type="button" data-page="dispatch"><span>◉</span><strong>Dispatch</strong><small>Prise de service et patrouilles</small></button>
      <button class="quick-page panel" type="button" data-page="map"><span>⌖</span><strong>Carte des postes</strong><small>Emplacements de la centrale</small></button>
      <button class="quick-page panel" type="button" data-page="citizens"><span>♧</span><strong>Citoyens</strong><small>Recensement des personnes</small></button>
    </section>
    <section class="panel roster-panel">
      <div class="panel-header"><div><h2>Effectifs de la centrale</h2><p>Identité, grade et matricule</p></div><button class="table-link" type="button" data-page="hierarchy">Voir la hiérarchie <span>→</span></button></div>
      <div class="roster-list">${roster.slice().sort((a, b) => rankPosition(b.rank) - rankPosition(a.rank)).map((user) => `<div class="roster-row"><span class="unit-badge">${escapeHtml(user.matricule)}</span><span class="unit-info"><strong>${escapeHtml(user.name)}</strong></span><span class="rank-chip rank-chip-small">${escapeHtml(user.rank)}</span></div>`).join("") || `<p class="approval-empty">Aucun effectif enregistré.</p>`}</div>
    </section>`;
}

function renderHierarchyPage() {
  const roster = state.users.filter((user) => user.status === "active");
  return `${pageHeading("Hiérarchie", "Grades et matricules des effectifs enregistrés.")}
    <div class="hierarchy-list">${ALL_RANKS.slice().reverse().map((rank) => {
      const members = roster.filter((user) => user.rank === rank).sort((a, b) => a.matricule - b.matricule);
      return `<section class="hierarchy-grade"><header><h2>${escapeHtml(rank)}</h2><span>${members.length} officier(s)</span></header>
        ${members.length ? `<div class="people-grid">${members.map((user) => `<article class="person-card"><span class="matricule-badge">${escapeHtml(user.matricule)}</span><span class="person-info"><strong>${escapeHtml(user.name)}</strong><span>Matricule ${escapeHtml(user.matricule)}</span></span></article>`).join("")}</div>` : `<p class="module-empty">Aucun officier à ce grade.</p>`}
      </section>`;
    }).join("")}</div>`;
}

function specialtiesList() {
  return state.divisions.flatMap((division) =>
    division.specialties.map((specialty) => ({
      ...specialty,
      divisionId: division.id,
      divisionName: division.name,
    })),
  );
}

function renderDivisionsPage() {
  const admin = isAdmin(currentUser);
  const divisions = state.divisions;
  return `${pageHeading("Divisions et spécialités", "Consultez les unités et leurs domaines de spécialisation.", admin ? "GESTION ADMINISTRATIVE" : "ANNUAIRE DES UNITÉS")}
    ${admin ? `<form id="division-form" class="module-form">
      <h2>Créer une division</h2>
      <div class="module-form-grid">
        <div class="module-field"><label for="division-name">Nom de la division</label><input id="division-name" name="name" maxlength="60" placeholder="Ex. Traffic Division" required /></div>
        <div class="module-field"><label for="division-specialties">Spécialités (séparées par des virgules)</label><input id="division-specialties" name="specialties" maxlength="240" placeholder="Ex. Radar, Accidentologie" required /></div>
      </div>
      <button class="module-button" type="submit">Ajouter la division</button>
    </form>` : ""}
    <div class="division-list">${divisions.length ? divisions.map((division) => `<article class="division-card">
      <header><div><h2>${escapeHtml(division.name)}</h2><span>${division.specialties.length} spécialité(s)</span></div>${admin ? `<button class="module-delete" type="button" data-action="delete-division" data-id="${escapeHtml(division.id)}">Supprimer la division</button>` : ""}</header>
      ${division.specialties.length ? `<div class="specialty-list">${division.specialties.map((specialty) => `<div class="specialty-row"><span class="specialty-marker">◇</span>${escapeHtml(specialty.name)}${admin ? `<button class="module-delete specialty-delete" type="button" data-action="delete-specialty" data-division-id="${escapeHtml(division.id)}" data-id="${escapeHtml(specialty.id)}">Retirer</button>` : ""}</div>`).join("")}</div>` : `<p class="module-empty">Aucune spécialité déclarée.</p>`}
      ${admin ? `<form class="specialty-form" data-division-id="${escapeHtml(division.id)}"><label class="sr-only" for="specialty-${escapeHtml(division.id)}">Nouvelle spécialité</label><input id="specialty-${escapeHtml(division.id)}" name="name" maxlength="60" placeholder="Nouvelle spécialité" required /><button class="module-button" type="submit">Ajouter</button></form>` : ""}
    </article>`).join("") : `<p class="module-empty panel">Aucune division n’a encore été créée par l’administration.</p>`}</div>`;
}

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateOffset(date, offset) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  return result;
}

function renderSchedulePage() {
  const admin = isAdmin(currentUser);
  const specialties = specialtiesList();
  const today = new Date();
  const days = Array.from({ length: 14 }, (_, index) => dateOffset(today, index));
  const todayKey = localDateKey(today);
  return `${pageHeading("Planning", "Événements de la centrale sur les 14 prochains jours.", admin ? "GESTION ADMINISTRATIVE" : "CALENDRIER OPÉRATIONNEL")}
    ${admin ? `<form id="event-form" class="module-form">
      <h2>Ajouter un événement</h2>
      <div class="module-form-grid">
        <div class="module-field"><label for="event-title">Nom de l’événement</label><input id="event-title" name="title" maxlength="100" placeholder="Ex. Opération de prévention" required /></div>
        <div class="module-field"><label for="event-date">Date</label><input id="event-date" name="date" type="date" min="${todayKey}" max="${localDateKey(days[13])}" value="${todayKey}" required /></div>
        <div class="module-field"><label for="event-time">Heure (facultative)</label><input id="event-time" name="time" type="time" /></div>
        <div class="module-field module-field-wide"><span class="field-label">Spécialités concernées (facultatif, choix multiples)</span>${specialties.length ? `<div class="specialty-checkboxes">${specialties.map((specialty) => `<label><input type="checkbox" name="specialtyIds" value="${escapeHtml(specialty.id)}" /><span>${escapeHtml(specialty.divisionName)} — ${escapeHtml(specialty.name)}</span></label>`).join("")}</div>` : `<p class="module-empty">Aucune spécialité disponible. L’événement peut être créé sans spécialité.</p>`}</div>
        <div class="module-field module-field-wide"><label for="event-description">Détails (facultatif)</label><textarea id="event-description" name="description" rows="2" maxlength="500" placeholder="Informations complémentaires"></textarea></div>
      </div><button class="module-button" type="submit">Ajouter au planning</button>
    </form>` : ""}
    <div class="calendar-list">${days.map((day) => {
      const key = localDateKey(day);
      const events = state.events.filter((event) => event.date === key).sort((a, b) => (a.time || "").localeCompare(b.time || ""));
      return `<section class="calendar-day ${key === todayKey ? "calendar-today" : ""}">
        <header><div><strong>${new Intl.DateTimeFormat("fr-FR", { weekday: "long" }).format(day)}</strong><span>${new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long" }).format(day)}</span></div><small>${events.length} événement(s)</small></header>
        ${events.length ? `<div class="calendar-events">${events.map((event) => {
          const tags = specialties.filter((specialty) => (event.specialtyIds || []).includes(specialty.id));
          return `<article class="calendar-event"><div class="calendar-event-time">${escapeHtml(event.time || "—")}</div><div class="calendar-event-copy"><strong>${escapeHtml(event.title)}</strong>${event.description ? `<p>${escapeHtml(event.description)}</p>` : ""}<div class="specialty-tags">${tags.length ? tags.map((tag) => `<span>${escapeHtml(tag.name)}</span>`).join("") : `<span class="specialty-unassigned">Sans spécialité</span>`}</div></div>${admin ? `<button class="module-delete" type="button" data-action="delete-event" data-id="${escapeHtml(event.id)}">Supprimer</button>` : ""}</article>`;
        }).join("")}</div>` : `<p class="module-empty">Aucun événement prévu.</p>`}
      </section>`;
    }).join("")}</div>`;
}

function dutyStatusLabel(status) {
  return ({
    off: "Hors service",
    awaiting: "En attente de dispatch",
    station: "Au poste",
    operation1: "Opération 1",
    operation2: "Opération 2",
    patrol: "En patrouille",
  })[status] || "Hors service";
}

function renderOfficerList(users, options = {}) {
  if (!users.length) return `<p class="dispatch-empty">Aucun officier.</p>`;
  return `<div class="dispatch-roster">${users.map((user) => `<article class="dispatch-person ${user.id === currentUser.id ? "dispatch-self" : ""}">
    <span class="matricule-badge">${escapeHtml(user.matricule)}</span>
    <span class="dispatch-person-info"><strong>${escapeHtml(user.name)}</strong><small>${escapeHtml(user.rank)} · Matricule ${escapeHtml(user.matricule)}</small></span>
    <span class="duty-pill duty-${escapeHtml(user.serviceStatus)}">${escapeHtml(dutyStatusLabel(user.serviceStatus))}</span>
    ${options.controls && user.id === currentUser.id ? renderStatusChoices(user) : ""}
  </article>`).join("")}</div>`;
}

function renderStatusChoices(user) {
  return `<div class="dispatch-person-actions">${[
    ["awaiting", "En attente"],
    ["station", "Au poste"],
    ["operation1", "Opération 1"],
    ["operation2", "Opération 2"],
  ].map(([status, label]) => `<button type="button" class="status-choice ${user.serviceStatus === status ? "selected" : ""}" data-action="set-duty-status" data-status="${status}">${label}</button>`).join("")}</div>`;
}

function renderDispatchPage() {
  const roster = state.users.filter((user) => user.status === "active");
  const onDuty = roster.filter((user) => user.serviceStatus !== "off");
  const waiting = roster.filter((user) => user.serviceStatus === "awaiting");
  const patrolCount = roster.filter((user) => user.serviceStatus === "patrol").length;
  const ownStatus = currentUser.serviceStatus || "off";
  const sortedByRank = (users) => users.slice().sort((a, b) => rankPosition(b.rank) - rankPosition(a.rank) || a.matricule - b.matricule);
  return `${pageHeading("Dispatch", "Suivez les effectifs en service et organisez les patrouilles.", "CENTRALE OPÉRATIONNELLE")}
    <div class="dispatch-metrics">
      <article><span>PRÉSENTS</span><strong>${onDuty.length}</strong><small>Officiers en service</small></article>
      <article><span>EN ATTENTE DE DISPATCH</span><strong>${waiting.length}</strong><small>Disponibles pour une patrouille</small></article>
      <article><span>EN PATROUILLE</span><strong>${patrolCount}</strong><small>Officiers affectés à une patrouille</small></article>
    </div>
    <section class="panel shift-panel">
      <div class="panel-header"><div><h2>Mon service</h2><p>Matricule ${escapeHtml(currentUser.matricule)} · ${escapeHtml(dutyStatusLabel(ownStatus))}</p></div>
      ${ownStatus === "off" ? `<button class="module-button" type="button" data-action="clock-in">Prendre mon service</button>` : `<button class="module-button module-button-danger" type="button" data-action="clock-out">Fin de service</button>`}</div>
      ${ownStatus !== "off" && ownStatus !== "patrol" ? `<div class="shift-status-choices"><span>Ma position :</span>${renderStatusChoices(currentUser)}</div>` : ""}
      ${ownStatus === "patrol" ? `<p class="shift-patrol-note">Vous êtes actuellement affecté(e) à une patrouille. La fin de service vous en retirera automatiquement.</p>` : ""}
    </section>
    ${ownStatus !== "off" ? `<section class="panel patrol-create-panel">
      <div class="panel-header"><div><h2>Créer une patrouille</h2><p>Les agents sélectionnés doivent être en service et en attente de dispatch.</p></div></div>
      ${waiting.length ? `<form id="patrol-form" class="patrol-form">
        <div class="module-field"><label for="patrol-type">Type de patrouille</label><select id="patrol-type" name="type" required><option value="Lincoln">Lincoln</option><option value="Adam">Adam</option><option value="Tango">Tango</option><option value="X-ray">X-ray</option></select></div>
        <fieldset class="patrol-crew"><legend>Choisir les agents à engager</legend>${sortedByRank(waiting).map((user) => `<label><input type="checkbox" name="memberIds" value="${escapeHtml(user.id)}" /> <span class="matricule-badge">${escapeHtml(user.matricule)}</span> ${escapeHtml(user.name)} <small>${escapeHtml(user.rank)}</small></label>`).join("")}</fieldset>
        <button class="module-button" type="submit">Créer et affecter la patrouille</button>
      </form>` : `<p class="approval-empty">Aucun officier n’est actuellement en attente de dispatch.</p>`}
    </section>` : ""}
    <section class="panel dispatch-section"><div class="panel-header"><div><h2>En attente de dispatch</h2><p>Effectifs disponibles avant leur affectation.</p></div></div>${renderOfficerList(sortedByRank(waiting), { controls: true })}</section>
    <div class="dispatch-groups">
      ${[
        ["station", "Au poste"],
        ["operation1", "Opération 1"],
        ["operation2", "Opération 2"],
      ].map(([status, label]) => `<section class="panel dispatch-section"><div class="panel-header"><div><h2>${label}</h2><p>Officiers affectés à cette position.</p></div></div>${renderOfficerList(sortedByRank(roster.filter((user) => user.serviceStatus === status)), { controls: true })}</section>`).join("")}
    </div>
    <section class="panel dispatch-section patrols-section"><div class="panel-header"><div><h2>En patrouille</h2><p>Type, matricule du gradé le plus haut et équipage.</p></div></div>${renderPatrolCards()}</section>`;
}

function renderPatrolCards() {
  if (!state.patrols.length) return `<p class="approval-empty">Aucune patrouille active.</p>`;
  return `<div class="patrol-list">${state.patrols.map((patrol) => {
    const members = patrol.memberIds.map((id) => state.users.find((user) => user.id === id)).filter(Boolean);
    const leader = members.slice().sort((a, b) => rankPosition(b.rank) - rankPosition(a.rank) || a.matricule - b.matricule)[0];
    return `<article class="patrol-card"><header><div><span class="patrol-type">${escapeHtml(patrol.type)}</span><h3>${escapeHtml(patrol.type)}-${escapeHtml(leader?.matricule ?? patrol.leaderMatricule)}</h3></div>${isAdmin(currentUser) || patrol.createdBy === currentUser.id ? `<button class="module-delete" type="button" data-action="close-patrol" data-id="${escapeHtml(patrol.id)}">Clôturer</button>` : ""}</header>
      <p class="patrol-leader">Chef de patrouille : <strong>${leader ? escapeHtml(leader.name) : "Non assigné"}</strong> · Matricule ${leader ? escapeHtml(leader.matricule) : escapeHtml(patrol.leaderMatricule)}</p>
      <div class="patrol-members">${members.map((user) => `<span><b>${escapeHtml(user.matricule)}</b> ${escapeHtml(user.name)} <small>${escapeHtml(user.rank)}</small></span>`).join("") || `<span>Équipage vide</span>`}</div>
    </article>`;
  }).join("")}</div>`;
}

function renderAdministrationPage() {
  const users = state.users.filter((user) => user.status === "active").slice().sort((a, b) => rankPosition(b.rank) - rankPosition(a.rank) || a.matricule - b.matricule);
  return `${pageHeading("Administration", "Gérez les identités, les grades et les matricules des agents.", "RÉSERVÉ AUX CAPITAINES ET COMMANDANTS")}
    ${renderApprovals()}
    <section class="panel personnel-admin">
      <div class="panel-header"><div><h2>Gestion des effectifs</h2><p>Modifier le nom, l’adresse fictive, le grade ou le matricule de chaque compte.</p></div></div>
      <div class="personnel-admin-list">${users.map((user) => `<form class="personnel-admin-row" data-user-form="${escapeHtml(user.id)}">
        <div class="admin-user-identity"><span class="matricule-badge">${escapeHtml(user.matricule)}</span><span><strong>${escapeHtml(user.name)}</strong><small>${escapeHtml(dutyStatusLabel(user.serviceStatus || "off"))}</small></span></div>
        <div class="module-field"><label for="admin-name-${escapeHtml(user.id)}">Nom et prénom</label><input id="admin-name-${escapeHtml(user.id)}" name="name" value="${escapeHtml(user.name)}" maxlength="80" required /></div>
        <div class="module-field"><label for="admin-email-${escapeHtml(user.id)}">Adresse e-mail</label><input id="admin-email-${escapeHtml(user.id)}" name="email" type="email" value="${escapeHtml(user.email)}" maxlength="120" required /></div>
        <div class="module-field"><label for="admin-grade-${escapeHtml(user.id)}">Grade</label><select id="admin-grade-${escapeHtml(user.id)}" name="rank">${ALL_RANKS.map((rank) => `<option value="${escapeHtml(rank)}" ${rank === user.rank ? "selected" : ""}>${escapeHtml(rank)}</option>`).join("")}</select></div>
        <div class="module-field"><label for="admin-matricule-${escapeHtml(user.id)}">Matricule</label><input id="admin-matricule-${escapeHtml(user.id)}" name="matricule" type="number" min="1" max="99" value="${escapeHtml(user.matricule)}" required /></div>
        <button class="module-button" type="submit">Enregistrer</button>
      </form>`).join("") || `<p class="approval-empty">Aucun effectif enregistré.</p>`}</div>
    </section>`;
}

let citizenQuery = "";
let citizenEditingId = null;
let selectedStationId = POLICE_STATIONS[0].id;
let mapZoom = 1;

function renderCitizenForm(citizen) {
  const permits = citizen?.permits || {};
  const birthDateMax = localDateKey(new Date());
  return `<form id="citizen-form" class="module-form">
    <h2>${citizen ? "Modifier le recensement" : "Recenser une personne"}</h2>
    <p class="citizen-privacy-note">Saisissez uniquement des informations fictives pour votre environnement de jeu. Les fiches sont sauvegardées dans le stockage local de ce navigateur.</p>
    <div class="module-form-grid">
      <div class="module-field"><label for="citizen-name">Nom et prénom</label><input id="citizen-name" name="fullName" value="${escapeHtml(citizen?.fullName || "")}" maxlength="100" autocomplete="off" required /></div>
      <div class="module-field"><label for="citizen-birth-date">Date de naissance</label><input id="citizen-birth-date" name="birthDate" type="date" max="${birthDateMax}" value="${escapeHtml(citizen?.birthDate || "")}" required /></div>
      <div class="module-field"><label for="citizen-phone">Numéro de téléphone</label><input id="citizen-phone" name="phone" type="tel" value="${escapeHtml(citizen?.phone || "")}" maxlength="30" autocomplete="off" required /></div>
      <div class="module-field"><label for="citizen-job">Métier</label><input id="citizen-job" name="job" value="${escapeHtml(citizen?.job || "")}" maxlength="80" autocomplete="off" required /></div>
      <div class="module-field"><label for="citizen-gender">Genre</label><select id="citizen-gender" name="gender" required>
        ${["Masculin", "Féminin", "Autre", "Non renseigné"].map((gender) => `<option value="${gender}" ${citizen?.gender === gender ? "selected" : ""}>${gender}</option>`).join("")}
      </select></div>
      <div class="module-field"><label for="citizen-location">Lieu de recensement</label><select id="citizen-location" name="censusLocation" required>
        ${CENSUS_LOCATIONS.map((location) => `<option value="${escapeHtml(location)}" ${citizen?.censusLocation === location ? "selected" : ""}>${escapeHtml(location)}</option>`).join("")}
      </select></div>
      <fieldset class="citizen-permit-field module-field-wide"><legend>Permis et autorisations</legend>
        ${[
          ["car", "Permis voiture"],
          ["motorcycle", "Permis moto"],
          ["heavyVehicle", "Permis poids lourds"],
          ["ppa", "PPA"],
          ["hunting", "Permis de chasse"],
        ].map(([key, label]) => `<label><input type="checkbox" name="permit-${key}" ${permits[key] ? "checked" : ""} />${label}</label>`).join("")}
      </fieldset>
    </div>
    <div class="citizen-form-actions"><button class="module-button" type="submit">${citizen ? "Enregistrer les modifications" : "Enregistrer le recensement"}</button>${citizen ? `<button class="subtle-button" type="button" data-action="cancel-citizen-edit">Annuler</button>` : ""}</div>
  </form>`;
}

function canEditCitizen(citizen) {
  return isAdmin(currentUser) || citizen.createdBy === currentUser.id;
}

function renderCitizensPage() {
  const query = citizenQuery.trim().toLocaleLowerCase("fr");
  const records = state.citizens
    .filter((citizen) => [
      citizen.fullName,
      citizen.phone,
      citizen.job,
      citizen.censusLocation,
    ].some((value) => String(value || "").toLocaleLowerCase("fr").includes(query)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const editing = state.citizens.find((citizen) => citizen.id === citizenEditingId);
  return `${pageHeading("Citoyens", "Recensement des personnes et suivi des permis déclarés.", "DOSSIERS DE RECENSEMENT")}
    ${renderCitizenForm(editing)}
    <section class="panel citizen-records">
      <div class="panel-header"><div><h2>Personnes recensées</h2><p>${records.length} dossier(s)</p></div>
        <form id="citizen-search" class="citizen-search"><label class="sr-only" for="citizen-query">Rechercher un dossier citoyen</label><input id="citizen-query" name="query" type="search" value="${escapeHtml(citizenQuery)}" placeholder="Nom, téléphone, métier…" /><button class="subtle-button" type="submit">Rechercher</button></form>
      </div>
      ${records.length ? `<div class="citizen-record-list">${records.map((citizen) => {
        const creator = state.users.find((user) => user.id === citizen.createdBy);
        const permits = Object.entries(citizen.permits || {}).filter(([, enabled]) => enabled).map(([key]) => ({
          car: "Voiture",
          motorcycle: "Moto",
          heavyVehicle: "Poids lourds",
          ppa: "PPA",
          hunting: "Chasse",
        }[key]));
        return `<article class="citizen-record">
          <div class="citizen-record-main"><span class="citizen-record-avatar">${escapeHtml(initials(citizen.fullName))}</span><div><h2>${escapeHtml(citizen.fullName)}</h2><p>${escapeHtml(citizen.censusLocation)} · Recensé(e) par ${escapeHtml(creator?.name || "Agent")}</p></div>
          ${canEditCitizen(citizen) ? `<div class="citizen-record-actions"><button class="subtle-button" type="button" data-action="edit-citizen" data-id="${escapeHtml(citizen.id)}">Modifier</button><button class="module-delete" type="button" data-action="delete-citizen" data-id="${escapeHtml(citizen.id)}">Supprimer</button></div>` : ""}
          </div>
          <div class="citizen-facts"><span><strong>Né(e) le :</strong> ${escapeHtml(citizen.birthDate)}</span><span><strong>Téléphone :</strong> ${escapeHtml(citizen.phone)}</span><span><strong>Métier :</strong> ${escapeHtml(citizen.job)}</span><span><strong>Genre :</strong> ${escapeHtml(citizen.gender)}</span></div>
          <div class="citizen-permits"><strong>Permis :</strong>${permits.length ? permits.map((permit) => `<span class="permit-active">${escapeHtml(permit)}</span>`).join("") : `<span>Aucun permis déclaré</span>`}</div>
        </article>`;
      }).join("")}</div>` : `<p class="approval-empty">${query ? "Aucun dossier ne correspond à la recherche." : "Aucune personne recensée pour le moment."}</p>`}
    </section>`;
}

function renderMapPage() {
  const selected = POLICE_STATIONS.find((station) => station.id === selectedStationId) || POLICE_STATIONS[0];
  const roads = [
    "M 50 180 C 180 150, 260 195, 390 160 S 620 120, 860 160",
    "M 35 270 C 170 245, 270 295, 430 260 S 680 230, 875 260",
    "M 40 370 C 170 340, 310 390, 455 355 S 690 330, 875 365",
    "M 95 510 C 235 455, 315 500, 485 460 S 715 425, 840 455",
    "M 150 45 C 170 150, 195 215, 205 330 S 220 450, 250 555",
    "M 330 35 C 350 140, 370 210, 365 325 S 380 450, 410 555",
    "M 510 35 C 485 145, 490 230, 520 330 S 560 460, 555 555",
    "M 690 45 C 650 150, 670 245, 705 335 S 740 455, 720 540",
    "M 825 60 C 780 165, 800 260, 825 350 S 830 465, 800 535",
  ];
  return `${pageHeading("Carte des postes", "Repérez les postes de police sur un schéma interactif de la ville.", "CARTE SCHÉMATIQUE — NON À L’ÉCHELLE")}
    <div class="map-page-layout">
      <section class="panel interactive-map-panel">
        <div class="interactive-map-toolbar"><span><i class="live-dot"></i> ${POLICE_STATIONS.length} postes indiqués</span><div class="map-zoom-controls"><button type="button" data-action="map-zoom-out" aria-label="Dézoomer">−</button><button type="button" data-action="map-zoom-reset" aria-label="Réinitialiser le zoom">↺</button><button type="button" data-action="map-zoom-in" aria-label="Zoomer">+</button></div></div>
        <div class="map-canvas interactive-map-canvas">
          <svg class="city-map" viewBox="0 0 900 600" role="img" aria-label="Schéma de la ville avec les postes de police" style="transform:scale(${mapZoom})">
            <rect width="900" height="600" fill="#e8eee8" />
            <path class="city-water" d="M0 0H98C82 65 130 102 98 157S128 237 79 286 116 375 69 432 106 522 46 600H0Z" />
            <path class="city-water" d="M0 545C175 510 282 542 412 515S672 510 900 545V600H0Z" />
            <g class="city-roads city-minor-roads">${roads.map((road) => `<path d="${road}" />`).join("")}</g>
            <g class="city-roads city-crossroads">
              <path d="M100 90 820 500M80 470 790 95M270 65 650 525M90 210 800 410M425 60 290 525M600 70 385 535" />
            </g>
            <path class="city-highway" d="M105 435C270 390 400 430 535 385S750 340 845 375" />
            <g class="city-districts">
              <text x="275" y="115">VINEWOOD</text><text x="510" y="225">EAST LS</text>
              <text x="390" y="330">MISSION ROW</text><text x="135" y="400">VESPUCCI</text>
              <text x="300" y="510">DAVIS</text><text x="635" y="300">GRAND SENORA</text>
              <text x="735" y="115">PALETO BAY</text>
            </g>
            <g class="station-markers">
              ${POLICE_STATIONS.map((station, index) => `<g class="station-marker ${selected.id === station.id ? "selected" : ""}" transform="translate(${station.x} ${station.y})" role="button" tabindex="0" aria-label="${escapeHtml(station.name)}, ${escapeHtml(station.district)}" data-action="select-station" data-id="${escapeHtml(station.id)}">
                <circle class="station-marker-halo" r="20" /><circle class="station-marker-dot" r="12" /><text x="0" y="4">${index + 1}</text>
              </g>`).join("")}
            </g>
          </svg>
          <div class="map-attribution">SCHÉMA URBAIN ORIGINAL · NON À L’ÉCHELLE</div>
        </div>
        <div class="interactive-map-legend"><span><i class="station-legend-dot"></i> Poste de police</span><span><i class="road-legend-line"></i> Axe routier schématique</span></div>
      </section>
      <aside class="panel station-detail">
        <div class="panel-header"><div><h2>Poste sélectionné</h2><p>Détails du point de service</p></div></div>
        <div class="station-detail-body"><span class="station-detail-number">${POLICE_STATIONS.indexOf(selected) + 1}</span><p class="module-eyebrow">${escapeHtml(selected.district)}</p><h2>${escapeHtml(selected.name)}</h2><p>${escapeHtml(selected.address)}</p><span class="station-open"><i class="live-dot"></i> Poste référencé</span></div>
        <div class="station-list">${POLICE_STATIONS.map((station, index) => `<button type="button" class="station-list-item ${station.id === selected.id ? "active" : ""}" data-action="select-station" data-id="${escapeHtml(station.id)}"><span>${index + 1}</span><strong>${escapeHtml(station.name)}</strong><small>${escapeHtml(station.district)}</small></button>`).join("")}</div>
      </aside>
    </div>`;
}

function renderApprovals() {
  const requests = state.requests;
  return `
    <section id="requests-section" class="panel approvals-panel">
      <div class="panel-header"><div><h2>Demandes d’accès</h2><p>Validation réservée aux Capitaines et Commandants</p></div><span class="request-count">${requests.length} en attente</span></div>
      ${requests.length ? `<div class="approval-list">${requests.map((request) => `
        <article class="approval-request">
          <div class="approval-person"><span class="matricule-badge">${escapeHtml(request.matricule)}</span><span><strong>${escapeHtml(request.name)}</strong><small>${escapeHtml(request.email)} · Mat. ${escapeHtml(request.matricule)}</small></span></div>
          <label class="sr-only" for="grade-${escapeHtml(request.id)}">Grade à attribuer à ${escapeHtml(request.name)}</label>
          <select id="grade-${escapeHtml(request.id)}" data-grade-for="${escapeHtml(request.id)}">${ALL_RANKS.map((rank) => `<option value="${escapeHtml(rank)}" ${request.rank === rank ? "selected" : ""}>${escapeHtml(rank)}</option>`).join("")}</select>
          <label class="sr-only" for="matricule-${escapeHtml(request.id)}">Matricule de ${escapeHtml(request.name)}</label>
          <input id="matricule-${escapeHtml(request.id)}" class="approval-matricule" type="number" min="1" max="99" value="${escapeHtml(request.matricule)}" data-matricule-for="${escapeHtml(request.id)}" aria-label="Matricule de ${escapeHtml(request.name)}" />
          <div class="approval-actions"><button type="button" data-action="approve" data-id="${escapeHtml(request.id)}">Approuver</button><button class="reject-request" type="button" data-action="reject" data-id="${escapeHtml(request.id)}">Refuser</button></div>
        </article>`).join("")}</div>` : `<p class="approval-empty">Aucune demande en attente.</p>`}
    </section>`;
}

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();
}

function commitState(mutator, notice = "", page = activePage) {
  return persistStateChange(mutator, notice, page);
}

async function persistStateChange(mutator, notice, page) {
  if (saveInProgress) {
    showToast("Une sauvegarde est déjà en cours. Réessayez dans un instant.");
    return false;
  }

  const previous = JSON.stringify(state);
  const currentUserId = currentUser?.id;
  saveInProgress = true;
  try {
    mutator();
    persistLocalState();
    currentUser = state.users.find((user) => user.id === currentUserId) || null;
    renderDashboard(notice, page);
    return true;
  } catch (error) {
    state = JSON.parse(previous);
    currentUser = state.users.find((user) => user.id === currentUserId) || null;
    console.error("Échec de sauvegarde locale de la centrale :", error);
    renderDashboard("", page);
    showToast(error.message || "La modification n’a pas pu être enregistrée dans ce navigateur.");
    return false;
  } finally {
    saveInProgress = false;
  }
}

function refreshPatrolLeader(patrol) {
  const members = patrol.memberIds
    .map((id) => state.users.find((user) => user.id === id))
    .filter((user) => user && user.serviceStatus === "patrol");
  if (!members.length) return false;
  members.sort((a, b) => rankPosition(b.rank) - rankPosition(a.rank) || a.matricule - b.matricule);
  patrol.leaderId = members[0].id;
  patrol.leaderMatricule = members[0].matricule;
  return true;
}

function removeOfficerFromPatrol(userId) {
  for (let index = state.patrols.length - 1; index >= 0; index -= 1) {
    const patrol = state.patrols[index];
    if (!patrol.memberIds.includes(userId)) continue;
    patrol.memberIds = patrol.memberIds.filter((id) => id !== userId);
    if (!refreshPatrolLeader(patrol)) state.patrols.splice(index, 1);
  }
}

async function initialize() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    state = normalizeState(stored ? JSON.parse(stored) : emptyState());
    if (stored && JSON.stringify(state) !== stored) persistLocalState();
    if (!state.users.some(isAdmin)) {
      renderSetup();
      return;
    }
    renderLogin();
  } catch (error) {
    console.error("Impossible d’initialiser la centrale :", error);
    app.innerHTML = `<section class="startup-error"><h1>La centrale locale n’a pas pu démarrer</h1><p>${escapeHtml(error.message)}</p><button class="portal-secondary" type="button" data-action="retry">Réessayer</button></section>`;
  }
}

app.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);

  if (form.id === "setup-form") {
    const captainEmail = String(data.get("captainEmail")).trim().toLowerCase();
    const commanderEmail = String(data.get("commanderEmail")).trim().toLowerCase();
    const captainMatricule = Number(data.get("captainMatricule"));
    const commanderMatricule = Number(data.get("commanderMatricule"));
    const captainPassword = String(data.get("captainPassword"));
    const commanderPassword = String(data.get("commanderPassword"));
    if (captainPassword.length < 8 || commanderPassword.length < 8) {
      renderSetup("Chaque mot de passe doit contenir au moins 8 caractères.");
      return;
    }
    if (captainEmail === commanderEmail || captainMatricule === commanderMatricule ||
        state.users.some((user) => [captainEmail, commanderEmail].includes(user.email)) ||
        state.requests.some((request) => [captainEmail, commanderEmail].includes(request.email)) ||
        !isMatriculeAvailable(captainMatricule) || !isMatriculeAvailable(commanderMatricule)) {
      renderSetup("Les deux adresses e-mail et matricules doivent être uniques et disponibles.");
      return;
    }
    const previous = JSON.stringify(state);
    try {
      const [captainCredentials, commanderCredentials] = await Promise.all([
        createPasswordCredentials(captainPassword),
        createPasswordCredentials(commanderPassword),
      ]);
      const now = new Date().toISOString();
      state.users.push(
        {
          id: crypto.randomUUID(),
          name: "Capitaine",
          email: captainEmail,
          rank: "Capitaine",
          matricule: captainMatricule,
          status: "active",
          serviceStatus: "off",
          patrolId: null,
          createdAt: now,
          ...captainCredentials,
        },
        {
          id: crypto.randomUUID(),
          name: "Commandant",
          email: commanderEmail,
          rank: "Commandant",
          matricule: commanderMatricule,
          status: "active",
          serviceStatus: "off",
          patrolId: null,
          createdAt: now,
          ...commanderCredentials,
        },
      );
      persistLocalState();
      renderLogin("Les comptes administrateurs ont été créés. Vous pouvez vous connecter.");
    } catch (error) {
      state = JSON.parse(previous);
      renderSetup(error.message || "La configuration initiale a échoué.");
    }
    return;
  }

  if (form.id === "login-form") {
    const email = String(data.get("email")).trim().toLowerCase();
    const password = String(data.get("password"));
    try {
      const user = state.users.find((entry) => entry.email === email);
      const request = state.requests.find((entry) => entry.email === email);
      const account = user || request;
      if (!account || !(await verifyPassword(password, account))) {
        renderLogin("Adresse e-mail ou mot de passe incorrect.", email);
        return;
      }
      if (!user) {
        renderLogin("Votre demande est en attente d’approbation par un Capitaine ou un Commandant.", email);
        return;
      }
      persistLocalState();
      currentUser = user;
      renderDashboard();
    } catch (error) {
      console.error("Échec de connexion :", error);
      renderLogin(error.message || "La connexion locale a échoué.", email);
    }
  }

  if (form.id === "request-form") {
    const name = String(data.get("name")).trim();
    const email = String(data.get("email")).trim().toLowerCase();
    const password = String(data.get("password"));
    const rank = String(data.get("rank"));
    const matricule = Number(data.get("matricule"));
    if (!OFFICER_RANKS.includes(rank)) {
      showToast("Veuillez sélectionner un grade officier valide.");
      return;
    }
    if (password.length < 8 || !name || !isMatriculeAvailable(matricule) ||
        state.users.some((user) => user.email === email) ||
        state.requests.some((request) => request.email === email)) {
      renderRequest("Vérifiez les informations : le matricule et l’adresse e-mail doivent être disponibles.", email);
      return;
    }
    const previous = JSON.stringify(state);
    try {
      state.requests.push({
        id: crypto.randomUUID(),
        name,
        email,
        rank,
        matricule,
        status: "pending",
        createdAt: new Date().toISOString(),
        ...await createPasswordCredentials(password),
      });
      persistLocalState();
      renderLogin("Votre demande a été envoyée. Vous pourrez vous connecter après son approbation.", email);
    } catch (error) {
      state = JSON.parse(previous);
      console.error("Échec de la demande d’accès :", error);
      renderRequest(error.message || "La demande n’a pas pu être envoyée. Réessayez.", email);
    }
  }

  if (form.id === "citizen-search") {
    citizenQuery = String(data.get("query") || "");
    renderDashboard("", "citizens");
    return;
  }

  if (form.id === "citizen-form") {
    const fullName = String(data.get("fullName")).trim();
    const birthDate = String(data.get("birthDate"));
    const phone = String(data.get("phone")).trim();
    const job = String(data.get("job")).trim();
    const gender = String(data.get("gender"));
    const censusLocation = String(data.get("censusLocation"));
    const existing = state.citizens.find((citizen) => citizen.id === citizenEditingId);
    if (existing && !canEditCitizen(existing)) {
      showToast("Vous ne pouvez modifier que vos propres dossiers.");
      return;
    }
    if (!fullName || !phone || !job || !CENSUS_LOCATIONS.includes(censusLocation)) {
      showToast("Complétez les informations obligatoires du recensement.");
      return;
    }
    if (!birthDate || birthDate > localDateKey(new Date())) {
      showToast("La date de naissance doit être une date passée ou celle du jour.");
      return;
    }
    if (!["Masculin", "Féminin", "Autre", "Non renseigné"].includes(gender)) {
      showToast("Choisissez une valeur valide pour le genre.");
      return;
    }
    const record = {
      id: existing?.id || crypto.randomUUID(),
      fullName,
      birthDate,
      phone,
      job,
      gender,
      censusLocation,
      permits: {
        car: data.has("permit-car"),
        motorcycle: data.has("permit-motorcycle"),
        heavyVehicle: data.has("permit-heavyVehicle"),
        ppa: data.has("permit-ppa"),
        hunting: data.has("permit-hunting"),
      },
      createdBy: existing?.createdBy || currentUser.id,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const saved = await commitState(() => {
      if (existing) {
        state.citizens = state.citizens.map((citizen) => citizen.id === existing.id ? record : citizen);
      } else {
        state.citizens.push(record);
      }
    }, "", "citizens");
    if (saved) {
      citizenEditingId = null;
      renderDashboard(existing ? "Recensement modifié." : "Recensement enregistré.", "citizens");
    }
    return;
  }

  if (form.id === "division-form") {
    if (!isAdmin(currentUser)) return;
    const name = String(data.get("name")).trim();
    const specialtyNames = [...new Set(String(data.get("specialties"))
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean))];
    if (!name) {
      showToast("Donnez un nom à la division.");
      return;
    }
    if (!specialtyNames.length) {
      showToast("Ajoutez au moins une spécialité à cette division.");
      return;
    }
    if (state.divisions.some((division) => division.name.toLowerCase() === name.toLowerCase())) {
      showToast("Cette division existe déjà.");
      return;
    }
    commitState(() => {
      state.divisions.push({
        id: crypto.randomUUID(),
        name,
        specialties: specialtyNames.map((specialtyName) => ({
          id: crypto.randomUUID(),
          name: specialtyName,
        })),
      });
    }, "Division créée.", "divisions");
  }

  if (form.matches(".specialty-form")) {
    if (!isAdmin(currentUser)) return;
    const division = state.divisions.find((item) => item.id === form.dataset.divisionId);
    const name = String(data.get("name")).trim();
    if (!division) {
      showToast("Cette division n’existe plus.");
      return;
    }
    if (!name) {
      showToast("Donnez un nom à la spécialité.");
      return;
    }
    if (division.specialties.some((specialty) => specialty.name.toLowerCase() === name.toLowerCase())) {
      showToast("Cette spécialité existe déjà dans la division.");
      return;
    }
    commitState(() => {
      division.specialties.push({ id: crypto.randomUUID(), name });
    }, "Spécialité ajoutée.", "divisions");
  }

  if (form.id === "event-form") {
    if (!isAdmin(currentUser)) return;
    const date = String(data.get("date"));
    const title = String(data.get("title")).trim();
    const allowedDates = Array.from({ length: 14 }, (_, index) => localDateKey(dateOffset(new Date(), index)));
    const specialtyIds = [...new Set(data.getAll("specialtyIds").map(String))];
    const knownIds = new Set(specialtiesList().map((specialty) => specialty.id));
    if (!allowedDates.includes(date)) {
      showToast("La date doit se situer dans les 14 prochains jours.");
      return;
    }
    if (!title) {
      showToast("Donnez un nom à l’événement.");
      return;
    }
    if (specialtyIds.some((id) => !knownIds.has(id))) {
      showToast("Une spécialité sélectionnée n’est plus disponible.");
      return;
    }
    commitState(() => {
      state.events.push({
        id: crypto.randomUUID(),
        title,
        date,
        time: String(data.get("time") || ""),
        description: String(data.get("description") || "").trim(),
        specialtyIds,
        createdBy: currentUser.id,
        createdAt: new Date().toISOString(),
      });
    }, "Événement ajouté au planning.", "schedule");
  }

  if (form.id === "patrol-form") {
    const patrolType = String(data.get("type"));
    const memberIds = [...new Set(data.getAll("memberIds").map(String))];
    const selected = memberIds.map((id) => state.users.find((user) => user.id === id));
    if (currentUser.serviceStatus === "off") {
      showToast("Prenez votre service avant de créer une patrouille.");
      return;
    }
    if (!["Lincoln", "Adam", "Tango", "X-ray"].includes(patrolType)) {
      showToast("Choisissez un type de patrouille valide.");
      return;
    }
    if (!selected.length || selected.some((user) => !user || user.serviceStatus !== "awaiting")) {
      showToast("Sélectionnez au moins un officier en attente de dispatch.");
      return;
    }
    selected.sort((a, b) => rankPosition(b.rank) - rankPosition(a.rank) || a.matricule - b.matricule);
    const leader = selected[0];
    const patrolId = crypto.randomUUID();
    commitState(() => {
      state.patrols.push({
        id: patrolId,
        type: patrolType,
        leaderId: leader.id,
        leaderMatricule: leader.matricule,
        memberIds,
        createdBy: currentUser.id,
        createdAt: new Date().toISOString(),
      });
      selected.forEach((user) => {
        user.serviceStatus = "patrol";
        user.patrolId = patrolId;
      });
    }, `${patrolType}-${leader.matricule} créée et affectée.`, "dispatch");
  }

  if (form.dataset.userForm) {
    if (!isAdmin(currentUser)) return;
    const user = state.users.find((item) => item.id === form.dataset.userForm);
    const name = String(data.get("name")).trim();
    const email = String(data.get("email")).trim().toLowerCase();
    const rank = String(data.get("rank"));
    const matricule = Number(data.get("matricule"));
    if (!user || !ALL_RANKS.includes(rank)) {
      showToast("Compte ou grade invalide.");
      return;
    }
    if (!name) {
      showToast("Le nom et le prénom de l’agent sont obligatoires.");
      return;
    }
    if (
      state.users.some((item) => item.id !== user.id && item.email === email) ||
      state.requests.some((request) => request.email === email)
    ) {
      showToast("Cette adresse e-mail est déjà utilisée.");
      return;
    }
    if (!isMatriculeAvailable(matricule, user.id)) {
      showToast("Le matricule doit être unique et compris entre 1 et 99.");
      return;
    }
    if (
      isAdmin(user) &&
      !ADMIN_RANKS.includes(rank) &&
      !state.users.some((item) => item.id !== user.id && item.status === "active" && isAdmin(item))
    ) {
      showToast("Il faut conserver au moins un compte Capitaine ou Commandant administrateur.");
      return;
    }
    commitState(() => {
      user.name = name;
      user.email = email;
      user.rank = rank;
      user.matricule = matricule;
      for (const patrol of state.patrols) {
        if (patrol.memberIds.includes(user.id)) refreshPatrolLeader(patrol);
      }
    }, `${name} : fiche agent mise à jour.`, "administration");
  }
});

app.addEventListener("click", async (event) => {
  const pageButton = event.target.closest("[data-page]");
  if (pageButton) {
    renderDashboard("", pageButton.dataset.page);
    return;
  }

  const button = event.target.closest("[data-action]");
  if (!button) return;

  const action = button.dataset.action;
  if (action === "request") renderRequest();
  if (action === "login") renderLogin();
  if (action === "toggle-menu") document.querySelector(".sidebar")?.classList.toggle("open");
  if (action === "logout") {
    currentUser = null;
    citizenEditingId = null;
    renderLogin("Vous avez été déconnecté.");
    return;
  }
  if (action === "retry") {
    await initialize();
    return;
  }
  if (action === "clock-in") {
    const user = state.users.find((item) => item.id === currentUser.id);
    if (!user || user.serviceStatus !== "off") return;
    commitState(() => {
      user.serviceStatus = "awaiting";
      user.serviceStartedAt = new Date().toISOString();
    }, "Service commencé. Vous êtes en attente de dispatch.", "dispatch");
  }
  if (action === "clock-out") {
    const user = state.users.find((item) => item.id === currentUser.id);
    if (!user || user.serviceStatus === "off") return;
    commitState(() => {
      removeOfficerFromPatrol(user.id);
      user.serviceStatus = "off";
      user.patrolId = null;
      user.serviceEndedAt = new Date().toISOString();
    }, "Fin de service enregistrée.", "dispatch");
  }
  if (action === "set-duty-status") {
    const user = state.users.find((item) => item.id === currentUser.id);
    const status = button.dataset.status;
    if (!user || user.serviceStatus === "off" || user.serviceStatus === "patrol") {
      showToast("Cette position ne peut pas être modifiée actuellement.");
      return;
    }
    if (!["awaiting", "station", "operation1", "operation2"].includes(status)) {
      showToast("Position de service invalide.");
      return;
    }
    commitState(() => {
      user.serviceStatus = status;
    }, `Position mise à jour : ${dutyStatusLabel(status)}.`, "dispatch");
  }
  if (action === "select-station") {
    if (!POLICE_STATIONS.some((station) => station.id === button.dataset.id)) return;
    selectedStationId = button.dataset.id;
    renderDashboard("", "map");
  }
  if (action === "map-zoom-in") {
    mapZoom = Math.min(1.8, Number((mapZoom + 0.2).toFixed(1)));
    renderDashboard("", "map");
  }
  if (action === "map-zoom-out") {
    mapZoom = Math.max(0.8, Number((mapZoom - 0.2).toFixed(1)));
    renderDashboard("", "map");
  }
  if (action === "map-zoom-reset") {
    mapZoom = 1;
    renderDashboard("", "map");
  }
  if (action === "edit-citizen") {
    const citizen = state.citizens.find((item) => item.id === button.dataset.id);
    if (!citizen || !canEditCitizen(citizen)) {
      showToast("Vous ne pouvez modifier que vos propres dossiers.");
      return;
    }
    citizenEditingId = citizen.id;
    renderDashboard("", "citizens");
  }
  if (action === "cancel-citizen-edit") {
    citizenEditingId = null;
    renderDashboard("", "citizens");
  }
  if (action === "delete-citizen") {
    const citizen = state.citizens.find((item) => item.id === button.dataset.id);
    if (!citizen || !canEditCitizen(citizen)) {
      showToast("Vous ne pouvez supprimer que vos propres dossiers.");
      return;
    }
    if (!window.confirm(`Supprimer le dossier de ${citizen.fullName} ?`)) return;
    commitState(() => {
      state.citizens = state.citizens.filter((item) => item.id !== citizen.id);
      if (citizenEditingId === citizen.id) citizenEditingId = null;
    }, "Dossier citoyen supprimé.", "citizens");
  }
  if (action === "approve" || action === "reject") {
    if (!currentUser || !isAdmin(currentUser)) {
      renderLogin("Action réservée à l’administration.");
      return;
    }
    const requestIndex = state.requests.findIndex((request) => request.id === button.dataset.id);
    if (requestIndex < 0) {
      renderDashboard("Cette demande n’est plus disponible.");
      return;
    }
    if (action === "approve") {
      const request = state.requests[requestIndex];
      const grade = document.querySelector(`[data-grade-for="${CSS.escape(request.id)}"]`)?.value;
      const matricule = Number(document.querySelector(`[data-matricule-for="${CSS.escape(request.id)}"]`)?.value);
      if (!ALL_RANKS.includes(grade) || !isMatriculeAvailable(matricule, null, request.id)) {
        showToast("Choisissez un grade valide et un matricule unique entre 1 et 99.");
        return;
      }
    }
    const request = state.requests[requestIndex];
    const grade = document.querySelector(`[data-grade-for="${CSS.escape(request.id)}"]`)?.value;
    const matricule = Number(document.querySelector(`[data-matricule-for="${CSS.escape(request.id)}"]`)?.value);
    commitState(() => {
      state.requests.splice(requestIndex, 1);
      if (action === "approve") {
        state.users.push({
          ...request,
          rank: grade,
          matricule,
          status: "active",
          serviceStatus: "off",
          patrolId: null,
          approvedBy: currentUser.email,
          approvedAt: new Date().toISOString(),
        });
      }
    }, action === "approve" ? `${request.name} approuvé(e) comme ${grade}, matricule ${matricule}.` : `Demande de ${request.name} refusée.`, "administration");
  }
  if (action === "close-patrol") {
    const patrol = state.patrols.find((item) => item.id === button.dataset.id);
    if (!patrol || (!isAdmin(currentUser) && patrol.createdBy !== currentUser.id)) {
      showToast("Seul le créateur de la patrouille ou un administrateur peut la clôturer.");
      return;
    }
    commitState(() => {
      patrol.memberIds.forEach((id) => {
        const user = state.users.find((item) => item.id === id);
        if (user && user.serviceStatus === "patrol") {
          user.serviceStatus = "awaiting";
          user.patrolId = null;
        }
      });
      state.patrols = state.patrols.filter((item) => item.id !== patrol.id);
    }, `${patrol.type} a été clôturée.`, "dispatch");
  }
  if (action === "delete-event") {
    if (!isAdmin(currentUser)) return;
    commitState(() => {
      state.events = state.events.filter((item) => item.id !== button.dataset.id);
    }, "Événement supprimé.", "schedule");
  }
  if (action === "delete-division") {
    if (!isAdmin(currentUser)) return;
    const division = state.divisions.find((item) => item.id === button.dataset.id);
    if (!division) return;
    const specialtyIds = new Set(division.specialties.map((item) => item.id));
    commitState(() => {
      state.divisions = state.divisions.filter((item) => item.id !== division.id);
      state.events = state.events.map((item) => ({
        ...item,
        specialtyIds: (item.specialtyIds || []).filter((id) => !specialtyIds.has(id)),
      }));
    }, `Division ${division.name} supprimée.`, "divisions");
  }
  if (action === "delete-specialty") {
    if (!isAdmin(currentUser)) return;
    const division = state.divisions.find((item) => item.id === button.dataset.divisionId);
    if (!division) return;
    const specialty = division.specialties.find((item) => item.id === button.dataset.id);
    if (!specialty) return;
    commitState(() => {
      division.specialties = division.specialties.filter((item) => item.id !== specialty.id);
      state.events = state.events.map((item) => ({
        ...item,
        specialtyIds: (item.specialtyIds || []).filter((id) => id !== specialty.id),
      }));
    }, `Spécialité ${specialty.name} supprimée.`, "divisions");
  }
});

app.addEventListener("keydown", (event) => {
  const marker = event.target.closest(".station-marker");
  if (!marker || !["Enter", " "].includes(event.key)) return;
  event.preventDefault();
  selectedStationId = marker.dataset.id;
  renderDashboard("", "map");
});

initialize();
