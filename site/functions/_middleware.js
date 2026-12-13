// Accès réservé : identifiant et mot de passe (Basic), demandés par le navigateur
// comme par F-Droid / Droid-ify. Comptes acceptés :
//  - REPO_USER / REPO_PASSWORD (accès partagé « amis ») ;
//  - REPO_ACCOUNTS : comptes supplémentaires, « identifiant:motdepasse » séparés par des virgules.
// Sans aucun compte configuré, le site est ouvert.
//
// La page d'accueil et son QR code sont personnalisés : le lien d'ajout du dépôt contient
// l'identifiant et le mot de passe de la personne connectée, car F-Droid ne les demande pas.
import qrcode from "../lib/qrcode.js";
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function accounts(env) {
  const list = [];
  if (env.REPO_USER && env.REPO_PASSWORD) list.push([env.REPO_USER, env.REPO_PASSWORD]);
  for (const entry of (env.REPO_ACCOUNTS || "").split(",")) {
    const i = entry.indexOf(":");
    if (i > 0 && i < entry.trim().length - 1) list.push([entry.slice(0, i).trim(), entry.slice(i + 1).trim()]);
  }
  return list;
}

export async function onRequest({ request, env, next }) {
  const allowed = accounts(env);
  if (allowed.length === 0) return next();
  const invite = /^\/i\/([A-Za-z0-9_-]{22})(\/.*)?$/.exec(new URL(request.url).pathname);
  if (invite) return inviteRequest(request, env, allowed, invite[1], invite[2] || "");
  const header = request.headers.get("Authorization") || "";
  if (header.startsWith("Basic ")) {
    let decoded = "";
    try { decoded = atob(header.slice(6)); } catch (_) {}
    const i = decoded.indexOf(":");
    if (i > 0) {
      const u = decoded.slice(0, i), p = decoded.slice(i + 1);
      let ok = false;
      for (const [au, ap] of allowed) ok = (same(u, au) & same(p, ap)) ? true : ok;
      if (ok) return personalize(request, env, await next(), u, p);
    }
  }
  return new Response("Accès réservé.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Mes applis", charset="UTF-8"', "Content-Type": "text/plain; charset=utf-8" },
  });
}

// Lien d'ajout avec identifiants (https pour le QR code, fdroidrepos pour le bouton qui ouvre l'appli), à partir du lien générique « fdroidrepos://hôte/repo?fingerprint=… ».
function withCredentials(link, user, pass, scheme = "https") {
  const m = /^fdroidrepos:\/\/([^?]+)(\?.*)?$/.exec(link || "");
  if (!m) return null;
  return `${scheme}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${m[1]}${m[2] || ""}`;
}

const PRIVATE = { "Cache-Control": "private, no-store" };

// Lien d'invitation : https://hôte/i/<jeton>. Le jeton dérive de l'identifiant et du mot de passe :
// il donne le même accès que le lien avec identifiants, mais s'ouvre dans n'importe quel navigateur
// (appareil photo, messagerie) sans fenêtre de mot de passe, et change si le mot de passe change.
async function inviteToken(user, pass) {
  const data = new TextEncoder().encode(`mes-applis-invite:${user}:${pass}`);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 22);
}

async function addUrl(request, env) {
  const page = await env.ASSETS.fetch(new URL("/", request.url));
  const html = page.ok ? await page.text() : "";
  return (/data-add-url="([^"]+)"/.exec(html) || [])[1] || null;
}

async function readIndex(request, env) {
  const res = await env.ASSETS.fetch(new URL("/repo/index-v2.json", request.url));
  return res.ok ? res.json() : null;
}

const pickName = (m, id) => (m && (m["fr-FR"] ?? m["fr"] ?? m["en-US"] ?? Object.values(m)[0])) || id;

// Noms des applis du dépôt, pour la page d'invitation.
async function appNames(request, env) {
  const index = await readIndex(request, env);
  return Object.entries(index?.packages || {}).map(([id, p]) => pickName(p.metadata?.name, id));
}

