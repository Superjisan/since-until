(async () => {
  if (location.hostname !== 'sinceuntil.com' || location.protocol !== 'https:') return;
  try {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok) return;
    const { measurementId } = await response.json();
    if (typeof measurementId !== 'string' || !/^G-[A-Z0-9]+$/.test(measurementId)) return;

    // Clock names, dates, query strings, and saved-link IDs are private to the app.
    const pagePath = location.pathname.startsWith('/s/') ? '/s/' : '/';
    let referrer = '';
    try { referrer = new URL(document.referrer).origin + '/'; } catch {}
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    const page = {
      page_title: 'Since Until',
      page_location: location.origin + pagePath,
      page_referrer: referrer,
    };
    window.gtag('set', page);
    window.gtag('js', new Date());
    window.gtag('config', measurementId, {
      ...page,
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    window.gtag('event', 'page_view', page);
    const script = document.createElement('script');
    script.async = true;
    script.referrerPolicy = 'origin';
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
    document.head.appendChild(script);
  } catch {
    // Tracking failures must never interrupt the clock or sharing.
  }
})();
