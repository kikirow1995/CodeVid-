/** What a tool needs from the run (one ToolEnv per agent session). */
import type { PreviewService, ProjectGateway, ShortcutService } from '../../services';
import type { AgentRole, StyleId } from '../../types';
import type { MediaManager } from '../media';
import type { PreviewCheck } from '../qa';

export interface ToolHooks {
  fileChanged(path: string, change: 'write' | 'edit' | 'delete'): void;
  shortcutUsed(name: string): void;
  shortcutSaved(info: { id?: string; name: string; action: string }): void;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  /** Headless check shared with QA. */
  runPreview(opts: { duration?: number; signal: AbortSignal }): Promise<PreviewCheck>;
}

export interface ToolEnv {
  projectId: string;
  runId: string;
  role: AgentRole;
  projects: ProjectGateway;
  preview: PreviewService;
  shortcuts: ShortcutService;
  media: MediaManager;
  /** Files this agent may write (multi-agent workers); null = any file. */
  owned: ReadonlySet<string> | null;
  /** The model sees images in tool results. */
  vision: boolean;
  /** Max characters read_file returns at once. */
  readLimit: number;
  /** Status for shortcuts the agent saves. */
  shortcutStatus(): 'active' | 'pending';
  /**
   * The agent may save shortcuts: the user lets CodeVid learn from builds
   * (settings.learning.autoLearn). Off, no save_shortcut tool is offered and SHORTCUT blocks are skipped.
   */
  learning(): boolean;
  /** Configured API keys (never written anywhere). */
  secrets(): string[];
  defaultStyle: StyleId;
  hooks: ToolHooks;
}
