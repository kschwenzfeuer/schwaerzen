// Stellt der App dieselben Schnittstellen bereit wie Claude (claude.use("desktop"/"downloads")), nur lokal.
(() => {
  const N = window.__native; if (!N) return;
  let mid = 0; const clicks = {};
  const conv = t => t.map(i => { const o = { ...i }; delete o.click; if (i.click) { o.id = 'm' + (++mid); clicks[o.id] = i.click; } if (i.submenu) o.submenu = conv(i.submenu); return o; });
  N.onMenu(id => clicks[id] && clicks[id]({}));
  const ok = { 'full-access': 'granted', overlay: 'unavailable', shortcuts: 'unavailable', notifications: 'unavailable', 'menu-bar': 'unavailable' };
  const desktop = {
    install: { state: async () => 'installed', request: async () => 'installed' },
    permissions: { state: async n => (n ? ok[n] || 'unavailable' : ok), request: async () => ok, manage: async () => {} },
    window: { setOptions: async o => ({ applied: 'now', reloading: false, options: o }), getOptions: async () => ({ options: {}, applied: {} }) },
    app: { dock: { setIcon: async () => ({ written: false }) } },
    Menu: { setApplicationMenu: async t => { for (const k in clicks) delete clicks[k]; return N.menu(t ? conv(t) : null); } },
    os: { platform: async () => N.platform(), tmpdir: async () => N.tmpdir() },
    fs: { mkdir: N.mkdir, writeFile: N.writeFile, readFile: N.readFile, rm: N.rm },
    childProcess: {
      spawn(cmd, args) {
        const L = { stdout: [], stderr: [], error: [], close: [], exit: [] };
        let id = null;
        const api = { stdout: { on: (_e, f) => L.stdout.push(f) }, stderr: { on: (_e, f) => L.stderr.push(f) }, on: (e, f) => (L[e] || (L[e] = [])).push(f), kill: async () => id && N.kill(id) };
        try { id = N.spawn(cmd, args || [], (ev, d) => { (L[ev] || []).forEach(f => f(d)); if (ev === 'close') L.exit.forEach(f => f(d, null)); }); }
        catch (e) { setTimeout(() => L.error.forEach(f => f(e))); }
        return api;
      }
    }
  };
  const downloads = {
    save: async ({ filename, data }) => {
      const buf = data instanceof Blob ? await data.arrayBuffer() : typeof data === 'string' ? new TextEncoder().encode(data).buffer : data;
      const r = await N.save(filename, new Uint8Array(buf));
      if (r && r.canceled) throw { code: 'declined', message: 'Abgebrochen' };
      return { status: 'saved' };
    }
  };
  window.claude = { use: async n => (n === 'desktop' ? desktop : n === 'downloads' ? downloads : null) };
})();
