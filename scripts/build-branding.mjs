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
const libraries =
  libraryCredits
    .slice(0, 2)
    .map(
      (c) =>
        `<section><h2>${escape(c.name)} <span>${escape(c.version)} · ${escape(c.role)}</span></h2><p>${escape(c.authors)}</p></section>`,
    )
    .join("") +
  `<section><p style="font-size:10px;line-height:1.5">RF conditioning: SciPy — Virtanen and contributors.<br>CT/DICOM: pydicom — Mason and contributors; GDCM — Malaterre/CREATIS; Python-GDCM — de Moraes.<br>Public head CTA: Blagosklonova et al. · CC BY 4.0.</p></section>`;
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
*{box-sizing:border-box}body{margin:0;font:11.5px 'Segoe UI Variable Text','Segoe UI',sans-serif;color:#162433;background:#fbfcfe;border:1px solid #b9c8d8;height:100vh;display:flex;flex-direction:column;overflow:hidden}main{display:grid;grid-template-columns:196px 1fr;flex:1;min-height:0}.mark{background:radial-gradient(circle at 46% 24%,rgba(45,212,191,.18) 0%,rgba(0,104,184,.08) 44%,transparent 72%),linear-gradient(168deg,#0c1e31 0%,#122b44 55%,#0e2236 100%);color:#e2eef6;padding:28px 22px 22px;display:flex;flex-direction:column;border-right:1px solid #0b1826;position:relative}.mark img{width:132px;height:132px;margin:2px auto 20px;filter:drop-shadow(0 8px 18px rgba(0,0,0,.35))}.mark .label{font-size:10.5px;font-weight:600;letter-spacing:2.2px;line-height:1.95;color:#bae6fd}.release{margin-top:auto;padding-top:12px;border-top:1px solid rgba(186,230,253,.16);color:#9cc2d9;font-size:10.5px;line-height:1.65;font-family:'Cascadia Mono',Consolas,monospace}.content{padding:20px 26px 12px;display:flex;flex-direction:column}.head{display:flex;align-items:baseline;justify-content:space-between;gap:10px}h1{font-size:26px;font-weight:600;letter-spacing:-.5px;margin:0 0 2px;color:#0e2236}.pill{font:600 9.5px 'Cascadia Mono',Consolas,monospace;color:#0068b8;background:#e6f2fc;border:1px solid #b8d8f5;border-radius:99px;padding:2px 8px}.subtitle{color:#5a6e82;font-size:11.5px;margin-bottom:13px}.researcher{border-left:3px solid #0072bd;border-radius:0 6px 6px 0;background:#f3f7fb;padding:7px 12px;margin-bottom:12px}.researcher strong{font-size:16px;font-weight:600;color:#0f2438}.researcher p{margin:2px 0;color:#4a6074;font-size:11px}h2{font-size:12px;font-weight:600;margin:8px 0 2px;color:#142b40}h2 span{font-weight:400;color:#5a6e82;font-size:10.5px}section p{margin:0;line-height:1.42;font-size:10.5px;color:#34485c}.methods{border-top:1px solid #dce4ee;margin-top:10px;padding-top:8px}.method{display:grid;grid-template-columns:152px 1fr;gap:8px;font-size:9.8px;line-height:1.42;margin:3px 0;color:#3c5064}.method b{font-weight:600;color:#16293d}.notice{color:#6e8091;font-size:9.5px;margin:auto 0 0;padding-top:6px;line-height:1.4}footer{height:34px;display:flex;align-items:center;gap:9px;border-top:1px solid #cfd9e4;padding:0 16px;background:linear-gradient(180deg,#f5f8fc 0%,#eaf0f7 100%);color:#365066;font-size:11px;font-weight:500}.activity{width:8px;height:8px;border-radius:50%;background:#0c8757;box-shadow:0 0 0 3px rgba(12,135,87,.2);animation:pulse 1.2s ease-in-out infinite}footer .right{margin-left:auto;font:500 10px 'Cascadia Mono',Consolas,monospace;color:#627588}@keyframes pulse{50%{opacity:.35;transform:scale(.85)}}@media(prefers-reduced-motion:reduce){.activity{animation:none}}
</style></head><body><main><aside class="mark"><img src="brand/app-icon.svg" alt="PAM Research Studio acoustic source and array emblem"><div class="label">PASSIVE<br>ACOUSTIC<br>MAPPING</div><div class="release">Version ${escape(identity.version)}<br>Research software</div></aside><div class="content"><div class="head"><h1>${escape(identity.title)}</h1><span class="pill">v${escape(identity.version)}</span></div><div class="subtitle">Acoustic simulation &amp; passive mapping workbench</div><div class="researcher"><strong>${escape(identity.researcher)}</strong><p>${escape(identity.project)} · ${escape(identity.discipline)}</p><p>${escape(identity.institution)}</p></div>${libraries}<div class="methods">${methods}</div><p class="notice">Original libraries and method authors are credited independently.<br>Full references and notices: Help → About &amp; credits.</p></div></main><footer><i class="activity" aria-hidden="true"></i><span>Starting local scientific engine…</span><span class="right">CPU · Local workspace</span></footer></body></html>`,
  "utf8",
);
