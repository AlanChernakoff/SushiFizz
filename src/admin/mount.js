// Adapta el panel para vivir bajo un prefijo (p. ej. /admin) cuando el hosting da un solo puerto (Render, Railway…).
// El panel sigue escribiendo sus rutas desde "/" (links, formularios, redirecciones); acá se les antepone el prefijo.
const ATTRS = /\b(href|action|src|data-action)="\/(?!\/)/g;

module.exports = function underPrefix(prefix) {
  const fix = (url) => (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? prefix + url : url);
  return (req, res, next) => {
    const redirect = res.redirect.bind(res);
    res.redirect = (a, b) => (typeof a === 'number' ? redirect(a, fix(b)) : redirect(fix(a)));
    const send = res.send.bind(res);
    res.send = (body) => {
      if (typeof body === 'string' && /html/.test(String(res.get('Content-Type') || 'html'))) {
        body = body
          .replace(ATTRS, `$1="${prefix}/`)
          .replace('</head>', `<script>window.ADMIN_BASE=${JSON.stringify(prefix)}</script></head>`);
      }
      return send(body);
    };
    next();
  };
};