// Dernière APK d'une appli : celle de INVITE_PACKAGE (variable d'environnement) si elle existe,
// sinon la première appli du dépôt.
async function latestApk(request, env) {
  const index = await readIndex(request, env);
  if (!index) return null;
  const packages = index.packages || {};
  const p = packages[env.INVITE_PACKAGE] || Object.values(packages)[0];
  const v = Object.values(p?.versions || {}).sort((a, b) => b.manifest.versionCode - a.manifest.versionCode)[0];
  return v ? { path: "/repo" + v.file.name, name: v.file.name.split("/").pop(), version: v.manifest.versionName } : null;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function inviteRequest(request, env, allowed, token, rest) {
  let account = null;
  for (const [u, p] of allowed) if (same(await inviteToken(u, p), token)) account = account || [u, p];
  if (!account) return new Response("Lien d'invitation invalide ou expiré.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", ...PRIVATE } });
  const [user, pass] = account;
  if (rest === "/app.apk") {
    const apk = await latestApk(request, env);
    if (!apk) return new Response("Aucune application.", { status: 404 });
    const file = await env.ASSETS.fetch(new URL(apk.path, request.url));
    const headers = new Headers(file.headers);
    headers.set("Content-Type", "application/vnd.android.package-archive");
    headers.set("Content-Disposition", `attachment; filename="${apk.name}"`);
    for (const [k, v] of Object.entries(PRIVATE)) headers.set(k, v);
    return new Response(file.body, { status: file.status, headers });
  }
  if (rest === "/icon.png") return env.ASSETS.fetch(new URL("/icon.png", request.url));
  if (rest !== "" && rest !== "/") return new Response("Introuvable.", { status: 404 });
  const generic = await addUrl(request, env);
  const add = withCredentials(generic, user, pass, "fdroidrepos");
  const https = withCredentials(generic, user, pass);
  const repo = generic ? "https://" + /^fdroidrepos:\/\/([^?]+)/.exec(generic)[1] : "";
  const apk = await latestApk(request, env);
  const names = await appNames(request, env);
  // F-Droid lit l'identifiant et le mot de passe dans le lien sans les décoder entièrement :
  // « : », « @ », « / », « # », « ? » ou « % » dans le mot de passe le casseraient.
  const fragile = /[:@\/#?%]/.test(pass) || /[:@\/#?%]/.test(user);
  return new Response(invitePage({ base: `/i/${token}`, user, pass, add, https, repo, apk, names, fragile, fpr: (/fingerprint=([0-9a-f]+)/.exec(generic || "") || [])[1] || "" }), {
    headers: { "Content-Type": "text/html; charset=utf-8", ...PRIVATE },
  });
}

