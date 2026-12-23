// Render trigger. The video is rendered by a GitHub Actions workflow (public
// repo, unlimited free minutes); this Worker only asks GitHub to run it and
// reads the runs back. No key is ever written into the repo: the token lives as
// a Worker secret, the shot list travels as a workflow input.

const WORKFLOW = 'render.yml';

// GitHub error bodies echo the repository path, which carries the account name.
// Nothing the browser sees may include it.
function scrub(text, repo) {
  const t = String(text);
  return repo ? t.split(repo).join('الريبو') : t;
}

function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'ali-ai',
      ...(init.headers || {}),
    },
  });
}

export function renderConnected(env) {
  return Boolean(env.GITHUB_TOKEN && env.GITHUB_REPO);
}

const ENGINES = ['ffmpeg', 'hyperframes', 'remotion'];

export function normaliseEngine(value) {
  const name = String(value || '').trim().toLowerCase();
  return ENGINES.includes(name) ? name : 'ffmpeg';
}

export async function triggerRender(env, { title, shotlist, caption, engine }) {
  if (!renderConnected(env)) {
    return {
      ok: false,
      code: 'not_connected',
      message: 'الرندر مش متوصل بـ GitHub لسه — محتاج GITHUB_TOKEN و GITHUB_REPO على الـWorker.',
    };
  }
  const body = {
    ref: env.GITHUB_BRANCH || 'main',
    inputs: {
      title: String(title || 'reel').slice(0, 60),
      shotlist: JSON.stringify(shotlist),
      caption: String(caption || '').slice(0, 2000),
      engine: normaliseEngine(engine),
    },
  };
  const r = await gh(env, `/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (r.status !== 204) {
    const text = await r.text();
    return { ok: false, code: 'github_error', status: r.status, message: scrub(text, env.GITHUB_REPO).slice(0, 300) };
  }
  return { ok: true };
}

export async function recentRuns(env, limit = 5) {
  if (!renderConnected(env)) return { ok: false, code: 'not_connected', runs: [] };
  const r = await gh(env, `/actions/runs?per_page=${limit}`);
  if (!r.ok) return { ok: false, code: 'github_error', runs: [] };
  const j = await r.json();
  return {
    ok: true,
    runs: (j.workflow_runs || []).map((w) => ({
      id: w.id,
      status: w.status,
      conclusion: w.conclusion,
      created_at: w.created_at,
      // Links are omitted on purpose: they contain the account name.
      outcome: w.conclusion || w.status,
    })),
  };
}
