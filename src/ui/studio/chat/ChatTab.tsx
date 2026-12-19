/**
 * Chat feed: messages interleaved with live run cards. Re-renders the list only when its structure
 * changes; each run card subscribes to its own run. Follows new content only while the user is at
 * the bottom ("Jump to latest" otherwise).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ArrowDown, Sparkles } from 'lucide-preact';
import type { Project } from '../../../types';
import { currentProject, currentRuns } from '../../../app/state';
import { buildFeed, runsWithSummaryMessage, type FeedItem } from '../lib/feed';
import { useStableComputed } from '../lib/reactive';
import { kindLabel } from '../lib/run-format';
import { latestRunBrief } from '../run-signals';
import { chatJumpRequest, chatScroll, composerDraft } from '../store';
import { suggestionsFor } from '../composer/suggestions';
import { MessageBubble } from './MessageBubble';
import { RunCard } from './RunCard';
import { RatingBar } from './RatingBar';
import './chat.css';

const sameFeed = (a: FeedItem[], b: FeedItem[]) =>
  a.length === b.length && a.every((x, i) => x.key === b[i].key && (x.type !== 'message' || x.message === (b[i] as typeof x).message));

const NEAR_BOTTOM_PX = 56;
/** A scroll this soon after a touch, wheel, key or pointer press is the reader's own. */
const USER_SCROLL_MS = 700;

export function ChatTab({ project }: { project: Project }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const items = useStableComputed(() => {
    const p = currentProject.value;
    return buildFeed(p?.messages ?? [], currentRuns.value);
  }, sameFeed).value;
  const latest = latestRunBrief.value;
  const summarized = useMemo(() => runsWithSummaryMessage(project.messages), [project.messages]);
  // An empty project shows ideas from the top; following the bottom starts with the first message.
  const empty = useRef(items.length === 0);
  empty.current = items.length === 0;

  // Restore the scroll position for this project; remember it when leaving the tab.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const saved = chatScroll.get(project.id);
    stick.current = saved ? saved.stick : true;
    if (!empty.current) el.scrollTop = !saved || saved.stick ? el.scrollHeight : saved.top;
    return () => {
      chatScroll.set(project.id, { top: el.scrollTop, stick: stick.current });
    };
  }, [project.id]);

  // Follow growth (streamed text, new cards, keyboard/composer resizes) while stuck to the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (empty.current) return;
      if (stick.current) el.scrollTop = el.scrollHeight;
      else setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > NEAR_BOTTOM_PX);
    });
    ro.observe(content);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const jump = (smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = true;
    setShowJump(false);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  // "Show progress" from the top bar: handle requests made after this tab mounted.
  const jumpSeq = chatJumpRequest.value;
  const handledJump = useRef(jumpSeq);
  useEffect(() => {
    if (jumpSeq === handledJump.current) return;
    handledJump.current = jumpSeq;
    jump();
  }, [jumpSeq]);

  // Only the reader scrolling up stops following: the browser also scrolls on its own (scroll
  // anchoring when cards above resize, clamping when a card collapses) before the resize observer runs.
  const userAt = useRef(-Infinity);
  const markUser = () => {
    userAt.current = performance.now();
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const opts = { passive: true } as const;
    const kinds = ['wheel', 'touchstart', 'touchmove', 'pointerdown'] as const;
    for (const k of kinds) el.addEventListener(k, markUser, opts);
    return () => {
      for (const k of kinds) el.removeEventListener(k, markUser);
    };
  }, []);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || empty.current) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (atBottom) stick.current = true;
    else if (performance.now() - userAt.current < USER_SCROLL_MS) stick.current = false;
    setShowJump(!stick.current && !atBottom);
  };

  const showRating = !!latest?.done;

  return (
    <>
      <div ref={scrollRef} class="sd-scroll sd-chat" onScroll={onScroll} onKeyDown={markUser}>
        <div ref={contentRef} class="sd-pad sd-feed" role="log" aria-live="polite" aria-relevant="additions">
          {items.length === 0 ? (
            <EmptyChat project={project} />
          ) : (
            items.map((it) =>
              it.type === 'message' ? (
                <MessageBubble key={it.key} message={it.message} projectId={project.id} />
              ) : (
                <RunCard key={it.key} runId={it.runId} summarized={summarized.has(it.runId)} defaultOpen={it.runId === latest?.id} />
              ),
            )
          )}
          {showRating && <RatingBar project={project} />}
        </div>
      </div>
      {showJump && (
        <button type="button" class="sd-jump" onClick={() => jump()}>
          <ArrowDown size={16} aria-hidden="true" />
          Jump to latest
        </button>
      )}
    </>
  );
}

function EmptyChat({ project }: { project: Project }) {
  const draft = composerDraft(project.id);
  const ideas = suggestionsFor(project.kind);
  return (
    <div class="sd-hello">
      <h2 class="sd-section-title sd-hello__title">
        <Sparkles size={14} aria-hidden="true" /> Ideas to start with
      </h2>
      <div class="sd-hello__ideas" role="list" aria-label="Ideas">
        {ideas.map((idea) => (
          <button
            key={idea}
            type="button"
            role="listitem"
            class="sd-idea"
            onClick={() => {
              draft.value = { ...draft.value, text: idea };
              requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.sd-composer textarea')?.focus());
            }}
          >
            {idea}
          </button>
        ))}
      </div>
      <p class="sd-hello__sub">
        Or describe your own {project.kind === 'auto' ? 'video, motion graphic, scene, short movie, game or 3D world' : kindLabel(project.kind).toLowerCase()} below. Attach reference images or audio with the paperclip.
      </p>
    </div>
  );
}
