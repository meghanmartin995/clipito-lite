import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const monitor = readFileSync(resolve(root, '.github/workflows/monitor.yml'), 'utf8');
const toml = readFileSync(resolve(root, 'netlify.toml'), 'utf8');

const headersBlock = toml.match(/\[\[headers\]\]([\s\S]*?)(?=\n\[\[|$)/)?.[1] ?? '';
const header = (name) => headersBlock.match(new RegExp(`^\\s*${name}\\s*=\\s*"([^"]*)"`, 'm'))?.[1];
const directive = (csp, name) =>
  csp
    .split(';')
    .map((d) => d.trim().split(/\s+/))
    .find((d) => d[0] === name)
    ?.slice(1) ?? [];

describe('monitor', () => {
  it('monitor se lanza a mano y escribe el resumen', () => {
    expect(monitor).toMatch(/^\s*workflow_dispatch:/m);
    for (const input of ['api_url', 'web_url', 'app_url']) expect(monitor).toMatch(new RegExp(`^\\s+${input}:`, 'm'));
    expect(monitor).toContain('$GITHUB_STEP_SUMMARY');
    expect(monitor).toContain('https://clipito-lite-api.onrender.com/healthz');
    expect(monitor).toContain("'https://lite.clipito.app'");
    expect(monitor).toContain("'https://lite.clipito.app/app/'");
    expect(monitor).toMatch(/"status":"ok"/);
  });

  it('las entradas manuales solo sustituyen las URL en workflow_dispatch', () => {
    expect(monitor).toMatch(/github\.event_name == 'workflow_dispatch' && inputs\.api_url/);
    expect(monitor).toMatch(/github\.event_name == 'workflow_dispatch' && inputs\.web_url/);
    expect(monitor).toMatch(/github\.event_name == 'workflow_dispatch' && inputs\.app_url/);
  });

  it('monitor abre la issue Caída si no hay ninguna', () => {
    expect(monitor).toContain('--title "Caída"');
    expect(monitor).toContain('gh issue create');
    expect(monitor).toMatch(/select\(\.title == "Caída"\)/);
    expect(monitor).toContain('--state open');
  });

  it('monitor comenta en la issue abierta', () => {
    expect(monitor).toContain('gh issue comment "$existing"');
  });

  it('monitor cierra la issue al recuperarse', () => {
    expect(monitor).toContain('gh issue close "$existing"');
    expect(monitor).toMatch(/El servicio ha vuelto/);
    expect(monitor.indexOf('gh issue comment', monitor.indexOf('El servicio ha vuelto'))).toBeLessThan(
      monitor.indexOf('gh issue close'),
    );
  });

  it('monitor reintenta antes de dar una caída', () => {
    expect(monitor).toMatch(/--max-time "\$max_time"/);
    expect(monitor).toMatch(/max_time=60\b/);
    expect(monitor).toMatch(/max_time=120\b/);
    expect(monitor).toMatch(/sleep\s+20\b/);
    expect(monitor.match(/\battempt "\$url" "\$max_time"/g)).toHaveLength(2);
    expect(monitor).toMatch(/curl -sS -L/);
    expect(monitor).toMatch(/error de red/);
  });

  it('monitor cada 5 minutos salvo de 03:00 a 04:59 UTC, con issues write y sin secretos', () => {
    expect(monitor).toMatch(/cron:\s*"\*\/5 0-2,5-23 \* \* \*"/);
    expect(monitor).toMatch(/cron:\s*"30 6 1 \* \*"/);
    expect(monitor).toMatch(/^\s*workflow_dispatch:/m);

    const perms = monitor.match(/^permissions:\n((?:[ \t]+\S.*\n)+)/m)?.[1] ?? '';
    expect(perms.trim().split('\n').map((l) => l.trim())).toEqual(['issues: write']);
    expect(monitor).not.toMatch(/^[ \t]+permissions:/m);

    expect(monitor).toMatch(/concurrency:\s*\n\s+group:\s*monitor\s*\n\s+cancel-in-progress:\s*false/);

    const timeout = Number(monitor.match(/timeout-minutes:\s*(\d+)/)?.[1]);
    expect(timeout).toBeGreaterThan(0);
    expect(timeout).toBeLessThan(10);

    const secrets = [...monitor.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    expect(secrets.filter((s) => s !== 'GITHUB_TOKEN')).toEqual([]);
    expect(monitor).not.toMatch(/actions\/checkout/);
  });
});

describe('netlify', () => {
  it('netlify declara las cabeceras de seguridad', () => {
    expect(headersBlock).toMatch(/for\s*=\s*"\/\*"/);
    expect(header('Content-Security-Policy')).toBeTruthy();
    expect(header('Strict-Transport-Security')).toMatch(/max-age=31536000/);
    expect(header('X-Content-Type-Options')).toBe('nosniff');
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    const perms = header('Permissions-Policy');
    for (const p of ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()', 'clipboard-write=(self)'])
      expect(perms).toContain(p);
  });

  it('la CSP admite lo que carga la web', () => {
    const csp = header('Content-Security-Policy');
    expect(directive(csp, 'connect-src')).toEqual(
      expect.arrayContaining(["'self'", 'https://clipito-lite-api.onrender.com', 'https://*.ingest.de.sentry.io']),
    );
    expect(directive(csp, 'style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(csp, 'font-src')).toEqual(["'self'"]);
    expect(directive(csp, 'img-src')).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:']));
    expect(directive(csp, 'worker-src')).toEqual(expect.arrayContaining(["'self'", 'blob:']));
    expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
    expect(directive(csp, 'object-src')).toEqual(["'none'"]);
    expect(directive(csp, 'base-uri')).toEqual(["'self'"]);

    const script = directive(csp, 'script-src');
    expect(script).toContain("'self'");
    expect(script).toContain("'wasm-unsafe-eval'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('ninguna página lleva un script en línea, que la CSP bloquea', () => {
    for (const page of ['web/index.html', 'web/app/index.html', 'web/firmar/index.html', 'web/ver/index.html', 'web/legal.html', 'web/privacidad.html', 'web/condiciones.html', 'web/cookies.html']) {
      let html;
      try { html = readFileSync(resolve(root, page), 'utf8'); } catch { continue; }
      const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, attrs, body]) => !/\bsrc=/.test(attrs) && body.trim());
      expect(inline.map(([tag]) => `${page}: ${tag.slice(0, 80)}`)).toEqual([]);
    }
  });

  it('la CSP no nombra a Google', () => {
    const csp = header('Content-Security-Policy');
    expect(csp).not.toMatch(/google|gstatic/i);
  });

  it('las redirecciones de /app siguen igual', () => {
    expect(toml).toMatch(/from\s*=\s*"\/app"\s*\n\s*to\s*=\s*"\/app\/"\s*\n\s*status\s*=\s*301/);
    expect(toml).toMatch(/from\s*=\s*"\/app\/\*"\s*\n\s*to\s*=\s*"\/app\/index\.html"\s*\n\s*status\s*=\s*200/);
  });
});
