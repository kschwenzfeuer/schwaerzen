// Stellt der App dieselben Schnittstellen bereit wie Claude (claude.use("desktop"/"downloads")), nur lokal.
// Systemwerkzeuge über desktop.tools (Main-Prozess per IPC); im Renderer gibt es keinen Datei- und Prozesszugriff.
(() => {
  const N = window.__native; if (!N) return;
  let mid = 0; const clicks = {};
  const conv = t => t.map(i => { const o = { ...i }; delete o.click; if (i.click) { o.id = 'm' + (++mid); clicks[o.id] = i.click; } if (i.submenu) o.submenu = conv(i.submenu); return o; });
  N.onMenu(id => clicks[id] && clicks[id]({}));
  // Antwort des Main-Prozesses { ok: true, result } → Ergebnis; { error } → Exception mit der Meldung
  const tool = (call) => async (input) => {
    const r = await call(input);
    if (!r || r.ok !== true) throw new Error((r && r.error) || 'Keine Antwort vom Systemwerkzeug');
    return r.result;
  };
  const ok = { 'full-access': 'granted', overlay: 'unavailable', shortcuts: 'unavailable', notifications: 'unavailable', 'menu-bar': 'unavailable' };
  const desktop = {
    install: { state: async () => 'installed', request: async () => 'installed' },
    permissions: { state: async n => (n ? ok[n] || 'unavailable' : ok), request: async () => ok, manage: async () => {} },
    window: { setOptions: async o => ({ applied: 'now', reloading: false, options: o }), getOptions: async () => ({ options: {}, applied: {} }) },
    app: { dock: { setIcon: async () => ({ written: false }) } },
    Menu: { setApplicationMenu: async t => { for (const k in clicks) delete clicks[k]; return N.menu(t ? conv(t) : null); } },
    os: { platform: async () => N.platform() },
    tools: { ocr: tool(N.ocr), ner: tool(N.ner), heicToJpeg: tool(N.heicToJpeg) }
  };
  const downloads = {
    save: async ({ filename, data }) => {
      const buf = data instanceof Blob ? await data.arrayBuffer() : typeof data === 'string' ? new TextEncoder().encode(data).buffer : data;
      const r = await N.save(filename, new Uint8Array(buf));
      if (r && r.canceled) throw { code: 'declined', message: 'Abgebrochen' };
      // Main-Prozess: { ok: true, path } bzw. { error } (z. B. zu groß, nicht erlaubt) → Exception mit der Meldung
      if (!r || r.ok !== true) throw new Error((r && r.error) || 'Keine Antwort beim Speichern');
      return { status: 'saved' };
    }
  };
  window.claude = { use: async n => (n === 'desktop' ? desktop : n === 'downloads' ? downloads : null) };
})();
