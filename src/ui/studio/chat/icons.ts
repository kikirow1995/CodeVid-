/** Icons for agent roles and tool kinds. */
import type { LucideIcon } from 'lucide-preact';
import {
  AudioLines,
  BookOpen,
  Clapperboard,
  Eye,
  FileCode,
  Gamepad2,
  ImagePlus,
  Library,
  ListTree,
  Merge,
  MountainSnow,
  Palette,
  PenLine,
  Pencil,
  Play,
  Route,
  ScanEye,
  Search,
  Trash,
  Wrench,
  Zap,
} from 'lucide-preact';
import type { AgentRole } from '../../../types';
import type { ToolKind } from '../lib/run-format';

export const ROLE_ICONS: Record<AgentRole, LucideIcon> = {
  router: Route,
  director: Clapperboard,
  builder: Wrench,
  visual: Palette,
  audio: AudioLines,
  game: Gamepad2,
  world: MountainSnow,
  writer: PenLine,
  media: ImagePlus,
  integrator: Merge,
  qa: ScanEye,
  librarian: Library,
};

export const TOOL_ICONS: Record<ToolKind, LucideIcon> = {
  write: FileCode,
  edit: Pencil,
  read: Eye,
  list: ListTree,
  delete: Trash,
  media: ImagePlus,
  test: Play,
  search: Search,
  shortcut: Zap,
  other: BookOpen,
};
