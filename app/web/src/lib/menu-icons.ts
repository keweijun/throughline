/**
 * The icons of the menus (ADR 0031), one per action, so an action looks the same in every menu and where the app
 * already shows it: a section's bookmark is the route's star, a page's the PDF toolbar's bookmark, removing a highlight
 * the selection toolbar's ×. Ask is the circled question mark, the line form of the toolbar's ? mark. `ContextMenu`
 * draws them with `Icon`.
 */
export {
  ArrowRight as GoIcon,
  Star as BookmarkIcon,
  StarOff as UnbookmarkIcon,
  Bookmark as PageBookmarkIcon,
  BookmarkX as PageUnbookmarkIcon,
  Pencil as NoteIcon,
  BookOpen as LessonIcon,
  Target as DrillIcon,
  Sparkles as StudioIcon,
  Hammer as BuildIcon,
  FilePlus as AddFilesIcon,
  Share2 as ShareIcon,
  PencilLine as RenameIcon,
  Archive as ArchiveIcon,
  ArchiveArrowUp as UnarchiveIcon,
  Trash as DeleteIcon,
  CircleQuestionMark as AskIcon,
  Highlighter as HighlightIcon,
  Copy as CopyIcon,
  X as EraseIcon,
  CopyPlus as AnotherIcon,
  Clock as LaterIcon,
  SkipForward as SkipIcon,
  Undo2 as ReturnIcon,
  RotateCcw as RetryIcon,
  Printer as PrintIcon,
  X as CloseIcon,
} from 'lucide';