function invitePage({ base, user, pass, add, https, repo, apk, names, fragile, fpr }) {
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Invitation · Mes applis</title><link rel="icon" href="${base}/icon.png">
<style>
:root{--bg:#E3E1DB;--card:rgba(17,17,17,.05);--ink:#111;--muted:#5f5d58;--line:rgba(17,17,17,.12);--button:#111;--button-ink:#fff;--warn:#9a3412}
@media (prefers-color-scheme:dark){:root{--bg:#09090A;--card:rgba(244,244,245,.06);--ink:#F4F4F5;--muted:#a1a1aa;--line:rgba(244,244,245,.12);--button:#F4F4F5;--button-ink:#09090A;--warn:#fdba74}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,Roboto,sans-serif}
main{max-width:640px;margin:0 auto;padding:28px 18px 56px}header{display:flex;align-items:center;gap:14px;margin-bottom:18px}
header img{width:52px;height:52px;border-radius:14px}h1{margin:0;font-size:28px;font-weight:300}h1 b{font-weight:800}
.card{background:var(--card);border-radius:24px;padding:20px;margin:14px 0}.step{font-size:13px;letter-spacing:1.2px;text-transform:uppercase;color:var(--muted);font-weight:600}
h2{margin:4px 0 6px;font-size:20px}p{margin:6px 0}.muted{color:var(--muted);font-size:14px}
.btn{display:inline-block;background:var(--button);color:var(--button-ink);text-decoration:none;font-weight:600;padding:11px 20px;border-radius:999px;margin:10px 8px 0 0;border:0;font-size:16px;cursor:pointer}
.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
.field{display:flex;gap:8px;align-items:center;margin:8px 0}.field span{width:110px;color:var(--muted);font-size:14px;flex:none}
.field code{flex:1;font:13px ui-monospace,Menlo,monospace;background:var(--card);border-radius:10px;padding:8px 10px;word-break:break-all}
.field button{background:none;border:1px solid var(--line);color:var(--ink);border-radius:999px;padding:6px 12px;cursor:pointer}
.warn{color:var(--warn);font-size:14px}details summary{cursor:pointer;font-weight:600}
</style></head><body><main>
<header><img src="${base}/icon.png" alt=""><h1>Mes <b>applis</b></h1></header>
<p>Bienvenue ! Cette page permet d’installer les applis du dépôt et de recevoir leurs mises à jour automatiquement.</p>
<p class="muted">Ce lien est personnel (accès <b>${esc(user)}</b>) : ne le partagez pas.</p>

<section class="card"><div class="step">Étape 1</div><h2>Installer F-Droid</h2>
<p>Si F-Droid (ou Droid-ify) n’est pas encore sur ce téléphone, téléchargez-le puis ouvrez le fichier. Android demandera d’autoriser l’installation depuis le navigateur : acceptez.</p>
<a class="btn ghost" href="https://f-droid.org/F-Droid.apk" rel="noopener">Télécharger F-Droid</a></section>

<section class="card"><div class="step">Étape 2</div><h2>Ajouter le dépôt</h2>
<p>Touchez le bouton ci-dessous : F-Droid s’ouvre et propose d’ajouter «&nbsp;Mes applis&nbsp;». Confirmez.</p>
${add ? `<a class="btn" href="${esc(add)}">Ajouter le dépôt dans F-Droid</a>` : ""}
${fragile ? `<p class="warn">Le mot de passe de cet accès contient un caractère spécial (: @ / # ? %) que F-Droid gère mal : demandez un mot de passe composé de lettres et de chiffres.</p>` : ""}
<details style="margin-top:14px"><summary>Le bouton ne fait rien ?</summary>
<p class="muted">Dans F-Droid : <b>Paramètres › Dépôts › +</b>, puis collez ce lien :</p>
<div class="field"><code id="link">${esc(https)}</code><button data-copy="link">Copier</button></div>
<p class="muted">Dans Droid-ify : <b>Paramètres › Dépôts › +</b>, puis remplissez :</p>
<div class="field"><span>Adresse</span><code id="repo">${esc(repo)}</code><button data-copy="repo">Copier</button></div>
<div class="field"><span>Empreinte</span><code id="fpr">${esc(fpr)}</code><button data-copy="fpr">Copier</button></div>
<div class="field"><span>Identifiant</span><code id="user">${esc(user)}</code><button data-copy="user">Copier</button></div>
<div class="field"><span>Mot de passe</span><code id="pass">${esc(pass)}</code><button data-copy="pass">Copier</button></div>
</details></section>

<section class="card"><div class="step">Étape 3</div><h2>Installer les applis</h2>
<p>Dans F-Droid, cherchez ${names.length ? names.map((n) => `<b>${esc(n)}</b>`).join(", ") : "l’appli de votre choix"} et installez-la. Les mises à jour arriveront ensuite toutes seules.</p>
${apk ? `<p class="muted">Sans F-Droid, vous pouvez aussi télécharger l’appli directement (${esc(apk.name)}, version ${esc(apk.version)}), mais elle ne se mettra pas à jour seule.</p>
<a class="btn ghost" href="${base}/app.apk">Télécharger l’appli</a>` : ""}</section>
</main>
<script>
document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
  const t = document.getElementById(b.dataset.copy).textContent;
  try { await navigator.clipboard.writeText(t); } catch (_) {
    const r = document.createRange(); r.selectNodeContents(document.getElementById(b.dataset.copy));
    getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand("copy");
  }
  b.textContent = "Copié"; setTimeout(() => (b.textContent = "Copier"), 1500);
}));
</script></body></html>`;
}

async function personalize(request, env, response, user, pass) {
  const path = new URL(request.url).pathname;
  const invite = `${new URL(request.url).origin}/i/${await inviteToken(user, pass)}`;
  if (path === "/add-repo.svg") {
    // Le QR code mène à la page d'invitation : l'appareil photo l'ouvre dans le navigateur, sans mot de passe à saisir.
    const qr = qrcode(0, "M");
    qr.addData(invite);
    qr.make();
    return new Response(qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }), {
      headers: { "Content-Type": "image/svg+xml; charset=utf-8", ...PRIVATE },
    });
  }
  if ((path === "/" || path === "/index.html") && (response.headers.get("Content-Type") || "").includes("text/html")) {
    const out = new HTMLRewriter()
      .on("a[data-add-url]", {
        element(el) {
          const link = withCredentials(el.getAttribute("data-add-url"), user, pass, "fdroidrepos");
          if (link) el.setAttribute("href", link);
        },
      })
      .on("[data-account]", { element(el) { el.setInnerContent(user); } })
      .on("a[data-invite]", { element(el) { el.setAttribute("href", invite); } })
      .on("[data-invite-text]", { element(el) { el.setInnerContent(invite); } })
      .transform(response);
    const headers = new Headers(out.headers);
    for (const [k, v] of Object.entries(PRIVATE)) headers.set(k, v);
    return new Response(out.body, { status: out.status, headers });
  }
  return response;
}
