/* Moving house (December 2026): Connect moved from sharanidli.github.io/connect to
 * connect.mrsharan.com. Streaks and stats are kept in the browser's storage, which belongs to one
 * web address, so they are carried over in the link's #carry= fragment (a fragment is never sent
 * to any server):
 * - the old address always forwards here with whatever it has saved;
 * - a browser that comes here first, with nothing saved, hops to the old address once to fetch it.
 * Carried data is used only by a browser with nothing saved here, so newer progress is never
 * overwritten. Runs before game.js; sets window.__connectHop while it leaves the page. */
(() => {
  const OLD = 'https://sharanidli.github.io/connect/';
  const HOME = 'connect.mrsharan.com';
  const META = /^connect_(carry|carry_checked|keys|dist)$/;
  let ls;
  try {
    ls = window.localStorage;
    ls.setItem('connect__probe', '1');
    ls.removeItem('connect__probe');
  } catch (e) { return; }   // no storage (private mode): nothing to carry
  const hasData = () => Object.keys(ls).some((k) => k.startsWith('connect_') && !META.test(k));

  // Remember where the player really came from (the hop makes the referrer the old address).
  const keepRef = () => {
    try {
      const host = document.referrer ? new URL(document.referrer).hostname : '';
      if (host && !/github\.io$/.test(host) && host !== location.hostname) sessionStorage.setItem('connect_ref', host);
    } catch (e) { /* ignore */ }
  };

  const m = /(?:^#|&)carry=([^&]*)/.exec(location.hash);
  if (m) {   // back from the old address
    try {
      if (!hasData() && m[1] && m[1] !== '0') {
        const data = JSON.parse(decodeURIComponent(m[1]));
        let n = 0;
        for (const [k, v] of Object.entries(data)) {
          if (/^connect_[a-z0-9_-]+$/i.test(k) && !META.test(k) && typeof v === 'string' && v.length < 20000) { ls.setItem(k, v); n += 1; }
        }
        ls.setItem('connect_carry', JSON.stringify({ at: new Date().toISOString(), n }));
      }
    } catch (e) { /* bad fragment: start fresh */ }
    try { ls.setItem('connect_carry_checked', '1'); } catch (e) { /* ignore */ }
    history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  if (location.hostname !== HOME) return;            // tests and other copies never hop
  if (hasData() || ls.getItem('connect_carry_checked')) return;
  try { ls.setItem('connect_carry_checked', '1'); } catch (e) { return; }
  if (ls.getItem('connect_carry_checked') !== '1') return;   // could not remember the hop: never loop
  keepRef();
  window.__connectHop = true;
  location.replace(`${OLD}?back=${encodeURIComponent(location.search)}`);
})();
