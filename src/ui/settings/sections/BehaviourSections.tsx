/** Learning, Quality and Interface: simple switches and a slider. */
import { ChevronRight, GraduationCap, MonitorSmartphone, ScanEye } from 'lucide-preact';
import { settings } from '../../../app/state';
import { Badge, Slider } from '../../kit';
import { navigate } from '../../shell/navigation';
import { badgeText, pendingShortcutCount } from '../../shell/pending-shortcuts';
import { Group, Panel, ToggleRow } from '../parts';
import { saveSettings, useDraftValue } from '../save';

export function LearningSection() {
  const l = settings.value.learning;
  const pending = pendingShortcutCount.value;
  return (
    <Group id="learning" icon={GraduationCap} title="Learning" lead="CodeVid gets better at what you make by saving what worked as shortcuts.">
      <Panel>
        <ToggleRow
          label="Learn from builds"
          description="After each build, reusable techniques are saved as shortcuts so similar requests get faster and better."
          checked={l.autoLearn}
          onChange={(v) => saveSettings({ learning: { autoLearn: v } })}
        />
        <ToggleRow
          label="Review new shortcuts first"
          description="New shortcuts wait in the Shortcuts inbox until you approve them."
          checked={l.requireApproval}
          disabled={!l.autoLearn}
          onChange={(v) => saveSettings({ learning: { requireApproval: v } })}
        />
        <button type="button" class="st-row st-row--link" onClick={() => navigate({ name: 'shortcuts' })}>
          <span class="st-row__text">
            <span class="st-row__label">Open Shortcuts</span>
            <span class="st-row__hint">{pending > 0 ? 'Shortcuts are waiting for your review' : 'See, edit and share what CodeVid has learned'}</span>
          </span>
          {pending > 0 && <Badge tone="accent">{badgeText(pending)}</Badge>}
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </Panel>
    </Group>
  );
}

const MAX_FIX_ROUNDS = 4;

function fixRoundsLabel(n: number): string {
  if (n === 0) return 'Off';
  return n === 1 ? '1 round' : `${n} rounds`;
}

export function QualitySection() {
  const qa = settings.value.qa;
  const saved = Math.min(MAX_FIX_ROUNDS, Math.max(0, qa.maxFixRounds));
  const [rounds, setRounds] = useDraftValue(saved, (n) => saveSettings({ qa: { maxFixRounds: n } }));
  return (
    <Group id="quality" icon={ScanEye} title="Quality" lead="Checks that run after a build so problems get fixed before you see them.">
      <Panel>
        <ToggleRow
          label="Visual check"
          description="Plays the result, takes screenshots and has Claude look for anything broken or ugly."
          checked={qa.visualCheck}
          onChange={(v) => saveSettings({ qa: { visualCheck: v } })}
        />
        <div class="st-row st-row--stack">
          <Slider label="Automatic fix rounds" value={rounds} min={0} max={MAX_FIX_ROUNDS} onChange={setRounds} format={fixRoundsLabel} />
          <span class="st-row__hint">More rounds catch more problems but take longer and use more tokens.</span>
        </div>
      </Panel>
    </Group>
  );
}

const supportsVibration = () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
const supportsWakeLock = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;

export function InterfaceSection() {
  const ui = settings.value.ui;
  return (
    <Group id="interface" icon={MonitorSmartphone} title="Interface" lead="How the studio behaves on this device.">
      <Panel>
        <ToggleRow
          label="Show Claude's thinking"
          description="Follow the reasoning live while agents work."
          checked={ui.showThinking}
          onChange={(v) => saveSettings({ ui: { showThinking: v } })}
        />
        <ToggleRow
          label="Haptics"
          description={supportsVibration() ? 'Gentle vibrations on taps and when builds finish.' : "This device or browser doesn't support vibration."}
          checked={ui.haptics}
          onChange={(v) => saveSettings({ ui: { haptics: v } })}
        />
        <ToggleRow
          label="Keep screen awake while building"
          description={supportsWakeLock() ? 'Stops your phone from sleeping in the middle of a build.' : "This browser can't keep the screen awake."}
          checked={ui.keepAwake}
          onChange={(v) => saveSettings({ ui: { keepAwake: v } })}
        />
      </Panel>
    </Group>
  );
}
