/** Step 2: connect Claude — the viewer's account inside the Claude app, an Anthropic API key elsewhere. */
import { CreditCard, ExternalLink, KeyRound, Lock, ShieldCheck, Sparkles } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import type { LucideIcon } from 'lucide-preact';
import { actions } from '../../app/actions';
import { activeModels, connectionState, inClaudeApp, modelsState, settings } from '../../app/state';
import { Button } from '../kit';
import { attempt } from '../shell/guard';
import { connectionKeyStatus } from '../settings/connection-status';
import { SecretField, StatusLine } from '../settings/SecretField';
import { SharedOriginNote } from '../settings/SharedOriginNote';
import { ANTHROPIC_KEY_URL, API_CREDITS_URL, looksLikeAnthropicKey } from '../settings/providers-catalog';
import { newestPerFamily } from '../settings/model-groups';

export function ConnectStep() {
  return (
    <div class="ob-step ob-connect">
      <h1 class="ob-title" tabIndex={-1}>
        Connect Claude
      </h1>
      <p class="ob-lead">Claude plans, writes, animates and tests everything CodeVid makes.</p>
      {inClaudeApp.value ? (
        <>
          <Method icon={Sparkles} title="Use my Claude account" subtitle="Runs on your Claude plan. No key needed.">
            <ClaudeAccountDetails />
          </Method>
          <p class="ob-footnote">Inside Claude, CodeVid can only reach Claude. To use an API key or other AI services, open CodeVid in your browser.</p>
        </>
      ) : (
        <Method icon={KeyRound} title="Use an API key" subtitle="Any model your Anthropic account can use.">
          <ApiKeyDetails />
        </Method>
      )}
    </div>
  );
}

function Method({ icon: Icon, title, subtitle, children }: { icon: LucideIcon; title: string; subtitle: string; children: ComponentChildren }) {
  return (
    <div class="ob-method">
      <div class="ob-method__head">
        <span class="ob-method__icon">
          <Icon size={20} aria-hidden="true" />
        </span>
        <span class="ob-method__titles">
          <strong>{title}</strong>
          <span>{subtitle}</span>
        </span>
      </div>
      <div class="ob-method__body">{children}</div>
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
          Claude asks your permission once: now, or when you build something for the first time.
        </li>
        <li>
          <Sparkles size={16} aria-hidden="true" />
          Usage counts toward your Claude plan's limits. Very large productions work best in your browser, with an API key.
        </li>
      </ul>
      <div class="ob-inline-actions">
        <Button size="sm" onClick={() => void attempt(() => actions.testConnection({ ask: true }), "Couldn't check access")} loading={connectionState.value.status === 'checking'}>
          Allow access now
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
