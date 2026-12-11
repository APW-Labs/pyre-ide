export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  is_hidden: boolean;
  is_ignored: boolean;
  size: number;
  extension: string | null;
}

export interface ProjectFileEntry {
  name: string;
  path: string;
  relative_path: string;
  extension: string | null;
}

export interface FileContentResult {
  path: string;
  content: string;
  line_ending: string;
  is_binary: boolean;
  size: number;
}

export interface ProjectSearchMatch {
  file_path: string;
  relative_path: string;
  line_number: number;
  line_text: string;
  match_start: number;
  match_end: number;
}

export interface GitRepoInfo {
  is_repo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  statuses: Record<string, string>;
  changed_count: number;
}

export interface InterpreterMetadata {
  executable?: string;
  path?: string;
  version?: string;
  environment_type?: string;
  name?: string;
}

export interface PythonExitEvent {
  pid: number;
  exit_code: number | null;
}

export interface PythonParamInfo {
  name: string;
  annotation: string | null;
  default: string | null;
  kind: string;
}

export interface PythonCompletionItem {
  label: string;
  kind: string;
  detail: string;
  signature: string | null;
  return_type: string | null;
  params: PythonParamInfo[];
  summary: string;
  doc: string;
}

export interface PythonSymbolDoc {
  name: string;
  kind: string;
  detail: string;
  signature: string | null;
  return_type: string | null;
  params: PythonParamInfo[];
  summary: string;
  doc: string;
  active_param?: number | null;
}

export interface PythonDiagnosticItem {
  line: number;
  col: number;
  end_line: number;
  end_col: number;
  message: string;
  severity: string;
}

export interface PythonAnalysisResult {
  completions: PythonCompletionItem[];
  from_offset: number;
  hover?: PythonSymbolDoc | null;
  signature_help?: PythonSymbolDoc | null;
  diagnostics: PythonDiagnosticItem[];
  error?: string | null;
}

export type TabKind = "file" | "welcome" | "settings" | "about" | "untitled";

export interface EditorTab {
  id: string;
  kind: TabKind;
  title: string;
  path: string | null;
  content: string;
  savedContent: string;
  dirty: boolean;
  pending: boolean;
  lineEnding: "LF" | "CRLF";
  grammar: string;
  isBinary?: boolean;
  scrollToLine?: number;
}

export interface PaneLeaf {
  type: "leaf";
  id: string;
  tabIds: string[];
  activeTabId: string | null;
}

export interface PaneSplit {
  type: "split";
  id: string;
  direction: "horizontal" | "vertical";
  ratio: number;
  first: PaneNode;
  second: PaneNode;
}

export type PaneNode = PaneLeaf | PaneSplit;

export type UiTheme = "one-dark" | "atom-dark" | "one-light" | "atom-light";
export type TabSizingMode = "even" | "minimum" | "maximum";
export type TabClosePosition = "right" | "left";
export type UiDensity = "compact" | "default" | "spacious";

export interface EditorSettings {
  uiTheme: UiTheme;
  accentColor: string;
  uiDensity: UiDensity;
  tabSizing: TabSizingMode;
  tabCloseButton: TabClosePosition;
  hideDockButtons: boolean;
  fontSize: number;
  fontFamily: string;
  fontLigatures: boolean;
  lineHeight: number;
  tabLength: number;
  preferredLineLength: number;
  showWrapGuide: boolean;
  softWrap: boolean;
  scrollPastEnd: boolean;
  showLineNumbers: boolean;
  showIndentGuide: boolean;
  showInvisibles: boolean;
  showHiddenFiles: boolean;
  showWelcomeOnStart: boolean;
  autoSave: boolean;
  autoSaveDelayMs: number;
  enableRuntimeAutocomplete: boolean;
  enableHoverDocs: boolean;
  enableSyntaxDiagnostics: boolean;
}

export type BottomDockTab = "console" | "environments" | "search";

export interface CommandAction {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  run: () => void;
}

export interface CursorState {
  line: number;
  col: number;
  selectionChars: number;
  selectionLines: number;
}

export type AtomNotificationKind = "info" | "success" | "warning" | "error";

export interface AtomNotification {
  id: string;
  kind: AtomNotificationKind;
  message: string;
  detail?: string;
  createdAt: number;
}
