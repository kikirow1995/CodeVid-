/** Connection: the viewer's Claude account inside the Claude app; elsewhere an Anthropic API key and an optional base URL. */
import { ExternalLink, KeyRound, PlugZap, ShieldCheck, Sparkles } from 'lucide-preact';
import { actions } from '../../../app/actions';
import { connectionState, inClaudeApp, online, settings } from '../../../app/state';
import { Badge, Button } from '../../kit';
import { attempt } from '../../shell/guard';
import { connectionKeyStatus } from '../connection-status';
import { EndpointField, Group, Note, Panel, Row } from '../parts';
import { ANTHROPIC_KEY_URL, API_CREDITS_URL, looksLikeAnthropicKey } from '../providers-catalog';
import { SecretField, StatusLine } from '../SecretField';
import { SharedOriginNote } from '../SharedOriginNote';

export function connectionBadge(): { tone: 'success' | 'danger' | 'neutral' | 'teal'; label: string } {
  const c = connectionState.value;
  switch (c.status) {
    case 'ok':
      return { tone: 'success', label: 'Connected' };
    case 'checking':
      return { tone: 'teal', label: 'Checking…' };
    case 'error':
      return { tone: 'danger', label: "Can't connect" };
    default:
      return { tone: 'neutral', label: 'Not connected' };
  }
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export function ConnectionSection() {
  const s = settings.value;
  const inClaude = inClaudeApp.value;
  const badge = connectionBadge();

  return (
    <Group id="connection" icon={PlugZap} title="Connection" lead="How CodeVid talks to Claude." aside={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      <Panel>{inClaude ? <ClaudeAccount /> : <ApiKey />}</Panel>
      {!inClaude && <SharedOriginNote />}
      <Note icon={inClaude ? KeyRound : Sparkles}>
        {inClaude ? 'To use an API key instead, open CodeVid in your browser.' : 'CodeVid also has a version that opens inside the Claude app and runs on your Claude account, without a key.'}
      </Note>
      {!inClaude && (
        <details class="st-advanced">
          <summary>Advanced</summary>
          <Panel>
            <div class="st-row st-row--stack">
              <EndpointField
                id="st-base-url"
                label="API base URL"
                value={s.connection.baseUrl}
                placeholder="https://api.anthropic.com"
                help="Leave empty to use https://api.anthropic.com. Only for gateways that speak the Anthropic API: your API key is sent to this address."
                onSave={(url) => attempt(() => actions.updateSettings({ connection: { baseUrl: url } }), "Couldn't save the address")}
              />
            </div>
          </Panel>
        </details>
      )}
    </Group>
  );
}

function ClaudeAccount() {
  const status = connectionKeyStatus();
  const checking = connectionState.value.status === 'checking';
  return (
    <>
      <Row label="Your Claude account" hint="Builds run on your Claude plan and count toward its usage limits. Claude asks your permission the first time.">
        <Button size="sm" loading={checking} disabled={!online.value} onClick={() => void attempt(() => actions.testConnection({ ask: true }), "Couldn't check access")}>
          Check
        </Button>
      </Row>
      {status && (
        <div class="st-row st-row--status">
          <StatusLine status={status} />
        </div>
      )}
    </>
  );
}

function ApiKey() {
  const s = settings.value;
  const custom = hostOf(s.connection.baseUrl);
  return (
    <>
      <div class="st-row st-row--stack">
        <SecretField
          id="st-api-key"
          label="Anthropic API key"
          value={s.connection.apiKey}
          placeholder="sk-ant-…"
          noun="your Anthropic API key"
          warn={(k) => (custom || looksLikeAnthropicKey(k) ? null : 'Anthropic keys start with "sk-ant-". Check you copied the whole key.')}
          status={connectionKeyStatus()}
          onSave={(k) => attempt(() => actions.setApiKey(k), "Couldn't save the key")}
          onTest={() => attempt(() => actions.testConnection(), "Couldn't test the key")}
          onRemove={() => attempt(() => actions.setApiKey(undefined), "Couldn't remove the key")}
        />
      </div>
      <div class="st-row st-row--stack">
        <ul class="st-facts">
          <li>
            <ShieldCheck size={16} aria-hidden="true" />
            <span>
              Stored only on this device and sent only to {custom ? <strong>{custom}</strong> : 'Anthropic'}. Never included in exports or shared files.
            </span>
          </li>
          <li>
            <KeyRound size={16} aria-hidden="true" />
            <span>
              API usage is billed per token. Claude Max, Ultra and Team plans include{' '}
              <a class="st-link" href={API_CREDITS_URL} target="_blank" rel="noopener noreferrer">
                monthly API credits
              </a>{' '}
              you can claim on claude.ai.
            </span>
          </li>
        </ul>
        <a class="st-link" href={ANTHROPIC_KEY_URL} target="_blank" rel="noopener noreferrer">
          Create a key in the Claude Console <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
    </>
  );
}
