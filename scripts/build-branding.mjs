import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
// Bundle plain metadata once so Electron, the renderer and this static startup
// document share the same names and references. No remote resources or scripts.
const result = await build({
  entryPoints: ["packages/branding.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { identity, libraryCredits, methodCredits } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const solverCards = libraryCredits
  .slice(0, 2)
  .map(
    (c) =>
      `<article class="card"><div class="card-head"><h2>${escape(c.name)}</h2><span class="ver">${escape(c.version)}</span></div><div class="role">${escape(c.role)}</div><p>${escape(c.authors)}</p></article>`,
  )
  .join("");
const methods = methodCredits
  .map(
    (c) =>
      `<div class="method"><b>${escape(c.name)}</b><span>${escape(c.authors)}</span></div>`,
  )
  .join("");
await writeFile(
  "apps/desktop/public/splash.html",
  `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>PAM Research Studio — Starting</title><style>
*{box-sizing:border-box}
body{margin:0;font:11.5px 'Segoe UI Variable Text','Segoe UI',-apple-system,sans-serif;color:#14202e;background:#fcfdfe;border:1px solid #c3cedb;height:100vh;display:flex;flex-direction:column;overflow:hidden;-webkit-font-smoothing:antialiased}
main{display:grid;grid-template-columns:272px 1fr;flex:1;min-height:0}
.hero{background:radial-gradient(circle at 50% 28%,rgba(56,189,248,.16) 0%,rgba(20,184,166,.07) 36%,transparent 68%),linear-gradient(170deg,#091422 0%,#0f2238 56%,#0b1a2c 100%);color:#e8f1f8;padding:30px 26px 24px;display:flex;flex-direction:column;position:relative;overflow:hidden;border-right:1px solid #09131f}
.hero-bg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:.34}
.hero-top{position:relative;z-index:1;display:flex;flex-direction:column;align-items:flex-start}
.emblem-wrap{width:84px;height:84px;border-radius:18px;background:rgba(255,255,255,.045);border:1px solid rgba(186,230,253,.18);display:flex;align-items:center;justify-content:center;margin-bottom:20px;box-shadow:0 12px 28px rgba(0,0,0,.38)}
.emblem-wrap img{width:64px;height:64px;display:block}
.hero h1{font-size:23px;font-weight:600;letter-spacing:-.45px;line-height:1.18;margin:0 0 6px;color:#ffffff}
.tagline{font-size:11.5px;color:#9cc0da;line-height:1.45;margin:0 0 14px}
.release-pill{display:inline-flex;align-items:center;gap:6px;font:500 10px 'Cascadia Mono',Consolas,monospace;color:#7dd3fc;background:rgba(56,189,248,.12);border:1px solid rgba(125,211,252,.25);border-radius:99px;padding:3px 10px}
.researcher{position:relative;z-index:1;margin-top:auto;padding-top:18px;border-top:1px solid rgba(186,230,253,.14)}
.researcher-label{font-size:9px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:#6fa1c4;margin-bottom:6px}
.researcher strong{display:block;font-size:15px;font-weight:600;color:#ffffff;letter-spacing:-.1px;margin-bottom:3px}
.researcher p{margin:1.5px 0;color:#a5c4db;font-size:11px;line-height:1.4}
.studio{padding:26px 28px 18px;display:flex;flex-direction:column;background:#fcfdfe;min-height:0}
.studio-head{display:flex;align-items:center;justify-content:space-between;padding-bottom:10px;border-bottom:1px solid #e4ebf3;margin-bottom:14px}
.eyebrow{font-size:9.5px;font-weight:700;letter-spacing:1.25px;text-transform:uppercase;color:#52657a}
.env-pill{font:500 9.5px 'Cascadia Mono',Consolas,monospace;color:#0068b8;background:#eaf3fc;border:1px solid #c5dff8;border-radius:99px;padding:2px 8px}
.cards{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px}
.card{background:#f6f9fc;border:1px solid #e1e8f0;border-radius:8px;padding:11px 12px}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px;margin-bottom:2px}
.card h2{font-size:12.5px;font-weight:600;margin:0;color:#0f2236}
.ver{font:500 9.5px 'Cascadia Mono',Consolas,monospace;color:#0068b8}
.role{font-size:10px;font-weight:500;color:#5a6e82;margin-bottom:6px}
.card p{margin:0;font-size:10px;line-height:1.45;color:#3c5064}
.section-label{font-size:9.5px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase;color:#697c90;margin:2px 0 8px}
.methods{display:grid;grid-template-columns:1fr 1fr;gap:7px 14px;margin-bottom:12px}
.method{padding:6px 0;border-bottom:1px solid #eef2f7}
.method b{display:block;font-size:10px;font-weight:600;color:#172b40;margin-bottom:2px}
.method span{display:block;font-size:9.3px;line-height:1.38;color:#55687b}
.infra{font-size:9.5px;line-height:1.48;color:#5d7084;background:#f7f9fc;border:1px solid #e7edf4;border-radius:6px;padding:8px 10px;margin-top:auto}
.notice{color:#768799;font-size:9.3px;margin:9px 0 0;line-height:1.4}
.progress-track{height:2px;background:#e1e8f0;position:relative;overflow:hidden;flex:none}
.progress-bar{position:absolute;top:0;bottom:0;left:-35%;width:38%;background:linear-gradient(90deg,transparent,#0072bd 45%,#14b8a6 80%,transparent);animation:sweep 1.5s cubic-bezier(.4,0,.2,1) infinite}
footer{height:34px;display:flex;align-items:center;gap:9px;padding:0 18px;background:#f4f7fb;color:#395167;font-size:10.5px;font-weight:500;flex:none}
.activity{width:7px;height:7px;border-radius:50%;background:#0c8757;box-shadow:0 0 0 3px rgba(12,135,87,.18);animation:pulse 1.3s ease-in-out infinite}
footer .right{margin-left:auto;font:500 9.8px 'Cascadia Mono',Consolas,monospace;color:#64788c}
@keyframes pulse{50%{opacity:.4;transform:scale(.85)}}
@keyframes sweep{0%{left:-38%}100%{left:105%}}
@media(prefers-reduced-motion:reduce){.activity,.progress-bar{animation:none}.progress-bar{left:0;width:100%;opacity:.45}}
</style></head><body><main><aside class="hero"><svg class="hero-bg" viewBox="0 0 272 554" fill="none" aria-hidden="true"><circle cx="136" cy="140" r="90" stroke="#38bdf8" stroke-width=".6" stroke-dasharray="3 5"/><circle cx="136" cy="140" r="145" stroke="#38bdf8" stroke-width=".5" opacity=".6"/><circle cx="136" cy="140" r="205" stroke="#2dd4bf" stroke-width=".45" opacity=".35"/><path d="M0 390H272M0 440H272" stroke="#93c5fd" stroke-width=".35" opacity=".25"/></svg><div class="hero-top"><div class="emblem-wrap"><img src="brand/app-icon.svg" alt="PAM Research Studio acoustic source and array emblem"></div><h1>${escape(identity.title)}</h1><p class="tagline">Acoustic simulation &amp; passive mapping workbench</p><span class="release-pill">v${escape(identity.version)} · Research</span></div><div class="researcher"><div class="researcher-label">Research Workbench</div><strong>${escape(identity.researcher)}</strong><p>${escape(identity.project)} · ${escape(identity.discipline)}</p><p>${escape(identity.institution)}</p></div></aside><div class="studio"><div class="studio-head"><span class="eyebrow">Scientific Foundations</span><span class="env-pill">Offline · CPU · float64</span></div><div class="cards">${solverCards}</div><div class="section-label">Reconstruction &amp; Physical Method References</div><div class="methods">${methods}</div><div class="infra">RF conditioning: SciPy (Virtanen et al.) · CT/DICOM: pydicom (Mason et al.), GDCM (Malaterre/CREATIS), Python-GDCM (de Moraes) · Head CTA: Blagosklonova et al. (CC BY 4.0).</div><p class="notice">Original libraries and method authors are credited independently. Full citations and notices: Help → About &amp; credits.</p></div></main><div class="progress-track" aria-hidden="true"><div class="progress-bar"></div></div><footer><i class="activity" aria-hidden="true"></i><span>Starting local scientific engine…</span><span class="right">Local workspace · No network telemetry</span></footer></body></html>`,
  "utf8",
);
