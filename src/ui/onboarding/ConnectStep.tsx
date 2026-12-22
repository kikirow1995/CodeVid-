/** Step 2: connect Claude — the viewer's Claude account (inside the Claude app) or an Anthropic API key. */
import { CreditCard, ExternalLink, KeyRound, Lock, ShieldCheck, Sparkles } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import type { LucideIcon } from 'lucide-preact';
import { actions } from '../../app/actions';
import { activeModels, connectionState, inClaudeApp, modelsState, settings } from '../../app/state';
import { Button, cx } from '../kit';
import { attempt, tick } from '../shell/guard';
import { connectionKeyStatus } from '../settings/connection-status';
import { SecretField, StatusLine } from '../settings/SecretField';
import { SharedOriginNote } from '../settings/SharedOriginNote';
import { ANTHROPIC_KEY_URL, API_CREDITS_URL, looksLikeAnthropicKey } from '../settings/providers-catalog';
import { newestPerFamily } from '../settings/model-groups';

export function ConnectStep() {
  const s = settings.value;
  const inClaude = inClaudeApp.value;
  const mode = s.connection.mode === 'claude-app' && inClaude ? 'claude-app' : 'api';

  const choose = (m: 'api' | 'claude-app') => {
    if (m === mode) return;
    tick('light');
    void attempt(() => actions.updateSettings({ connection: { mode: m } }), "Couldn't switch the connection");
  };

  return (
    <div class="ob-step ob-connect">
      <h1 class="ob-title" tabIndex={-1}>
        Connect Claude
      </h1>
      <p class="ob-lead">Claude plans, writes, animates and tests everything CodeVid makes.</p>

      <div class="ob-options" role={inClaude ? 'radiogroup' : undefined} aria-label={inClaude ? 'How to connect' : undefined}>
        {inClaude && (
          <Option icon={Sparkles} title="Use my Claude account" subtitle="Runs on your Claude plan. No key needed." selected={mode === 'claude-app'} onSelect={() => choose('claude-app')} badge="Easiest">
            <ClaudeAccountDetails />
          </Option>
        )}
        <Option
          icon={KeyRound}
          title="Use an API key"
          subtitle="Works anywhere, including the installed app."
          selected={mode === 'api'}
          onSelect={() => choose('api')}
          single={!inClaude}
        >
          <ApiKeyDetails />
        </Option>
      </div>
    </div>
  );
}

function Option({
  icon: Icon,
  title,
  subtitle,
  selected,
  onSelect,
  children,
  badge,
  single,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  selected: boolean;
  onSelect: () => void;
  children: ComponentChildren;
  badge?: string;
  /** The only option: no radio affordance. */
  single?: boolean;
}) {
  return (
    <div class={cx('ob-option', selected && 'ob-option--selected', single && 'ob-option--single')}>
      {single ? (
        <div class="ob-option__head">
          <span class="ob-option__icon">
            <Icon size={20} aria-hidden="true" />
          </span>
          <span class="ob-option__titles">
            <strong>{title}</strong>
            <span>{subtitle}</span>
          </span>
        </div>
      ) : (
        <button type="button" class="ob-option__head" role="radio" aria-checked={selected} onClick={onSelect}>
          <span class="ob-option__icon">
            <Icon size={20} aria-hidden="true" />
          </span>
          <span class="ob-option__titles">
            <strong>
              {title}
              {badge && <span class="ob-option__badge">{badge}</span>}
            </strong>
            <span>{subtitle}</span>
          </span>
          <span class="ob-option__radio" aria-hidden="true" />
        </button>
      )}
      {selected && <div class="ob-option__body">{children}</div>}
    </div>
  );
}

function ClaudeAccountDetails() {
  const status = connectionKeyStatus();
  return (
    <div class="ob-details">
      <ul class="ob-facts">
        <li>
          <ShieldCheck size={16} aria-hidden="true" />
          The first time CodeVid builds something, Claude asks your permission to use your account.
        </li>
        <li>
          <Sparkles size={16} aria-hidden="true" />
          Usage counts toward your Claude plan's limits. Very large productions work best with an API key.
        </li>
      </ul>
      <div class="ob-inline-actions">
        <Button size="sm" onClick={() => void attempt(() => actions.testConnection(), "Couldn't check access")} loading={connectionState.value.status === 'checking'}>
          Check access
        </Button>
      </div>
      {status && <StatusLine status={status} />}
    </div>
  );
}

function ApiKeyDetails() {
  const key = settings.value.connection.apiKey;
  return (
    <div class="ob-details">
      <SecretField
        id="ob-api-key"
        label="Anthropic API key"
        value={key}
        placeholder="sk-ant-…"
        noun="your Anthropic API key"
        warn={(k) => (looksLikeAnthropicKey(k) ? null : 'Anthropic keys start with "sk-ant-". Check you copied the whole key.')}
        status={connectionKeyStatus()}
        onSave={(k) => attempt(() => actions.setApiKey(k), "Couldn't save the key")}
        onTest={() => attempt(() => actions.testConnection(), "Couldn't test the key")}
        onRemove={() => attempt(() => actions.setApiKey(undefined), "Couldn't remove the key")}
      />
      {key && connectionState.value.status === 'ok' && <ModelsFound />}
      <a class="st-link ob-keylink" href={ANTHROPIC_KEY_URL} target="_blank" rel="noopener noreferrer">
        Create a key in the Claude Console <ExternalLink size={14} aria-hidden="true" />
      </a>
      <ul class="ob-facts">
        <li>
          <Lock size={16} aria-hidden="true" />
          Your key is stored only on this device and sent only to Anthropic.
        </li>
        <li>
          <CreditCard size={16} aria-hidden="true" />
          <span>
            API usage is billed per token. Claude Max, Ultra and Team plans include{' '}
            <a class="st-link" href={API_CREDITS_URL} target="_blank" rel="noopener noreferrer">
              monthly API credits
            </a>{' '}
            you can claim on claude.ai.
          </span>
        </li>
      </ul>
      <SharedOriginNote />
    </div>
  );
}

function ModelsFound() {
  const list = activeModels.value;
  // Only the account's live list: the built-in fallback would show models that are about to change.
  // The count is in the status line above; this names the newest model of each family.
  if (modelsState.value.source !== 'api' || list.length === 0) return null;
  const names = newestPerFamily(list)
    .slice(0, 4)
    .map((m) => m.displayName.replace(/^Claude\s+/i, ''));
  if (names.length === 0) return null;
  return (
    <ul class="ob-models" aria-label="Newest models on your account">
      {names.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}
