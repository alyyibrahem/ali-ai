// His tools: turn a topic into a script, a caption, or a batch of ideas, and
// turn a script into a shot list the render pipeline already understands
// (reel-studio format: title/size/fps/theme/grade/shots[]).

import { run } from './router.js';
import { SCRIPT, CAPTION, IDEAS } from './prompts.js';

function parseJson(text) {
  let t = String(text).trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first > 0 || last < t.length - 1) t = t.slice(first, last + 1);
  return JSON.parse(t);
}

export async function makeScript(env, topic, opts = {}) {
  const ask = `الموضوع: ${topic}\n${opts.notes ? 'ملاحظات: ' + opts.notes + '\n' : ''}اكتب السكريبت.`;
  const res = await run('script', env, {
    system: SCRIPT,
    json: true,
    messages: [{ role: 'user', content: ask }],
  });
  let data;
  try {
    data = parseJson(res.text);
  } catch {
    const err = new Error('الموديل رجّع سكريبت مش مفهوم، جرّب تاني.');
    err.code = 'bad_json';
    err.raw = res.text.slice(0, 800);
    throw err;
  }
  return { ...data, provider: res.provider, model: res.model, ms: res.ms };
}

export async function makeCaption(env, topic, scriptText) {
  const ask = `الموضوع: ${topic}\n${scriptText ? 'السكريبت:\n' + scriptText + '\n' : ''}اكتب الكابشن.`;
  const res = await run('caption', env, {
    system: CAPTION,
    json: true,
    messages: [{ role: 'user', content: ask }],
  });
  let data;
  try {
    data = parseJson(res.text);
  } catch {
    return { caption: res.text.trim(), hashtags: [], first_comment: '', provider: res.provider, model: res.model };
  }
  return { ...data, provider: res.provider, model: res.model };
}

export async function makeIdeas(env, count = 10, around = '') {
  const ask = `${around ? 'حول: ' + around + '\n' : ''}اقترح ${count} مواضيع.`;
  const res = await run('ideas', env, {
    system: IDEAS,
    json: true,
    messages: [{ role: 'user', content: ask }],
  });
  let data;
  try {
    data = parseJson(res.text);
  } catch {
    const err = new Error('الموديل رجّع أفكار مش مفهومة، جرّب تاني.');
    err.code = 'bad_json';
    throw err;
  }
  return { ...data, provider: res.provider, model: res.model };
}

// Script -> shot list for the render pipeline. Every shot is a gradient card
// with his look; if a voice-over file is supplied per shot, the workflow drops
// the silence and lets the VO drive the timing instead.
// Latin words dropped inside an Arabic line read badly (bidi). On-screen text
// says الذكاء الاصطناعي, and any Latin left over is isolated with LRI/PDI so it
// keeps its direction without breaking the sentence around it.
export function arabicOnScreen(text) {
  const AI = 'الذكاء الاصطناعي';
  const GPT = 'شات جي بي تي';
  return String(text || '')
    // "الـAI" keeps its Arabic article: drop it with the Latin, then rewrite
    .replace(/الـ?\s*AI\b/gi, AI)
    .replace(/\bAI\b/gi, AI)
    .replace(/الـ?\s*ChatGPT\b/gi, GPT)
    .replace(/\bChatGPT\b/gi, GPT)
    .replace(/\bGPT\b/gi, '')
    .replace(/([A-Za-z][A-Za-z0-9 .+#-]*[A-Za-z0-9])/g, '\u2066$1\u2069')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toShotlist(script, opts = {}) {
  const shots = Array.isArray(script.shots) ? script.shots : [];
  const styles = ['title', 'accent', 'title', 'accent', 'title'];
  // Staggered entrances: the title slides in, the rest rise and pop.
  const anims = ['slide', 'rise', 'pop', 'slide', 'rise'];
  const palette = [
    undefined,
    ['#0A0A0B', '#1A1206', '#2A1C07'],
    undefined,
    ['#0A0A0B', '#241505', '#3A2008'],
    undefined,
  ];

  const out = shots.map((s, i) => {
    const text = arabicOnScreen(s.text || s.vo || '');
    const dur = Math.max(2, Math.min(9, Number(s.dur) || 7));
    const shot = {
      duration: dur,
      source: palette[i % palette.length]
        ? { type: 'gradient', colors: palette[i % palette.length] }
        : { type: 'gradient' },
      transition: { type: i === 0 ? 'fade' : 'fade', duration: 0.35 },
      text: [],
    };
    if (text) {
      shot.text.push({
        value: text,
        style: styles[i % styles.length],
        anim: anims[i % anims.length],
        // the words land with the voice-over, not before it
        at: 0.35,
        from: i % 2 === 0 ? 'right' : 'left',
        word_interval: 0.18,
      });
    }
    if (s.vo) shot.captions = [{ text: arabicOnScreen(s.vo), start: 0.3, end: Math.max(1.2, dur - 0.2) }];
    return shot;
  });

  return {
    title: script.title || 'reel',
    size: [1080, 1920],
    fps: 30,
    theme: opts.theme || 'funnel',
    grade: opts.grade || 'warm-dark',
    audio: { silence: true },
    shots: out,
  };
}
