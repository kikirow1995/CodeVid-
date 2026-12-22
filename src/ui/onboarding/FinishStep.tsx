/** Step 4: summary of what's connected, then into the app. */
import type { ComponentChildren } from 'preact';
import { CircleCheck, CircleDashed, HardDrive, Plus, Sparkles, Wand } from 'lucide-preact';
import { activeModels, connectionState, inClaudeApp, savesToAccount, settings } from '../../app/state';
import { cx, pluralize } from '../kit';
import { BrandMark } from '../shell/Brand';
import { providerCatalog } from '../settings/providers-catalog';
import { isConnected } from './flow';

export function FinishStep() {
  const s = settings.value;
  const connected = isConnected(s, connectionState.value.status, inClaudeApp.value);
  const providers = providerCatalog().filter((p) => s.providers.keys[p.id]);
  const modelCount = activeModels.value.length;
  const inClaude = inClaudeApp.value;

  const claudeText = connected
    ? s.connection.mode === 'claude-app'
      ? 'Using your Claude account'
      : `Connected with your API key${modelCount ? ` · ${pluralize(modelCount, 'model')}` : ''}`
    : (inClaude && connectionState.value.message) || 'Not connected yet. Add a key in Settings to start building.';

  return (
    <div class="ob-step ob-finish">
      <div class="ob-finish__burst" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} class="ob-spark" style={{ '--i': String(i) }} />
        ))}
        <BrandMark size={76} />
      </div>
      <h1 class="ob-title" tabIndex={-1}>
        {connected ? "You're all set" : 'Almost there'}
      </h1>
      <ul class="ob-checklist">
        <Check ok={connected} icon={Sparkles} title="Claude">
          {claudeText}
        </Check>
        <Check ok={inClaude || providers.length > 0} soft icon={Wand} title={inClaude ? 'Graphics and sound' : 'Realistic media'}>
          {providers.length > 0 ? providers.map((p) => p.name).join(', ') : `Built-in graphics, music and sound.${inClaude ? '' : ' Add providers any time.'}`}
        </Check>
        <Check ok icon={HardDrive} title="Private by design">
          {savesToAccount.value ? 'Projects are saved to your Claude account, where only you can see them.' : 'Projects stay on this device.'}
          {inClaude ? '' : ' Keys only go to the services you chose.'}
        </Check>
      </ul>
      <p class="ob-tip">
        Tip: tap{' '}
        <span class="ob-tip__plus" aria-label="Create">
          <Plus size={14} strokeWidth={3} aria-hidden="true" />
        </span>{' '}
        anywhere to start a new project.
      </p>
    </div>
  );
}

function Check({ ok, soft, icon: Icon, title, children }: { ok: boolean; soft?: boolean; icon: typeof Sparkles; title: string; children: ComponentChildren }) {
  return (
    <li class={cx('ob-check', ok ? 'ob-check--ok' : soft ? 'ob-check--soft' : 'ob-check--todo')}>
      <span class="ob-check__icon">
        <Icon size={18} aria-hidden="true" />
      </span>
      <span class="ob-check__text">
        <strong>{title}</strong>
        <span>{children}</span>
      </span>
      {ok ? <CircleCheck size={20} class="ob-check__state" aria-label="Done" /> : <CircleDashed size={20} class="ob-check__state" aria-label={soft ? 'Optional' : 'To do'} />}
    </li>
  );
}
