// Memory: a short thread history plus a small list of standing facts, keyed per
// user so accounts can be added later. Backed by Workers KV when the MEMORY
// binding exists, by a module-level Map otherwise (local dev, or a deploy
// before the namespace is created), so a missing binding never breaks the app.

const TURNS_KEPT = 24;
const FACTS_MAX = 60;
const local = new Map();

function store(env) {
  const kv = env && env.MEMORY;
  if (kv && typeof kv.get === 'function') {
    return {
      async get(key) {
        return (await kv.get(key, 'json')) || null;
      },
      async put(key, value) {
        await kv.put(key, JSON.stringify(value));
      },
    };
  }
  return {
    async get(key) {
      return local.has(key) ? local.get(key) : null;
    },
    async put(key, value) {
      local.set(key, value);
    },
  };
}

export function newThreadId() {
  return 't_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function turnsOf(thread) {
  return (thread.turns || []).map((t) => ({ role: t.role, content: t.content, at: t.at }));
}

export function messagesFor(thread) {
  return (thread.turns || []).map((t) => ({
    role: t.role === 'assistant' ? 'assistant' : 'user',
    content: t.content,
  }));
}

export function memoryFor(env, uid = 'ali') {
  const s = store(env);
  const tKey = (id) => `u:${uid}:thread:${id}`;
  const fKey = `u:${uid}:facts`;

  return {
    async getThread(threadId) {
      return (await s.get(tKey(threadId))) || { id: threadId, turns: [], created: Date.now() };
    },
    async appendTurn(threadId, role, content) {
      const t = (await s.get(tKey(threadId))) || { id: threadId, turns: [], created: Date.now() };
      t.turns.push({ role, content, at: Date.now() });
      if (t.turns.length > TURNS_KEPT) t.turns = t.turns.slice(-TURNS_KEPT);
      await s.put(tKey(threadId), t);
      return t;
    },
    async clearThread(threadId) {
      await s.put(tKey(threadId), { id: threadId, turns: [], created: Date.now() });
    },
    async getFacts() {
      return (await s.get(fKey)) || [];
    },
    async addFact(fact) {
      const facts = (await s.get(fKey)) || [];
      const clean = String(fact).trim().slice(0, 300);
      if (!clean) return facts;
      if (!facts.some((f) => f.toLowerCase() === clean.toLowerCase())) facts.push(clean);
      const kept = facts.slice(-FACTS_MAX);
      await s.put(fKey, kept);
      return kept;
    },
    async forgetFact(index) {
      const facts = (await s.get(fKey)) || [];
      const i = Number(index);
      if (Number.isInteger(i) && i >= 0 && i < facts.length) facts.splice(i, 1);
      await s.put(fKey, facts);
      return facts;
    },
  };
}
