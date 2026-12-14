/* Layer boundaries of web/src/, as described in docs/ARCHITECTURE.md. Run: npm run lint:deps */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'No import cycles.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'service-imports-nothing',
      comment: 'A service has no DOM and no network: it imports nothing from web/src/ except the constants of actions.js.',
      severity: 'error',
      from: { path: '^src/[^/]+/service\\.js$' },
      to: { path: '^src/', pathNot: ['^src/actions\\.js$', '^src/[^/]+/service\\.js$'] },
    },
    {
      name: 'view-imports-no-infrastructure-or-service',
      comment: 'A view gets what it needs from the module root, not from infrastructure or services.',
      severity: 'error',
      from: { path: '^src/[^/]+/view\\.js$' },
      to: { path: ['-client\\.js$', '-store\\.js$', '^src/client-id\\.js$', '/service\\.js$'] },
    },
    {
      name: 'infrastructure-imports-no-upper-layers',
      comment: 'Infrastructure imports no view, service or module root.',
      severity: 'error',
      from: { path: ['^src/[^/]+/[^/]+-client\\.js$', '^src/[^/]+/[^/]+-store\\.js$', '^src/client-id\\.js$'] },
      to: { path: ['/view\\.js$', '/service\\.js$', '^src/[^/]+/index\\.js$'] },
    },
    {
      name: 'shared-imports-nothing',
      comment: 'actions.js imports nothing from web/src/.',
      severity: 'error',
      from: { path: '^src/actions\\.js$' },
      to: { path: '^src/' },
    },
    {
      name: 'module-public-api-only',
      comment: 'A module is used only through its index.js.',
      severity: 'error',
      from: { path: '^src/([^/]+)/', pathNot: '^src/(prototype)/' },
      to: { path: '^src/[^/]+/', pathNot: ['^src/$1/', '^src/[^/]+/index\\.js$'] },
    },
    {
      name: 'only-main-imports-app',
      comment: 'Only main.js imports prototype/app.js.',
      severity: 'error',
      from: { pathNot: '^src/main\\.js$' },
      to: { path: '^src/prototype/app\\.js$' },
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
