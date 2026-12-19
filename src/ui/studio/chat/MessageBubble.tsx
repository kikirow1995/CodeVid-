/** Chat messages: user bubbles (with attachment chips), assistant replies (Markdown), system notes. */
import { memo } from 'preact/compat';
import { useComputed } from '@preact/signals';
import { AudioLines, File, Film, Sparkles } from 'lucide-preact';
import type { ChatMessage, ID } from '../../../types';
import { currentProject } from '../../../app/state';
import { Markdown } from '../../kit';
import { useAssetUrl } from '../assets/useAssetUrl';

function MessageBubbleImpl({ message, projectId }: { message: ChatMessage; projectId: ID }) {
  if (message.role === 'system') {
    return <p class="sd-msg sd-msg--system">{message.text}</p>;
  }
  if (message.role === 'assistant') {
    return (
      <div class="sd-msg sd-msg--assistant">
        <span class="sd-msg__avatar" aria-hidden="true">
          <Sparkles size={14} />
        </span>
        <div class="sd-msg__md">
          <Markdown text={message.text} />
        </div>
      </div>
    );
  }
  return (
    <div class="sd-msg sd-msg--user">
      {message.attachments && message.attachments.length > 0 && (
        <div class="sd-msg__attachments">
          {message.attachments.map((id) => (
            <AttachmentChip key={id} projectId={projectId} assetId={id} />
          ))}
        </div>
      )}
      {message.text && <div class="sd-msg__bubble">{message.text}</div>}
    </div>
  );
}

export const MessageBubble = memo(MessageBubbleImpl, (a, b) => a.message === b.message && a.projectId === b.projectId);

export function AttachmentChip({ projectId, assetId, onRemove }: { projectId: ID; assetId: ID; onRemove?: () => void }) {
  const asset = useComputed(() => currentProject.value?.assets.find((a) => a.id === assetId)).value;
  const url = useAssetUrl(projectId, asset?.kind === 'image' ? asset : undefined);
  const name = asset?.name ?? 'Removed asset';
  const Icon = asset?.kind === 'audio' ? AudioLines : asset?.kind === 'video' ? Film : File;
  return (
    <span class="sd-attach" title={name}>
      <span class="sd-attach__thumb" aria-hidden="true">
        {url ? <img src={url} alt="" /> : <Icon size={14} />}
      </span>
      <span class="sd-attach__name">{name}</span>
      {onRemove && (
        <button type="button" class="sd-attach__x" onClick={onRemove} aria-label={`Remove ${name}`}>
          ×
        </button>
      )}
    </span>
  );
}
