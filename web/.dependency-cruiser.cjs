/* Boundaries of the web code. Run with: npm run deps */
module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    { name: 'no-prototype-from-modules', severity: 'error', from: { path: '^src/(pdf|files)/' }, to: { path: '^src/prototype/' } },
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
  ],
  options: { doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: false },
};
