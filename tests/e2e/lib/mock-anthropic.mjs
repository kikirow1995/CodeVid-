// A mock of api.anthropic.com for the browser end-to-end run (installed with context.route).
//
//   GET  /v1/models[/{id}]   Models API pages shaped like the SDK's ModelInfo (capabilities included)
//   POST /v1/messages        real SSE streams: message_start, content_block_start/delta/stop for
//                            thinking (+ signature), text and tool_use (input_json_delta), message_delta
//                            with stop_reason and usage, message_stop
//
// Which answer a /v1/messages request gets is decided from its body, like a real model would
// "decide" from its prompt: the router, the QA reviewer and the librarian are recognised by their
// system prompts and output_config.format; a request with a write_file tool is the builder, whose
// next step depends on the tool calls already in the conversation.
import {
  BUILDER_AFTER_WRITE,
  BUILDER_INTRO,
  BUILDER_SUMMARY,
  BUILDER_THINKING,
  FOLLOWUP_FIND,
  FOLLOWUP_INTRO,
  FOLLOWUP_PROMPT,
  FOLLOWUP_REPLACE,
  FOLLOWUP_SUMMARY,
  INDEX_HTML,
  LIBRARIAN_ANSWER,
  LIBRARIAN_NOTHING,
  MAIN_JS,
  PROJECT_TITLE,
  REVIEW_ANSWER,
  ROUTER_ANSWER,
} from './fixture.mjs';

const ALL_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

function capabilities({ efforts = ALL_EFFORTS, adaptive = true, enabled = false, disabled = false, betweenTools = false } = {}) {
  const level = (name) => ({ supported: efforts.includes(name) });
  return {
    async_tools: { supported: true },
    batch: { supported: true },
    citations: { supported: true },
    code_execution: { supported: true },
    context_management: {
      supported: true,
      clear_thinking_20251015: { supported: true },
      clear_tool_uses_20250919: { supported: true },
      compact_20260112: { supported: true },
    },
    effort: { supported: efforts.length > 0, low: level('low'), medium: level('medium'), high: level('high'), xhigh: level('xhigh'), max: level('max') },
    image_input: { supported: true },
    pdf_input: { supported: true },
    server_tools: { supported: true, code_execution: { supported: true }, web_search: { supported: true } },
    structured_outputs: { supported: true },
    thinking: {
      supported: true,
      types: { adaptive: { supported: adaptive }, between_tools: { supported: betweenTools }, disabled: { supported: disabled }, enabled: { supported: enabled } },
    },
  };
}

/** Newest first, like the real Models API. */
export const MODELS = [
  {
    type: 'model',
    id: 'claude-opus-5-6',
    display_name: 'Claude Opus 5.6',
    created_at: '2026-12-21T00:00:00Z',
    lifecycle: 'active',
    line: 'opus',
    deprecated_at: null,
    retires_at: null,
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    capabilities: capabilities(),
  },
  {
    type: 'model',
    id: 'claude-sonnet-5-6',
    display_name: 'Claude Sonnet 5.6',
    created_at: '2026-12-21T00:00:00Z',
    lifecycle: 'active',
    line: 'sonnet',
    deprecated_at: null,
    retires_at: null,
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    capabilities: capabilities(),
  },
  {
    type: 'model',
    id: 'claude-fable-5-2',
    display_name: 'Claude Fable 5.2',
    created_at: '2026-11-18T00:00:00Z',
    lifecycle: 'active',
    line: 'fable',
    deprecated_at: null,
    retires_at: null,
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    capabilities: capabilities(),
  },
  {
    type: 'model',
    id: 'claude-opus-5-5',
    display_name: 'Claude Opus 5.5',
    created_at: '2026-10-28T00:00:00Z',
    lifecycle: 'active',
    line: 'opus',
    deprecated_at: null,
    retires_at: null,
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    capabilities: capabilities(),
  },
  {
    type: 'model',
    id: 'claude-sonnet-5-5',
    display_name: 'Claude Sonnet 5.5',
    created_at: '2026-10-14T00:00:00Z',
    lifecycle: 'active',
    line: 'sonnet',
    deprecated_at: null,
    retires_at: null,
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    capabilities: capabilities({ betweenTools: true }),
  },
  {
    type: 'model',
    id: 'claude-haiku-5-5',
    display_name: 'Claude Haiku 5.5',
    created_at: '2026-09-30T00:00:00Z',
    lifecycle: 'active',
    line: 'haiku',
    deprecated_at: null,
    retires_at: null,
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    capabilities: capabilities({ disabled: true }),
  },
];

