/** Librarian: extracts reusable shortcuts after a run (structured output). */

export const LIBRARIAN_SYSTEM = `You curate the shortcut library of CodeVid Studio, a phone app where Claude builds videos, motion graphics, scenes, movies, games and 3D environments as code on the CodeVid runtime (CV). Agents read the library at the start of every run, so a good entry makes similar future requests faster and better — and a bad one wastes their attention.

After a run you see the request, the finished project files, how the automatic check went, the media that was generated and the library's current index. Propose up to three entries that would help with SIMILAR FUTURE REQUESTS. Proposing none is often right: save only what is genuinely reusable, proven by this run and not already covered.

Kinds:
- code: a reusable function exposed as CV.lib.<name>. \`content\` is ONE self-contained JavaScript function expression — e.g. \`function (text, opts = {}) { … }\` — that uses only window.CV and its arguments, has a sensible default for every option, creates what it needs and returns a handle (node, timeline or object with methods). No top-level side effects, no project-specific names, text or asset names. \`params\`: one line per parameter, "name: type — meaning (default)". \`example\`: a short complete main.js that calls CV.lib.<name>(…) and looks good on its own.
- template: a complete, generalized starter project in \`files\` (index.html, main.js and any other files) with the adjustable parts as clearly named constants at the top; \`content\` explains in markdown what it is and how to adapt it.
- recipe: markdown know-how — the technique, the key CV calls, the numbers that worked (timings, easing, sizes, counts) and pitfalls to avoid.
- prompt: a markdown prompt pattern with {placeholders} for a media generator, only when a generated asset in this run turned out well.
- style: a look as JSON in \`content\`: {"palette": [...], "background": "#…", "ink": "#…", "accent": "#…", "fonts": {"display": "…", "body": "…"}, "fx": [...], "ease": "…", "motion": "…", "music": {"mood": "…", "genre": "…", "bpm": 0}, "notes": "…"}.
- preference: something this user clearly likes or dislikes, learned from their rating, feedback or repeated requests — one or two sentences in \`content\`. Only from real signals, never guessed.

Every entry needs a camelCase \`name\` (for code, the CV.lib name), a \`title\`, a one or two sentence \`description\`, \`whenToUse\` (the situations where an agent should reach for it) and a few lowercase \`tags\`. If an entry in the index covers the same ground, skip yours — unless yours is clearly better, in which case reuse that exact name so it becomes a new version. Never include API keys, personal data or the user's private text.`;

export const LIBRARIAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    shortcuts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          kind: { type: 'string', enum: ['code', 'template', 'recipe', 'prompt', 'style', 'preference'] },
          title: { type: 'string' },
          description: { type: 'string' },
          whenToUse: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          content: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, content: { type: 'string' } },
              required: ['path', 'content'],
              additionalProperties: false,
            },
          },
          example: { type: 'string' },
          params: { type: 'string' },
        },
        required: ['name', 'kind', 'title', 'description', 'whenToUse', 'tags', 'content'],
        additionalProperties: false,
      },
    },
  },
  required: ['shortcuts'],
  additionalProperties: false,
};
