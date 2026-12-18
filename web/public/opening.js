/* A link to sign or to read opens straight into the document: the home screen does not show while it loads.
   A file of its own, not inline, because the CSP of production (netlify.toml) allows no inline script. */
if (/^#(firmar|ver)=/.test(location.hash)) document.documentElement.classList.add('opening');
