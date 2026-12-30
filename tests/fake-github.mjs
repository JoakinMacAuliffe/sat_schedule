// In-memory stand-in for the parts of GitHub's gist API that sync uses.
export function fakeGitHub(token = 'good') {
  const gists = []; let clock = Date.UTC(2026, 11, 30); let n = 0;
  const gh = { gists, calls: [], status: null, beforePatch: null, staleOnce: null };
  const stamp = () => new Date(clock += 1000).toISOString();
  const view = (g, v = g.versions[0]) => ({ id: g.id, html_url: `https://gist.github.com/${g.id}`, public: g.public, created_at: g.created_at, updated_at: g.versions[0].at, files: Object.fromEntries(Object.entries(v.files).map(([k, c]) => [k, { content: c, truncated: false }])), history: g.versions.map((x) => ({ version: x.id, committed_at: x.at })) });
  const write = (g, files) => g.versions.unshift({ id: `v${++n}`, at: stamp(), files: { ...(g.versions[0]?.files), ...files } });
  const flat = (f) => Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.content]));
  /** Returns {status, body, headers}. */
  gh.handle = (method, url, auth, body) => {
    const path = new URL(url).pathname.split('/').slice(2).filter(Boolean); gh.calls.push(`${method} ${path.join('/')}`);
    if (gh.status) return { status: gh.status, body: {}, headers: gh.headers || {} };
    if (auth !== `Bearer ${token}`) return { status: 401, body: { message: 'Bad credentials' } };
    if (!path.length && method === 'POST') { const g = { id: `g${++n}`, public: body.public, created_at: stamp(), versions: [] }; write(g, flat(body.files)); gists.push(g); return { status: 201, body: view(g) }; }
    if (!path.length) return { status: 200, body: gists.map((g) => view(g)) };
    const g = gists.find((x) => x.id === path[0]);
    if (!g) return { status: 404, body: {} };
    if (method === 'PATCH') { const hook = gh.beforePatch; gh.beforePatch = null; hook?.(g); write(g, flat(body.files)); return { status: 200, body: view(g) }; }
    if (path[1]) return { status: 200, body: view(g, g.versions.find((v) => v.id === path[1])) };
    if (gh.staleOnce) { const b = gh.staleOnce; gh.staleOnce = null; return { status: 200, body: b }; }
    return { status: 200, body: view(g) };
  };
  gh.view = view; gh.write = write;
  gh.data = (i = 0) => JSON.parse(gists[i].versions[0].files['sat-schedule-sync.json']).data;
  gh.fetch = async (url, o = {}) => { const r = gh.handle(o.method || 'GET', url, o.headers.authorization, o.body && JSON.parse(o.body)); return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers }); };
  return gh;
}
