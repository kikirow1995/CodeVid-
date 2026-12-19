/** One agent in a run card: role, model, status, streamed text tail, thinking, tool calls. Memoized per agent. */
import { memo } from 'preact/compat';
import { useState } from 'preact/hooks';
import { Brain, Check, ChevronDown, ChevronRight, CircleX, Ban } from 'lucide-preact';
import type { AgentState, ModelInfo, ToolCallState } from '../../../types';
import { Spinner, cx } from '../../kit';
import { codeTail, describeToolCall, effortLabel, shortModelName, textTail } from '../lib/run-format';
import { ROLE_ICONS, TOOL_ICONS } from './icons';

const VISIBLE_CALLS = 3;

/** Everything the row renders, as a cheap string — rows re-render only when it changes. */
export function agentRenderKey(a: AgentState, showThinking: boolean): string {
  const last = a.toolCalls[a.toolCalls.length - 1];
  return [
    a.id,
    a.status,
    a.model,
    a.effort ?? '',
    a.title,
    a.text.length,
    showThinking ? a.thinking.length : -1,
    a.toolCalls.length,
    last ? `${last.id}:${last.status}:${last.inputPreview.length}:${last.summary ?? ''}` : '',
    a.toolCalls.reduce((n, c) => n + (c.status === 'done' ? 1 : c.status === 'error' ? 1000 : 0), 0),
    a.error ?? '',
  ].join('|');
}

interface Props {
  agent: AgentState;
  showThinking: boolean;
  models: readonly ModelInfo[];
}

function AgentRowImpl({ agent, showThinking, models }: Props) {
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [allCalls, setAllCalls] = useState(false);
  const Icon = ROLE_ICONS[agent.role];
  const active = agent.status === 'running';
  const calls = allCalls ? agent.toolCalls : agent.toolCalls.slice(-VISIBLE_CALLS);
  const hidden = agent.toolCalls.length - calls.length;
  const tail = agent.text ? textTail(agent.text, active ? 240 : 180) : '';

  return (
    <li class={cx('sd-agent', `sd-agent--${agent.status}`)}>
      <div class="sd-agent__icon" aria-hidden="true">
        <Icon size={16} />
      </div>
      <div class="sd-agent__body">
        <div class="sd-agent__head">
          <span class="sd-agent__title">{agent.title}</span>
          <span class="sd-agent__model">
            {shortModelName(agent.model, models)}
            {agent.effort ? ` · ${effortLabel(agent.effort).toLowerCase()}` : ''}
          </span>
          <AgentStatus agent={agent} />
        </div>
        {tail && <p class={cx('sd-agent__text', active && 'sd-agent__text--live')}>{tail}</p>}
        {agent.error && <p class="sd-agent__error">{agent.error}</p>}
        {showThinking && agent.thinking.trim() && (
          <div class="sd-agent__thinking">
            <button type="button" class="sd-agent__toggle" aria-expanded={thinkingOpen} onClick={() => setThinkingOpen(!thinkingOpen)}>
              {thinkingOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
              <Brain size={14} aria-hidden="true" />
              {active && !agent.text && !agent.toolCalls.some((c) => c.status === 'streaming') ? 'Thinking…' : 'Thinking'}
            </button>
            {thinkingOpen && <p class="sd-agent__thought">{textTail(agent.thinking, 900)}</p>}
          </div>
        )}
        {agent.toolCalls.length > 0 && (
          <ul class="sd-calls">
            {hidden > 0 && (
              <li>
                <button type="button" class="sd-agent__toggle" onClick={() => setAllCalls(true)}>
                  <ChevronRight size={14} aria-hidden="true" />
                  {hidden} earlier {hidden === 1 ? 'step' : 'steps'}
                </button>
              </li>
            )}
            {calls.map((c) => (
              <ToolCallRow key={c.id} call={c} />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

function AgentStatus({ agent }: { agent: AgentState }) {
  switch (agent.status) {
    case 'running':
      return (
        <span class="sd-agent__status sd-agent__status--running">
          <Spinner size={12} label="Working" />
        </span>
      );
    case 'done':
      return (
        <span class="sd-agent__status sd-agent__status--done" aria-label="Done">
          <Check size={14} aria-hidden="true" />
        </span>
      );
    case 'error':
      return (
        <span class="sd-agent__status sd-agent__status--error" aria-label="Failed">
          <CircleX size={14} aria-hidden="true" />
        </span>
      );
    case 'cancelled':
      return (
        <span class="sd-agent__status" aria-label="Cancelled">
          <Ban size={14} aria-hidden="true" />
        </span>
      );
    default:
      return <span class="sd-agent__status sd-agent__status--queued">Queued</span>;
  }
}

function ToolCallRow({ call }: { call: ToolCallState }) {
  const v = describeToolCall(call);
  const Icon = TOOL_ICONS[v.kind];
  const live = call.status === 'streaming' || call.status === 'running';
  const label = call.summary && !live ? call.summary : `${v.verb}${v.target ? ` ${v.target}` : ''}${live ? '…' : ''}`;
  const code = live && v.code ? codeTail(v.code, 7) : '';
  const secs = call.endedAt ? (call.endedAt - call.startedAt) / 1000 : undefined;
  return (
    <li class={cx('sd-call', `sd-call--${call.status}`)}>
      <div class="sd-call__line">
        <span class="sd-call__icon" aria-hidden="true">
          {live ? <Spinner size={11} label="" /> : call.status === 'error' ? <CircleX size={13} /> : <Icon size={13} />}
        </span>
        <span class="sd-call__label">{label}</span>
        {secs !== undefined && secs >= 1 && <span class="sd-call__ms">{secs < 10 ? secs.toFixed(1) : Math.round(secs)}s</span>}
      </div>
      {code && (
        <pre class="sd-call__code" aria-label={`Live preview of ${v.target ?? 'the file'}`}>
          <code>{code}</code>
        </pre>
      )}
    </li>
  );
}

export const AgentRow = memo(AgentRowImpl, (a, b) => a.showThinking === b.showThinking && a.models === b.models && agentRenderKey(a.agent, a.showThinking) === agentRenderKey(b.agent, b.showThinking));