// ───────────────────────────── SSE ─────────────────────────────

let seq = 0;
const nextId = (prefix) => `${prefix}_01E2e${String(++seq).padStart(6, '0')}${Math.random().toString(36).slice(2, 10)}`;

function chunk(text, size) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

/**
 * Serialise one assistant message as an SSE stream. `blocks` are
 * {type:'thinking', text} | {type:'text', text} | {type:'tool_use', name, input}.
 */
export function sseMessage({ model, blocks, stopReason, usage }) {
  const events = [];
  const emit = (type, data) => events.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  emit('message_start', {
    message: {
      id: nextId('msg'),
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      stop_details: null,
      usage: {
        input_tokens: usage.input,
        cache_creation_input_tokens: usage.cacheWrite ?? 0,
        cache_read_input_tokens: usage.cacheRead ?? 0,
        output_tokens: 1,
        service_tier: 'standard',
      },
    },
  });
  emit('ping', {});
  let output = 0;
  blocks.forEach((block, index) => {
    if (block.type === 'thinking') {
      emit('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
      for (const part of Array.isArray(block.text) ? block.text : chunk(block.text, 60)) {
        emit('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: part } });
        output += Math.ceil(part.length / 4);
      }
      emit('content_block_delta', { index, delta: { type: 'signature_delta', signature: `EqQBCkgIBxABGAIiQ${Buffer.from(nextId('sig')).toString('base64')}` } });
    } else if (block.type === 'text') {
      emit('content_block_start', { index, content_block: { type: 'text', text: '' } });
      for (const part of chunk(block.text, 48)) {
        emit('content_block_delta', { index, delta: { type: 'text_delta', text: part } });
        output += Math.ceil(part.length / 4);
      }
    } else if (block.type === 'tool_use') {
      const id = block.id ?? nextId('toolu');
      emit('content_block_start', { index, content_block: { type: 'tool_use', id, name: block.name, input: {} } });
      const json = JSON.stringify(block.input);
      for (const part of chunk(json, 160)) {
        emit('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: part } });
      }
      output += Math.ceil(json.length / 4);
    }
    emit('content_block_stop', { index });
  });
  emit('message_delta', {
    delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null },
    usage: {
      input_tokens: usage.input,
      cache_creation_input_tokens: usage.cacheWrite ?? 0,
      cache_read_input_tokens: usage.cacheRead ?? 0,
      output_tokens: Math.max(output, 8),
    },
  });
  emit('message_stop', {});
  return events.join('');
}

// ───────────────────────────── request analysis ─────────────────────────────

function systemText(body) {
  if (typeof body.system === 'string') return body.system;
  if (Array.isArray(body.system)) return body.system.map((b) => b?.text ?? '').join('\n');
  return '';
}

function contentBlocks(message) {
  return typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : Array.isArray(message.content) ? message.content : [];
}

/** All user-authored text of a conversation (tool results excluded). */
function userText(body) {
  const parts = [];
  for (const m of body.messages ?? []) if (m.role === 'user') for (const b of contentBlocks(m)) if (b.type === 'text') parts.push(b.text);
  return parts.join('\n');
}

/** The second run in the project: the user asked for the colour change. */
const isFollowup = (body) => userText(body).includes(FOLLOWUP_PROMPT);

function lastUserText(body) {
  const last = [...(body.messages ?? [])].reverse().find((m) => m.role === 'user');
  return last ? contentBlocks(last).filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '';
}

function toolUsesSoFar(body) {
  const names = [];
  for (const m of body.messages ?? []) {
    if (m.role !== 'assistant') continue;
    for (const b of contentBlocks(m)) if (b.type === 'tool_use') names.push(b.name);
  }
  return names;
}

function toolResults(body) {
  const results = [];
  for (const m of body.messages ?? []) {
    if (m.role !== 'user') continue;
    for (const b of contentBlocks(m)) if (b.type === 'tool_result') results.push(b);
  }
  return results;
}

function imageCount(body) {
  let n = 0;
  const visit = (blocks) => {
    for (const b of blocks) {
      if (b.type === 'image') n++;
      if (b.type === 'tool_result' && Array.isArray(b.content)) visit(b.content);
    }
  };
  for (const m of body.messages ?? []) visit(contentBlocks(m));
  return n;
}

/** Classify a /v1/messages body: which agent of the pipeline sent it. */
export function classify(body) {
  const system = systemText(body);
  const tools = (body.tools ?? []).map((t) => t.name);
  if (/You route requests in CodeVid Studio/.test(system)) return 'router';
  if (/You are the final reviewer at CodeVid Studio/.test(system)) return 'review';
  if (/You curate the shortcut library of CodeVid Studio/.test(system)) return 'librarian';
  if (tools.includes('write_file')) return 'builder';
  if (/short, evocative title/.test(lastUserText(body))) return 'title';
  return 'other';
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The mock. `log` collects every request (role, model, flags) for assertions; `hooks` let the test
 * hold a response (to screenshot the running state) or observe a request.
 */
export function createAnthropicMock({ apiKey, delays = {}, onRequest } = {}) {
  const log = [];
  const problems = [];
  const d = { router: 500, builder: [1800, 3500, 900], review: 700, librarian: 900, title: 300, other: 200, ...delays };

  function checkHeaders(req, entry) {
    const h = req.headers();
    // SDK 1.x sends the key as `Authorization: Bearer <key>`; older clients used `x-api-key`.
    const bearer = /^Bearer\s+(.+)$/i.exec(h.authorization ?? '')?.[1];
    if (bearer !== apiKey && h['x-api-key'] !== apiKey) {
      problems.push(`${entry.path}: API key header missing or wrong (sent: ${['authorization', 'x-api-key'].filter((k) => h[k]).join(', ') || 'none'})`);
    }
    if (!h['anthropic-version']) problems.push(`${entry.path}: anthropic-version header missing`);
    if (h['anthropic-dangerous-direct-browser-access'] !== 'true') problems.push(`${entry.path}: browser-access header missing`);
  }

  function cors(req) {
    const origin = req.headers().origin;
    return {
      'access-control-allow-origin': origin || '*',
      'access-control-expose-headers': 'request-id, retry-after, anthropic-ratelimit-requests-remaining',
      'request-id': nextId('req'),
    };
  }

  async function models(route, req, url) {
    const one = /^\/v1\/models\/(.+)$/.exec(url.pathname);
    if (one) {
      const m = MODELS.find((x) => x.id === decodeURIComponent(one[1]));
      if (!m) {
        return route.fulfill({
          status: 404,
          headers: { ...cors(req), 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: `model: ${one[1]}` } }),
        });
      }
      return route.fulfill({ status: 200, headers: { ...cors(req), 'content-type': 'application/json' }, body: JSON.stringify(m) });
    }
    const after = url.searchParams.get('after_id');
    const limit = Number(url.searchParams.get('limit') || 20);
    const start = after ? MODELS.findIndex((m) => m.id === after) + 1 : 0;
    const page = MODELS.slice(start, start + limit);
    const body = { data: page, has_more: start + limit < MODELS.length, first_id: page[0]?.id ?? null, last_id: page.at(-1)?.id ?? null };
    await delay(250);
    return route.fulfill({ status: 200, headers: { ...cors(req), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  function answerFor(role, body, entry) {
    const model = body.model;
    const json = (value) => ({ model, blocks: [{ type: 'text', text: JSON.stringify(value) }], stopReason: 'end_turn', usage: { input: 1800, cacheRead: 0 } });
    switch (role) {
      case 'router':
        return json(ROUTER_ANSWER);
      case 'review':
        return json(REVIEW_ANSWER);
      case 'librarian':
        return json(isFollowup(body) ? LIBRARIAN_NOTHING : LIBRARIAN_ANSWER);
      case 'title':
        return { model, blocks: [{ type: 'text', text: PROJECT_TITLE }], stopReason: 'end_turn', usage: { input: 120 } };
      case 'builder': {
        const used = toolUsesSoFar(body);
        if (isFollowup(body)) {
          // A small change: one edit_file on main.js, then a short summary.
          if (!used.includes('edit_file')) {
            entry.step = 'edit';
            return {
              model,
              blocks: [
                { type: 'thinking', text: 'Only the title gradient changes: swap PINK for CYAN in the title options.' },
                { type: 'text', text: FOLLOWUP_INTRO },
                { type: 'tool_use', name: 'edit_file', input: { path: 'main.js', find: FOLLOWUP_FIND, replace: FOLLOWUP_REPLACE } },
              ],
              stopReason: 'tool_use',
              usage: { input: 2_400, cacheRead: 15_200 },
            };
          }
          entry.step = 'followup-summary';
          return { model, blocks: [{ type: 'text', text: FOLLOWUP_SUMMARY }], stopReason: 'end_turn', usage: { input: 900, cacheRead: 17_400 } };
        }
        if (!used.includes('write_file')) {
          entry.step = 'write';
          return {
            model,
            blocks: [
              { type: 'thinking', text: BUILDER_THINKING },
              { type: 'text', text: BUILDER_INTRO },
              { type: 'tool_use', name: 'write_file', input: { path: 'index.html', content: INDEX_HTML } },
              { type: 'tool_use', name: 'write_file', input: { path: 'main.js', content: MAIN_JS } },
            ],
            stopReason: 'tool_use',
            usage: { input: 14_200, cacheWrite: 11_800 },
          };
        }
        if (!used.includes('run_preview')) {
          entry.step = 'preview';
          return {
            model,
            blocks: [
              { type: 'thinking', text: 'Files are in place. Checking the piece headlessly before handing it over.' },
              { type: 'text', text: BUILDER_AFTER_WRITE },
              { type: 'tool_use', name: 'run_preview', input: { duration: 8 } },
            ],
            stopReason: 'tool_use',
            usage: { input: 3_100, cacheRead: 11_800 },
          };
        }
        entry.step = 'summary';
        return {
          model,
          blocks: [
            { type: 'thinking', text: 'The preview ran cleanly and the frames look right. Summarising for the user.' },
            { type: 'text', text: BUILDER_SUMMARY },
          ],
          stopReason: 'end_turn',
          usage: { input: 6_400, cacheRead: 14_900 },
        };
      }
      default:
        return { model, blocks: [{ type: 'text', text: 'OK.' }], stopReason: 'end_turn', usage: { input: 50 } };
    }
  }

  async function messages(route, req, url) {
    let body;
    try {
      body = JSON.parse(req.postData() ?? '{}');
    } catch {
      problems.push('POST /v1/messages: body is not JSON');
      body = {};
    }
    const role = classify(body);
    const entry = {
      at: Date.now(),
      path: `${url.pathname}${url.search}`,
      role,
      model: body.model,
      stream: body.stream === true,
      thinking: body.thinking ?? null,
      effort: body.output_config?.effort ?? null,
      format: Boolean(body.output_config?.format),
      tools: (body.tools ?? []).map((t) => t.name),
      eagerTools: (body.tools ?? []).every((t) => t.eager_input_streaming === true),
      sampling: ['temperature', 'top_p', 'top_k'].filter((k) => k in body),
      images: imageCount(body),
      toolResults: toolResults(body).map((r) => ({
        isError: r.is_error === true,
        text: (Array.isArray(r.content) ? r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : String(r.content ?? '')).slice(0, 400),
        images: Array.isArray(r.content) ? r.content.filter((c) => c.type === 'image').length : 0,
      })),
      betas: req.headers()['anthropic-beta'] ?? null,
    };
    checkHeaders(req, entry);
    if (!entry.stream) problems.push(`${entry.path} (${role}): not a streaming request`);
    if (entry.sampling.length) problems.push(`${entry.path} (${role}): sends ${entry.sampling.join(', ')}`);
    const answer = answerFor(role, body, entry);
    log.push(entry);
    await onRequest?.(entry, body);
    const wait = role === 'builder' ? d.builder[{ write: 0, preview: 1, summary: 2 }[entry.step]] ?? 900 : d[role] ?? d.other;
    await delay(wait);
    return route.fulfill({
      status: 200,
      headers: { ...cors(req), 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
      body: sseMessage(answer),
    });
  }

  async function handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    try {
      if (req.method() === 'GET' && url.pathname.startsWith('/v1/models')) {
        checkHeaders(req, { path: url.pathname });
        log.push({ at: Date.now(), path: `${url.pathname}${url.search}`, role: 'models' });
        return await models(route, req, url);
      }
      if (req.method() === 'POST' && url.pathname === '/v1/messages') return await messages(route, req, url);
      problems.push(`unexpected ${req.method()} ${url.pathname}`);
      return await route.fulfill({
        status: 404,
        headers: { ...cors(req), 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'Not found' } }),
      });
    } catch (e) {
      problems.push(`mock failed on ${req.method()} ${url.pathname}: ${e?.message ?? e}`);
      try {
        await route.abort();
      } catch {
        // page gone
      }
    }
  }

  return { handle, log, problems };
}
