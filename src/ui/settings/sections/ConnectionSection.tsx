/** Connection: Claude account (inside the Claude app) or an Anthropic API key, plus a custom base URL. */
import { ExternalLink, KeyRound, PlugZap, ShieldCheck, Sparkles } from 'lucide-preact';
import { actions } from '../../../app/actions';
import { connectionState, inClaudeApp, online, settings } from '../../../app/state';
import { Badge, Button, Segmented } from '../../kit';
import { attempt, tick } from '../../shell/guard';
import { connectionKeyStatus } from '../connection-status';
import { EndpointField, Group, Note, Panel, Row } from '../parts';
import { ANTHROPIC_KEY_URL, looksLikeAnthropicKey } from '../providers-catalog';
import { SecretField, StatusLine } from '../SecretField';
import { SharedOriginNote } from '../SharedOriginNote';

type Mode = 'api' | 'claude-app';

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
  const mode: Mode = s.connection.mode === 'claude-app' && inClaude ? 'claude-app' : 'api';
  const badge = connectionBadge();

  const choose = (m: Mode) => {
    if (m === mode) return;
    tick('light');
    void attempt(() => actions.updateSettings({ connection: { mode: m } }), "Couldn't switch the connection");
  };

  return (
    <Group id="connection" icon={PlugZap} title="Connection" lead="How CodeVid talks to Claude." aside={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      <Panel>
        {inClaude && (
          <Row label="Connect with" stack>
            <Segmented<Mode>
              label="Connect with"
              value={mode}
              onChange={choose}
              options={[
                { value: 'claude-app', label: 'Claude account', icon: Sparkles },
                { value: 'api', label: 'API key', icon: KeyRound },
              ]}
            />
          </Row>
        )}
        {mode === 'claude-app' ? <ClaudeAccount /> : <ApiKey />}
      </Panel>
      {mode === 'api' && <SharedOriginNote />}
      {!inClaude && (
        <Note icon={Sparkles}>Opened inside the Claude app, CodeVid can also run on your Claude account instead of a key.</Note>
      )}
      {mode === 'api' && (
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
        <Button size="sm" loading={checking} disabled={!online.value} onClick={() => void attempt(() => actions.testConnection(), "Couldn't check access")}>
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
            <span>API usage is billed per token by Anthropic, separately from any Claude subscription.</span>
          </li>
        </ul>
        <a class="st-link" href={ANTHROPIC_KEY_URL} target="_blank" rel="noopener noreferrer">
          Create a key in the Claude Console <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
    </>
  );
}
