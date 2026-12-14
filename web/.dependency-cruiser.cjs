/* Boundaries of the web code, as described in docs/ARCHITECTURE.md. Run with: npm run lint:deps (or npm run deps) */
module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    { name: 'no-prototype-from-modules', severity: 'error', from: { path: '^src/(pdf|files|ask)/' }, to: { path: '^src/prototype/' } },
    { name: 'no-main-import', severity: 'error', from: {}, to: { path: '^src/main\\.js$' } },
    {
      name: 'only-public-api-of-pdf',
      severity: 'error',
      comment: 'Outside src/pdf/ (test setup aside) only index.js, view.js, strings.js and pdf.css are public.',
      from: { pathNot: '^src/(pdf|test-support)/' },
      to: { path: '^src/pdf/', pathNot: '^src/pdf/(index|view|strings)\\.js$|^src/pdf/pdf\\.css$' },
    },
    {
      name: 'only-public-api-of-files',
      severity: 'error',
      from: { pathNot: '^src/files/' },
      to: { path: '^src/files/', pathNot: '^src/files/index\\.js$' },
    },
    {
      name: 'actions-only-tools-json',
      severity: 'error',
      from: { path: '^src/actions\\.js$' },
      to: { pathNot: ['^\\.\\./shared/tools\\.json$', '^shared/tools\\.json$', 'node_modules'] },
    },
    {
      name: 'ask-service-imports-nothing',
      comment: 'The ask service has no DOM and no network: it imports nothing from web/src/ except actions.js.',
      severity: 'error',
      from: { path: '^src/ask/service\\.js$' },
      to: { path: '^src/', pathNot: ['^src/actions\\.js$'] },
    },
    {
      name: 'ask-view-imports-no-infrastructure-or-service',
      comment: 'The ask view gets what it needs from index.js, not from infrastructure or services.',
      severity: 'error',
      from: { path: '^src/ask/view\\.js$' },
      to: { path: ['-client\\.js$', '-store\\.js$', '^src/client-id\\.js$', '/service\\.js$'] },
    },
    {
      name: 'ask-infrastructure-imports-no-upper-layers',
      comment: 'Ask infrastructure imports no view, service or module root.',
      severity: 'error',
      from: { path: ['^src/ask/[^/]+-client\\.js$', '^src/ask/[^/]+-store\\.js$', '^src/client-id\\.js$'] },
      to: { path: ['/view\\.js$', '/service\\.js$', '^src/[^/]+/index\\.js$'] },
    },
    {
      name: 'only-public-api-of-ask',
      severity: 'error',
      from: { pathNot: '^src/ask/' },
      to: { path: '^src/ask/', pathNot: '^src/ask/index\\.js$' },
    },
    {
      name: 'only-app-imports-ask',
      comment: 'Only prototype/app.js imports the ask module.',
      severity: 'error',
      from: { pathNot: ['^src/prototype/app\\.js$', '^src/ask/'] },
      to: { path: '^src/ask/' },
    },
  ],
  options: {
    exclude: { path: '\\.test\\.js$' },
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: false,
  },
};
