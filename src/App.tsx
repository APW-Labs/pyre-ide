import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AtomNotification,
  AtomNotificationKind,
  BottomDockTab,
  CommandAction,
  CursorState,
  EditorSettings,
  EditorTab,
  FileContentResult,
  GitRepoInfo,
  IdeWorkspaceState,
  InterpreterMetadata,
  PaneLeaf,
  PaneNode,
  ProjectFileEntry,
  PythonExitEvent,
  PythonLocationItem,
} from "./types/atom";
import { ATOM_GRAMMARS, detectGrammar } from "./editor/atomTheme";
import { MenuBar, TopMenuGroup } from "./components/MenuBar";
import { TreeView } from "./components/TreeView";
import { TabBar } from "./components/TabBar";
import { CodeEditor, EditorSearchControl } from "./components/CodeEditor";
import { WelcomeTab } from "./components/WelcomeTab";
import { SettingsSection, SettingsTab } from "./components/SettingsTab";
import { AboutTab } from "./components/AboutTab";
import { FindAndReplaceBar } from "./components/FindAndReplaceBar";
import { BottomDock, ConsoleLogItem } from "./components/BottomDock";
import { AgentPanel } from "./components/agent/AgentPanel";
import { AtomNotifications } from "./components/AtomNotifications";
import { PipManagerModal } from "./components/PipManagerModal";
import { ProjectManagerModal } from "./components/ProjectManagerModal";
import { Octicon } from "./components/Octicon";
import { getAccentCssVars } from "./utils/accentColor";
import {
  CommandPaletteModal,
  FuzzyFinderModal,
  GrammarSelectorModal,
  OpenFolderModal,
} from "./components/Overlays";
import { StatusBar } from "./components/StatusBar";

const SETTINGS_STORAGE_KEY = "pyre_atom_settings_v1";

const DEFAULT_SETTINGS: EditorSettings = {
  uiTheme: "one-dark",
  accentColor: "",
  uiDensity: "default",
  tabSizing: "even",
  tabCloseButton: "right",
  hideDockButtons: false,
  fontSize: 14,
  fontFamily:
    '"JetBrains Mono", "Fira Code", "Hack", "DejaVu Sans Mono", Menlo, Consolas, monospace',
  fontLigatures: true,
  lineHeight: 1.55,
  tabLength: 4,
  preferredLineLength: 80,
  showWrapGuide: true,
  softWrap: false,
  scrollPastEnd: true,
  showLineNumbers: true,
  showIndentGuide: true,
  showInvisibles: false,
  showHiddenFiles: true,
  showWelcomeOnStart: true,
  autoSave: false,
  autoSaveDelayMs: 800,
  enableRuntimeAutocomplete: true,
  enableHoverDocs: true,
  enableSyntaxDiagnostics: true,
};

function loadSettings(): EditorSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let idCounter = 1;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now()}-${idCounter}`;
}

function findLeaf(node: PaneNode, paneId: string): PaneLeaf | null {
  if (node.type === "leaf") {
    return node.id === paneId ? node : null;
  }
  return findLeaf(node.first, paneId) || findLeaf(node.second, paneId);
}

function getFirstLeaf(node: PaneNode): PaneLeaf {
  if (node.type === "leaf") return node;
  return getFirstLeaf(node.first);
}

function updateLeaf(
  node: PaneNode,
  paneId: string,
  updater: (leaf: PaneLeaf) => PaneLeaf
): PaneNode {
  if (node.type === "leaf") {
    return node.id === paneId ? updater(node) : node;
  }
  return {
    ...node,
    first: updateLeaf(node.first, paneId, updater),
    second: updateLeaf(node.second, paneId, updater),
  };
}

function splitLeafNode(
  node: PaneNode,
  paneId: string,
  direction: "horizontal" | "vertical",
  newLeaf: PaneLeaf
): PaneNode {
  if (node.type === "leaf") {
    if (node.id !== paneId) return node;
    return {
      type: "split",
      id: nextId("split"),
      direction,
      ratio: 0.5,
      first: node,
      second: newLeaf,
    };
  }
  return {
    ...node,
    first: splitLeafNode(node.first, paneId, direction, newLeaf),
    second: splitLeafNode(node.second, paneId, direction, newLeaf),
  };
}

function removeLeafNode(node: PaneNode, paneId: string): PaneNode | null {
  if (node.type === "leaf") {
    return node.id === paneId ? null : node;
  }
  const nextFirst = removeLeafNode(node.first, paneId);
  const nextSecond = removeLeafNode(node.second, paneId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return { ...node, first: nextFirst, second: nextSecond };
}

function updateSplitRatio(
  node: PaneNode,
  splitId: string,
  ratio: number
): PaneNode {
  if (node.type === "leaf") return node;
  if (node.id === splitId) {
    return { ...node, ratio: Math.max(0.15, Math.min(0.85, ratio)) };
  }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, ratio),
    second: updateSplitRatio(node.second, splitId, ratio),
  };
}

function countLeaves(node: PaneNode): number {
  if (node.type === "leaf") return 1;
  return countLeaves(node.first) + countLeaves(node.second);
}

type LogLine = ConsoleLogItem;

export function App() {
  const [settings, setSettings] = useState<EditorSettings>(loadSettings);

  const [rootPath, setRootPath] = useState<string>("");
  const [selectedTreePath, setSelectedTreePath] = useState<string | null>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeWidth, setTreeWidth] = useState(250);
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentWidth, setAgentWidth] = useState(380);
  const [treeRefresh, setTreeRefresh] = useState(0);

  const [bottomOpen, setBottomOpen] = useState(false);
  const [bottomHeight, setBottomHeight] = useState(220);
  const [bottomTab, setBottomTab] = useState<BottomDockTab>("console");

  const [gitInfo, setGitInfo] = useState<GitRepoInfo>({
    is_repo: false,
    branch: null,
    ahead: 0,
    behind: 0,
    statuses: {},
    changed_count: 0,
  });

  // Tabs & Split Panes
  const initialWelcomeId = "tab-welcome-initial";
  const initialPaneId = "pane-root";
  const [tabs, setTabs] = useState<Record<string, EditorTab>>((): Record<string, EditorTab> => {
    if (!settings.showWelcomeOnStart) return {};
    return {
      [initialWelcomeId]: {
        id: initialWelcomeId,
        kind: "welcome",
        title: "Welcome",
        path: null,
        content: "",
        savedContent: "",
        dirty: false,
        pending: false,
        lineEnding: "LF",
        grammar: "Plain Text",
      },
    };
  });

  const [paneTree, setPaneTree] = useState<PaneNode>(() => ({
    type: "leaf",
    id: initialPaneId,
    tabIds: settings.showWelcomeOnStart ? [initialWelcomeId] : [],
    activeTabId: settings.showWelcomeOnStart ? initialWelcomeId : null,
  }));
  const [activePaneId, setActivePaneId] = useState<string>(initialPaneId);

  const [cursor, setCursor] = useState<CursorState>({
    line: 1,
    col: 1,
    selectionChars: 0,
    selectionLines: 0,
  });

  // Find & Replace bar state
  const [findOpen, setFindOpen] = useState(false);
  const [findShowReplace, setFindShowReplace] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [replaceTerm, setReplaceTerm] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [matchStats, setMatchStats] = useState({ total: 0, current: 0 });
  const searchControlRef = useRef<EditorSearchControl | null>(null);

  // Overlays
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [fuzzyFinderOpen, setFuzzyFinderOpen] = useState(false);
  const [projectFiles, setProjectFiles] = useState<ProjectFileEntry[]>([]);
  const [grammarModalOpen, setGrammarModalOpen] = useState(false);
  const [openFolderModalOpen, setOpenFolderModalOpen] = useState(false);
  const [pipManagerOpen, setPipManagerOpen] = useState(false);
  const [projectManagerOpen, setProjectManagerOpen] = useState(false);
  const [projectManagerTab, setProjectManagerTab] = useState<"projects" | "new">("projects");
  const [workspaceState, setWorkspaceState] = useState<IdeWorkspaceState>({
    projects_root: "",
    last_project: null,
    recent_projects: [],
  });
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("core");
  const [references, setReferences] = useState<PythonLocationItem[]>([]);
  const [referencesTitle, setReferencesTitle] = useState("");
  const [dragOverPaneId, setDragOverPaneId] = useState<string | null>(null);

  // Notifications (Status Bar + Atom Toast Stack)
  const [notification, setNotification] = useState<string | null>(null);
  const [toasts, setToasts] = useState<AtomNotification[]>([]);
  const notifyTimeoutRef = useRef<number | null>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((msg: string, kind?: AtomNotificationKind, detail?: string) => {
    setNotification(msg);
    if (notifyTimeoutRef.current) window.clearTimeout(notifyTimeoutRef.current);
    notifyTimeoutRef.current = window.setTimeout(() => {
      setNotification(null);
    }, 4000);

    const inferredKind: AtomNotificationKind =
      kind ||
      (/fail|error|could not/i.test(msg)
        ? "error"
        : /saved|created|opened/i.test(msg)
          ? "success"
          : "info");
    const toastId = nextId("notif");
    setToasts((prev) => [
      { id: toastId, kind: inferredKind, message: msg, detail, createdAt: Date.now() },
      ...prev.slice(0, 4),
    ]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toastId));
    }, 4500);
  }, []);

  // Python Engine state
  const [interpreters, setInterpreters] = useState<InterpreterMetadata[]>([]);
  const [loadingInterpreters, setLoadingInterpreters] = useState(false);
  const [pythonPath, setPythonPath] = useState("/usr/bin/python3");
  const [scriptPath, setScriptPath] = useState("src-tauri/src/test_script.py");
  const [activePid, setActivePid] = useState<number | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const logBufferRef = useRef<LogLine[]>([]);

  const updateSettings = useCallback((patch: Partial<EditorSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const refreshGit = useCallback(async (dir: string) => {
    if (!dir) return;
    try {
      const info = await invoke<GitRepoInfo>("get_git_status", { rootPath: dir });
      setGitInfo(info);
    } catch {
      // ignore git errors in non-git folders
    }
  }, []);

  const reloadChangedFile = useCallback(
    async (changedPath: string) => {
      const windows = changedPath.includes("\\");
      const norm = (p: string) => {
        const slashed = p.replace(/\\/g, "/");
        return windows ? slashed.toLowerCase() : slashed;
      };
      const target = norm(changedPath);
      const res = await invoke<FileContentResult>("read_file_content", { filePath: changedPath }).catch(() => null);
      if (res) {
        setTabs((prev) => {
          const hits = Object.values(prev).filter((t) => t.path && norm(t.path) === target && !t.dirty);
          if (hits.length === 0) return prev;
          const next = { ...prev };
          for (const tab of hits) next[tab.id] = { ...tab, content: res.content, savedContent: res.content };
          return next;
        });
      }
      void refreshGit(rootPath);
      setTreeRefresh((n) => n + 1);
    },
    [refreshGit, rootPath]
  );

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const reloadOpenTabs = useCallback(async () => {
    const open = Object.values(tabsRef.current).filter((t) => t.path && !t.dirty && !t.isBinary);
    const fresh = await Promise.all(
      open.map((t) =>
        invoke<FileContentResult>("read_file_content", { filePath: t.path })
          .then((res) => ({ id: t.id, content: res.content }))
          .catch(() => null)
      )
    );
    setTabs((prev) => {
      let next = prev;
      for (const item of fresh) {
        const tab = item && prev[item.id];
        if (!item || !tab || tab.dirty || tab.content === item.content) continue;
        if (next === prev) next = { ...prev };
        next[item.id] = { ...tab, content: item.content, savedContent: item.content };
      }
      return next;
    });
    void refreshGit(rootPath);
    setTreeRefresh((n) => n + 1);
  }, [refreshGit, rootPath]);

  const fetchInterpreters = useCallback(
    async (projectDir?: string, preferredOverride?: string | null) => {
      setLoadingInterpreters(true);
      try {
        const res = await invoke<InterpreterMetadata[]>("discover_python_interpreters", {
          projectPath: projectDir ?? (rootPath || null),
        });
        setInterpreters(res);
        if (preferredOverride) {
          setPythonPath(preferredOverride);
        } else if (res.length > 0) {
          const localVenv = res.find((i) => i.is_project_local);
          const preferred =
            localVenv?.executable || res[0].executable || res[0].path;
          if (preferred) {
            setPythonPath((cur) =>
              localVenv || cur === "/usr/bin/python3" ? preferred : cur
            );
          }
        }
      } catch (err) {
        notify(`Python scan failed: ${String(err)}`);
      } finally {
        setLoadingInterpreters(false);
      }
    },
    [notify, rootPath]
  );

  const refreshWorkspaceState = useCallback(async () => {
    try {
      const ws = await invoke<IdeWorkspaceState>("get_ide_workspace_state");
      setWorkspaceState(ws);
      return ws;
    } catch {
      return null;
    }
  }, []);

  const switchProject = useCallback(
    async (newPath: string, preferredPython?: string | null) => {
      if (!newPath) return;
      setRootPath(newPath);
      setSelectedTreePath(newPath);
      setScriptPath(`${newPath}/main.py`);
      refreshGit(newPath);
      try {
        const updated = await invoke<IdeWorkspaceState>("record_opened_project", {
          projectPath: newPath,
          pythonPath: preferredPython ?? null,
        });
        setWorkspaceState(updated);
      } catch {
        // ignore persistence error
      }
      await fetchInterpreters(newPath, preferredPython ?? null);
    },
    [refreshGit, fetchInterpreters]
  );

  // Initial startup: remember last opened project, git status, interpreters, python event listeners
  useEffect(() => {
    (async () => {
      const state = await refreshWorkspaceState();
      if (state?.last_project) {
        await switchProject(state.last_project);
      } else {
        try {
          const ws = await invoke<string>("get_initial_workspace");
          setRootPath(ws);
          setSelectedTreePath(ws);
          setScriptPath(`${ws}/src-tauri/src/test_script.py`);
          refreshGit(ws);
          const recorded = await invoke<IdeWorkspaceState>("record_opened_project", {
            projectPath: ws,
            pythonPath: null,
          }).catch(() => null);
          if (recorded) setWorkspaceState(recorded);
          await fetchInterpreters(ws);
        } catch (err) {
          notify(String(err));
        }
      }
    })();

    const onGlobalContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onGlobalContextMenu);

    const unlistenStdout = listen<string>("python-stdout", (event) => {
      logBufferRef.current.push({ kind: "stdout", text: event.payload });
    });
    const unlistenStderr = listen<string>("python-stderr", (event) => {
      logBufferRef.current.push({ kind: "stderr", text: event.payload });
    });
    const unlistenExit = listen<PythonExitEvent>("python-exit", (event) => {
      logBufferRef.current.push({
        kind: "exit",
        text: `[Process ${event.payload.pid} exited with code ${event.payload.exit_code ?? "terminated"}]`,
      });
      setActivePid((cur) => (cur === event.payload.pid ? null : cur));
    });

    const flushTimer = window.setInterval(() => {
      if (logBufferRef.current.length > 0) {
        const batch = logBufferRef.current.splice(0, logBufferRef.current.length);
        setLogs((prev) => {
          const next = [...prev];
          for (const item of batch) {
            if (
              (item.kind === "stdout" || item.kind === "stderr") &&
              next.length > 0 &&
              next[next.length - 1].kind === item.kind &&
              !next[next.length - 1].text.endsWith("\n")
            ) {
              next[next.length - 1] = {
                ...next[next.length - 1],
                text: next[next.length - 1].text + item.text,
              };
            } else {
              next.push(item);
            }
          }
          return next.slice(-600);
        });
      }
    }, 50);

    return () => {
      window.removeEventListener("contextmenu", onGlobalContextMenu);
      window.clearInterval(flushTimer);
      unlistenStdout.then((u) => u());
      unlistenStderr.then((u) => u());
      unlistenExit.then((u) => u());
    };
    // Run once at mount to restore last project and attach listeners
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activePane = useMemo(
    () => findLeaf(paneTree, activePaneId) || getFirstLeaf(paneTree),
    [paneTree, activePaneId]
  );

  const activeTab = useMemo(
    () => (activePane.activeTabId ? tabs[activePane.activeTabId] || null : null),
    [activePane, tabs]
  );

  // Sync match stats when search query changes
  useEffect(() => {
    if (!findOpen || !searchTerm) {
      setMatchStats({ total: 0, current: 0 });
      return;
    }
    const timer = window.setTimeout(() => {
      if (searchControlRef.current) {
        setMatchStats(searchControlRef.current.getMatchStats());
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [findOpen, searchTerm, caseSensitive, useRegex, wholeWord, activeTab?.id, activeTab?.content]);

  const openSpecialTab = useCallback(
    (kind: "welcome" | "settings" | "about", title: string, section?: SettingsSection) => {
      if (kind === "settings" && section) {
        setSettingsSection(section);
      }
      const existing = Object.values(tabs).find((t) => t.kind === kind);
      if (existing) {
        setPaneTree((tree) =>
          updateLeaf(tree, activePane.id, (leaf) => ({
            ...leaf,
            tabIds: leaf.tabIds.includes(existing.id)
              ? leaf.tabIds
              : [...leaf.tabIds, existing.id],
            activeTabId: existing.id,
          }))
        );
        return;
      }

      const newTabId = nextId(kind);
      const tab: EditorTab = {
        id: newTabId,
        kind,
        title,
        path: null,
        content: "",
        savedContent: "",
        dirty: false,
        pending: false,
        lineEnding: "LF",
        grammar: "Plain Text",
      };
      setTabs((prev) => ({ ...prev, [newTabId]: tab }));
      setPaneTree((tree) =>
        updateLeaf(tree, activePane.id, (leaf) => ({
          ...leaf,
          tabIds: [...leaf.tabIds, newTabId],
          activeTabId: newTabId,
        }))
      );
    },
    [tabs, activePane.id]
  );

  const openFile = useCallback(
    async (
      filePath: string,
      permanent = true,
      lineNumber?: number,
      targetPaneId?: string
    ) => {
      const destPaneId = targetPaneId || activePane.id;
      const destLeaf = findLeaf(paneTree, destPaneId) || activePane;
      const existing = Object.values(tabs).find((t) => t.path === filePath);
      if (existing) {
        if (permanent && existing.pending) {
          setTabs((prev) => ({
            ...prev,
            [existing.id]: { ...prev[existing.id], pending: false, scrollToLine: lineNumber },
          }));
        } else if (lineNumber) {
          setTabs((prev) => ({
            ...prev,
            [existing.id]: { ...prev[existing.id], scrollToLine: lineNumber },
          }));
        }
        setActivePaneId(destLeaf.id);
        setPaneTree((tree) =>
          updateLeaf(tree, destLeaf.id, (leaf) => ({
            ...leaf,
            tabIds: leaf.tabIds.includes(existing.id)
              ? leaf.tabIds
              : [...leaf.tabIds, existing.id],
            activeTabId: existing.id,
          }))
        );
        return;
      }

      try {
        const res = await invoke<FileContentResult>("read_file_content", { filePath });
        const name = filePath.split("/").pop() || filePath;
        const newId = nextId("file");
        const tab: EditorTab = {
          id: newId,
          kind: "file",
          title: name,
          path: filePath,
          content: res.content,
          savedContent: res.content,
          dirty: false,
          pending: !permanent,
          lineEnding: res.line_ending === "CRLF" ? "CRLF" : "LF",
          grammar: detectGrammar(filePath, name),
          isBinary: res.is_binary,
          scrollToLine: lineNumber,
        };

        // Replace existing pending tab in target pane if opening as pending
        const pendingTabId = !permanent
          ? destLeaf.tabIds.find((tid) => tabs[tid]?.pending && !tabs[tid]?.dirty)
          : undefined;

        setTabs((prev) => {
          const next = { ...prev, [newId]: tab };
          if (pendingTabId) delete next[pendingTabId];
          return next;
        });

        setActivePaneId(destLeaf.id);
        setPaneTree((tree) =>
          updateLeaf(tree, destLeaf.id, (leaf) => {
            const nextIds = pendingTabId
              ? leaf.tabIds.map((tid) => (tid === pendingTabId ? newId : tid))
              : [...leaf.tabIds, newId];
            return {
              ...leaf,
              tabIds: nextIds,
              activeTabId: newId,
            };
          })
        );
      } catch (err) {
        notify(`Could not open file: ${String(err)}`);
      }
    },
    [tabs, paneTree, activePane, notify]
  );

  const handleGotoLocations = useCallback(
    (
      kind: "definition" | "declaration" | "implementation" | "references",
      symbol: string,
      locations: PythonLocationItem[]
    ) => {
      if (locations.length === 0) {
        notify(`No ${kind} found for "${symbol}".`, "info");
        return;
      }
      if (kind === "references" || locations.length > 1) {
        setReferences(locations);
        setReferencesTitle(
          `${kind === "references" ? "References" : `Go to ${kind}`} for "${symbol}"`
        );
        setBottomOpen(true);
        setBottomTab("references");
        return;
      }
      const loc = locations[0];
      if (loc.file_path && loc.file_path.startsWith("/")) {
        void openFile(loc.file_path, true, loc.line);
      } else if (activeTab) {
        setTabs((prev) => ({
          ...prev,
          [activeTab.id]: { ...prev[activeTab.id], scrollToLine: loc.line },
        }));
      }
    },
    [notify, openFile, activeTab]
  );

  const handlePathMoved = useCallback(
    (oldPath: string, newPath: string, isDir: boolean) => {
      setTabs((prev) => {
        const next: Record<string, EditorTab> = {};
        for (const [id, t] of Object.entries(prev)) {
          if (t.path === oldPath) {
            const title = newPath.split("/").pop() || t.title;
            next[id] = {
              ...t,
              path: newPath,
              title,
              grammar: detectGrammar(newPath, title),
            };
          } else if (isDir && t.path && t.path.startsWith(`${oldPath}/`)) {
            const rel = t.path.slice(oldPath.length);
            const updatedPath = `${newPath}${rel}`;
            next[id] = { ...t, path: updatedPath };
          } else {
            next[id] = t;
          }
        }
        return next;
      });
    },
    []
  );

  const createNewFileTab = useCallback(() => {
    const newId = nextId("untitled");
    const untitledCount =
      Object.values(tabs).filter((t) => t.kind === "untitled").length + 1;
    const title = untitledCount === 1 ? "untitled" : `untitled-${untitledCount}`;
    const tab: EditorTab = {
      id: newId,
      kind: "untitled",
      title,
      path: null,
      content: "",
      savedContent: "",
      dirty: false,
      pending: false,
      lineEnding: "LF",
      grammar: "Plain Text",
    };
    setTabs((prev) => ({ ...prev, [newId]: tab }));
    setPaneTree((tree) =>
      updateLeaf(tree, activePane.id, (leaf) => ({
        ...leaf,
        tabIds: [...leaf.tabIds, newId],
        activeTabId: newId,
      }))
    );
  }, [tabs, activePane.id]);

  const saveTab = useCallback(
    async (tabId: string, silent = false) => {
      const tab = tabs[tabId];
      if (!tab || (tab.kind !== "file" && tab.kind !== "untitled")) return;

      let targetPath = tab.path;
      if (!targetPath) {
        if (silent) return;
        const picked = await invoke<string | null>("pick_save_path", {
          fileName: tab.title,
          directory: rootPath || null,
        });
        if (!picked) return;
        targetPath = picked;
      }

      try {
        await invoke("write_file_content", {
          filePath: targetPath,
          content: tab.content,
        });
        const newName = targetPath.split(/[\\/]/).pop() || targetPath;
        setTabs((prev) => ({
          ...prev,
          [tabId]: {
            ...prev[tabId],
            kind: "file",
            path: targetPath,
            title: newName,
            savedContent: prev[tabId].content,
            dirty: false,
            pending: false,
            grammar: detectGrammar(targetPath, newName),
          },
        }));
        if (!silent) {
          notify(`Saved ${newName}`);
        }
        refreshGit(rootPath);
      } catch (err) {
        notify(`Save failed: ${String(err)}`);
      }
    },
    [tabs, rootPath, notify, refreshGit]
  );

  const toggleAutoSave = useCallback(() => {
    setSettings((prev) => {
      const nextVal = !prev.autoSave;
      const next = { ...prev, autoSave: nextVal };
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      notify(`Auto Save ${nextVal ? "enabled" : "disabled"}`, nextVal ? "success" : "info");
      return next;
    });
  }, [notify]);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(DEFAULT_SETTINGS));
    } catch {
      // ignore storage quota errors
    }
    notify("Restored default Atom settings", "info");
  }, [notify]);

  // Autosave on window blur + debounced idle save when enabled
  useEffect(() => {
    if (!settings.autoSave) return;

    const saveAllDirtyFiles = () => {
      Object.values(tabs).forEach((t) => {
        if (t.dirty && t.kind === "file" && t.path) {
          void saveTab(t.id, true);
        }
      });
    };

    const onWindowBlur = () => {
      saveAllDirtyFiles();
    };
    window.addEventListener("blur", onWindowBlur);

    let idleTimer: number | null = null;
    if (settings.autoSaveDelayMs > 0) {
      const hasDirtyFile = Object.values(tabs).some(
        (t) => t.dirty && t.kind === "file" && Boolean(t.path)
      );
      if (hasDirtyFile) {
        idleTimer = window.setTimeout(saveAllDirtyFiles, settings.autoSaveDelayMs);
      }
    }

    return () => {
      window.removeEventListener("blur", onWindowBlur);
      if (idleTimer !== null) window.clearTimeout(idleTimer);
    };
  }, [settings.autoSave, settings.autoSaveDelayMs, tabs, saveTab]);

  const closeTab = useCallback(
    (paneId: string, tabId: string) => {
      const tab = tabs[tabId];
      if (tab?.dirty) {
        const proceed = window.confirm(
          `"${tab.title}" has unsaved changes. Close anyway?`
        );
        if (!proceed) return;
      }

      const leaf = findLeaf(paneTree, paneId);
      if (!leaf) return;

      const idx = leaf.tabIds.indexOf(tabId);
      const remaining = leaf.tabIds.filter((id) => id !== tabId);

      // Remove tab from global map only if not open in another pane
      setPaneTree((tree) => {
        if (remaining.length === 0 && countLeaves(tree) > 1) {
          const collapsed = removeLeafNode(tree, paneId);
          if (collapsed) {
            const first = getFirstLeaf(collapsed);
            setActivePaneId(first.id);
            return collapsed;
          }
        }
        const nextActive =
          leaf.activeTabId === tabId
            ? remaining[Math.min(idx, remaining.length - 1)] || null
            : leaf.activeTabId;
        return updateLeaf(tree, paneId, (l) => ({
          ...l,
          tabIds: remaining,
          activeTabId: nextActive,
        }));
      });

      setTabs((prev) => {
        const copy = { ...prev };
        delete copy[tabId];
        return copy;
      });
    },
    [tabs, paneTree]
  );

  const splitPane = useCallback(
    (paneId: string, direction: "horizontal" | "vertical") => {
      const leaf = findLeaf(paneTree, paneId);
      if (!leaf) return;

      let clonedTabId: string | null = null;
      if (leaf.activeTabId && tabs[leaf.activeTabId]) {
        const source = tabs[leaf.activeTabId];
        clonedTabId = nextId("split-tab");
        setTabs((prev) => ({
          ...prev,
          [clonedTabId!]: { ...source, id: clonedTabId!, pending: false },
        }));
      }

      const newPaneId = nextId("pane");
      const newLeaf: PaneLeaf = {
        type: "leaf",
        id: newPaneId,
        tabIds: clonedTabId ? [clonedTabId] : [],
        activeTabId: clonedTabId,
      };
      setPaneTree((tree) => splitLeafNode(tree, paneId, direction, newLeaf));
      setActivePaneId(newPaneId);
    },
    [paneTree, tabs]
  );

  const handleOpenFolderDialog = useCallback(async () => {
    try {
      const picked = await invoke<string | null>("pick_folder_dialog");
      if (picked) {
        await switchProject(picked);
        notify(`Opened project: ${picked}`, "success");
      }
      return;
    } catch {
      // fallback to modal
    }
    setOpenFolderModalOpen(true);
  }, [switchProject, notify]);

  const openFuzzyFinder = useCallback(async () => {
    setFuzzyFinderOpen(true);
    if (!rootPath) return;
    try {
      const files = await invoke<ProjectFileEntry[]>("list_project_files", {
        rootPath,
        maxFiles: 4000,
      });
      setProjectFiles(files);
    } catch (err) {
      notify(String(err));
    }
  }, [rootPath, notify]);

  const runPython = useCallback(async () => {
    let targetScript = scriptPath;
    if (activeTab?.kind === "file" && activeTab.path?.endsWith(".py")) {
      if (activeTab.dirty) {
        await saveTab(activeTab.id);
      }
      targetScript = activeTab.path;
      setScriptPath(activeTab.path);
    }

    if (!targetScript.trim()) {
      notify("No Python script specified.");
      return;
    }

    setBottomOpen(true);
    setBottomTab("console");
    setLogs((prev) => [
      ...prev,
      { kind: "info", text: `▶ Running ${pythonPath} ${targetScript}` },
    ]);

    try {
      const pid = await invoke<number>("run_python_script_command", {
        pythonPath,
        scriptPath: targetScript,
      });
      setActivePid(pid);
    } catch (err) {
      setLogs((prev) => [
        ...prev,
        { kind: "stderr", text: `[ERROR]: ${String(err)}` },
      ]);
      setActivePid(null);
    }
  }, [activeTab, pythonPath, scriptPath, saveTab, notify]);

  const stopPython = useCallback(async () => {
    if (activePid === null) return;
    try {
      await invoke("stop_python_script_command", { pid: activePid });
      setLogs((prev) => [
        ...prev,
        { kind: "info", text: `■ Stop signal sent to PID ${activePid}` },
      ]);
    } catch (err) {
      notify(String(err));
    }
  }, [activePid, notify]);

  const sendPythonInput = useCallback(
    async (inputText: string) => {
      if (activePid === null) return;
      try {
        await invoke("send_python_input_command", {
          pid: activePid,
          input: inputText,
        });
        setLogs((prev) => [
          ...prev,
          { kind: "stdin", text: `› ${inputText}` },
        ]);
      } catch (err) {
        notify(`Input failed: ${String(err)}`, "error");
      }
    },
    [activePid, notify]
  );

  const commands: CommandAction[] = useMemo(
    () => [
      {
        id: "cmd-palette",
        category: "Application",
        label: "Toggle Command Palette",
        shortcut: "Ctrl+Shift+P",
        run: () => setCommandPaletteOpen((v) => !v),
      },
      {
        id: "agent-panel",
        category: "Agent",
        label: "Toggle Agent Panel",
        shortcut: "Ctrl+Shift+I",
        run: () => setAgentOpen((v) => !v),
      },
      {
        id: "fuzzy-finder",
        category: "Fuzzy Finder",
        label: "Toggle File Finder",
        shortcut: "Ctrl+P",
        run: openFuzzyFinder,
      },
      {
        id: "new-file",
        category: "Application",
        label: "New File",
        shortcut: "Ctrl+N",
        run: createNewFileTab,
      },
      {
        id: "open-folder",
        category: "Application",
        label: "Open Folder...",
        shortcut: "Ctrl+Shift+O",
        run: handleOpenFolderDialog,
      },
      {
        id: "manage-projects",
        category: "Projects",
        label: "Project Manager (Recent & PyreProjects)",
        run: () => {
          void refreshWorkspaceState();
          setProjectManagerTab("projects");
          setProjectManagerOpen(true);
        },
      },
      {
        id: "new-project",
        category: "Projects",
        label: "New Python Project...",
        run: () => {
          void refreshWorkspaceState();
          setProjectManagerTab("new");
          setProjectManagerOpen(true);
        },
      },
      {
        id: "save-file",
        category: "Core",
        label: "Save Active File",
        shortcut: "Ctrl+S",
        run: () => {
          if (activeTab) saveTab(activeTab.id);
        },
      },
      {
        id: "toggle-autosave",
        category: "Core",
        label: settings.autoSave ? "Disable Auto Save" : "Enable Auto Save",
        run: toggleAutoSave,
      },
      {
        id: "close-tab",
        category: "Core",
        label: "Close Active Tab",
        shortcut: "Ctrl+W",
        run: () => {
          if (activeTab) closeTab(activePane.id, activeTab.id);
        },
      },
      {
        id: "toggle-tree",
        category: "Tree View",
        label: "Toggle Tree View",
        shortcut: "Ctrl+\\",
        run: () => setTreeOpen((v) => !v),
      },
      {
        id: "toggle-bottom",
        category: "Bottom Dock",
        label: "Toggle Python & Search Dock",
        shortcut: "Ctrl+`",
        run: () => setBottomOpen((v) => !v),
      },
      {
        id: "find-buffer",
        category: "Find and Replace",
        label: "Find in Current File",
        shortcut: "Ctrl+F",
        run: () => {
          setFindOpen(true);
          setFindShowReplace(false);
        },
      },
      {
        id: "replace-buffer",
        category: "Find and Replace",
        label: "Replace in Current File",
        shortcut: "Ctrl+H",
        run: () => {
          setFindOpen(true);
          setFindShowReplace(true);
        },
      },
      {
        id: "project-find",
        category: "Project Find",
        label: "Find in Project",
        shortcut: "Ctrl+Shift+F",
        run: () => {
          setBottomOpen(true);
          setBottomTab("search");
        },
      },
      {
        id: "split-right",
        category: "Pane",
        label: "Split Right",
        run: () => splitPane(activePane.id, "horizontal"),
      },
      {
        id: "split-down",
        category: "Pane",
        label: "Split Down",
        run: () => splitPane(activePane.id, "vertical"),
      },
      {
        id: "grammar-selector",
        category: "Grammar Selector",
        label: "Change Syntax Grammar",
        shortcut: "Ctrl+Shift+L",
        run: () => setGrammarModalOpen(true),
      },
      {
        id: "toggle-soft-wrap",
        category: "Editor",
        label: "Toggle Soft Wrap",
        run: () => updateSettings({ softWrap: !settings.softWrap }),
      },
      {
        id: "theme-one-dark",
        category: "Theme",
        label: "Switch to One Dark",
        run: () => updateSettings({ uiTheme: "one-dark" }),
      },
      {
        id: "theme-atom-dark",
        category: "Theme",
        label: "Switch to Atom Dark",
        run: () => updateSettings({ uiTheme: "atom-dark" }),
      },
      {
        id: "theme-one-light",
        category: "Theme",
        label: "Switch to One Light",
        run: () => updateSettings({ uiTheme: "one-light" }),
      },
      {
        id: "theme-atom-light",
        category: "Theme",
        label: "Switch to Atom Light",
        run: () => updateSettings({ uiTheme: "atom-light" }),
      },
      {
        id: "open-settings",
        category: "Settings View",
        label: "Open Settings",
        shortcut: "Ctrl+,",
        run: () => openSpecialTab("settings", "Settings", "core"),
      },
      {
        id: "open-welcome",
        category: "Welcome",
        label: "Show Welcome Guide",
        run: () => openSpecialTab("welcome", "Welcome"),
      },
      {
        id: "open-about",
        category: "Application",
        label: "About Pyre IDE",
        run: () => openSpecialTab("about", "About"),
      },
      {
        id: "run-python",
        category: "Pyre Python",
        label: "Run Python Script",
        shortcut: "F5",
        run: runPython,
      },
      {
        id: "stop-python",
        category: "Pyre Python",
        label: "Stop Running Python Script",
        run: stopPython,
      },
      {
        id: "toggle-terminal",
        category: "Terminal",
        label: "Open / Focus Terminal",
        run: () => {
          setBottomOpen(true);
          setBottomTab("terminal");
        },
      },
      {
        id: "open-pip-manager",
        category: "Pyre Python",
        label: "Open Pip Package Manager (SDK Manager)",
        run: () => setPipManagerOpen(true),
      },
      {
        id: "rescan-python",
        category: "Pyre Python",
        label: "Re-scan Python Interpreters",
        run: () => {
          setBottomOpen(true);
          setBottomTab("environments");
          void fetchInterpreters();
        },
      },
    ],
    [
      openFuzzyFinder,
      createNewFileTab,
      handleOpenFolderDialog,
      activeTab,
      saveTab,
      toggleAutoSave,
      closeTab,
      activePane.id,
      splitPane,
      updateSettings,
      settings.softWrap,
      settings.autoSave,
      openSpecialTab,
      runPython,
      stopPython,
      fetchInterpreters,
    ]
  );

  // Global Atom Keybindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && e.shiftKey && key === "p") {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      } else if (mod && !e.shiftKey && key === "p") {
        e.preventDefault();
        openFuzzyFinder();
      } else if (mod && !e.shiftKey && key === "\\") {
        e.preventDefault();
        setTreeOpen((v) => !v);
      } else if (mod && !e.shiftKey && e.key === "`") {
        e.preventDefault();
        setBottomOpen((v) => !v);
      } else if (mod && !e.shiftKey && key === "s") {
        e.preventDefault();
        if (activeTab) saveTab(activeTab.id);
      } else if (mod && !e.shiftKey && key === "n") {
        e.preventDefault();
        createNewFileTab();
      } else if (mod && !e.shiftKey && key === "w") {
        e.preventDefault();
        if (activeTab) closeTab(activePane.id, activeTab.id);
      } else if (mod && !e.shiftKey && key === "f") {
        e.preventDefault();
        setFindOpen(true);
        setFindShowReplace(false);
      } else if (mod && !e.shiftKey && key === "h") {
        e.preventDefault();
        setFindOpen(true);
        setFindShowReplace(true);
      } else if (mod && e.shiftKey && key === "f") {
        e.preventDefault();
        setBottomOpen(true);
        setBottomTab("search");
      } else if (mod && e.shiftKey && key === "i") {
        e.preventDefault();
        setAgentOpen((v) => !v);
      } else if (mod && e.shiftKey && key === "l") {
        e.preventDefault();
        setGrammarModalOpen(true);
      } else if (mod && e.shiftKey && key === "o") {
        e.preventDefault();
        handleOpenFolderDialog();
      } else if (mod && e.key === ",") {
        e.preventDefault();
        openSpecialTab("settings", "Settings");
      } else if (e.key === "F5") {
        e.preventDefault();
        runPython();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    openFuzzyFinder,
    activeTab,
    saveTab,
    createNewFileTab,
    closeTab,
    activePane.id,
    handleOpenFolderDialog,
    openSpecialTab,
    runPython,
  ]);

  const topMenus: TopMenuGroup[] = useMemo(
    () => [
      {
        id: "file",
        label: "File",
        items: [
          { label: "New File", shortcut: "Ctrl+N", action: createNewFileTab },
          {
            label: "New Python Project...",
            action: () => {
              void refreshWorkspaceState();
              setProjectManagerTab("new");
              setProjectManagerOpen(true);
            },
          },
          {
            label: "Project Manager...",
            action: () => {
              void refreshWorkspaceState();
              setProjectManagerTab("projects");
              setProjectManagerOpen(true);
            },
          },
          { label: "Open Folder...", shortcut: "Ctrl+Shift+O", action: handleOpenFolderDialog },
          { label: "Find File in Project...", shortcut: "Ctrl+P", action: openFuzzyFinder },
          { separator: true },
          {
            label: "Save",
            shortcut: "Ctrl+S",
            disabled: !activeTab || (activeTab.kind !== "file" && activeTab.kind !== "untitled"),
            action: () => activeTab && saveTab(activeTab.id),
          },
          {
            label: "Auto Save",
            checked: settings.autoSave,
            action: toggleAutoSave,
          },
          { separator: true },
          { label: "Settings", shortcut: "Ctrl+,", action: () => openSpecialTab("settings", "Settings") },
          { separator: true },
          {
            label: "Close Tab",
            shortcut: "Ctrl+W",
            disabled: !activeTab,
            action: () => activeTab && closeTab(activePane.id, activeTab.id),
          },
        ],
      },
      {
        id: "edit",
        label: "Edit",
        items: [
          { label: "Find in Buffer", shortcut: "Ctrl+F", action: () => { setFindOpen(true); setFindShowReplace(false); } },
          { label: "Replace in Buffer", shortcut: "Ctrl+H", action: () => { setFindOpen(true); setFindShowReplace(true); } },
          { separator: true },
          { label: "Toggle Soft Wrap", checked: settings.softWrap, action: () => updateSettings({ softWrap: !settings.softWrap }) },
          { label: "Toggle Line Numbers", checked: settings.showLineNumbers, action: () => updateSettings({ showLineNumbers: !settings.showLineNumbers }) },
          { label: "Toggle Invisibles", checked: settings.showInvisibles, action: () => updateSettings({ showInvisibles: !settings.showInvisibles }) },
        ],
      },
      {
        id: "view",
        label: "View",
        items: [
          { label: "Toggle Tree View", shortcut: "Ctrl+\\", action: () => setTreeOpen((v) => !v) },
          { label: "Toggle Bottom Dock", shortcut: "Ctrl+`", action: () => setBottomOpen((v) => !v) },
          { label: "Toggle Agent Panel", shortcut: "Ctrl+Shift+I", action: () => setAgentOpen((v) => !v) },
          {
            label: "Open Terminal",
            action: () => {
              setBottomOpen(true);
              setBottomTab("terminal");
            },
          },
          { separator: true },
          { label: "Split Right", action: () => splitPane(activePane.id, "horizontal") },
          { label: "Split Down", action: () => splitPane(activePane.id, "vertical") },
          { separator: true },
          { label: "Zoom In", action: () => updateSettings({ fontSize: Math.min(26, settings.fontSize + 1) }) },
          { label: "Zoom Out", action: () => updateSettings({ fontSize: Math.max(10, settings.fontSize - 1) }) },
          { label: "Reset Zoom", action: () => updateSettings({ fontSize: 14 }) },
        ],
      },
      {
        id: "selection",
        label: "Selection",
        items: [
          { label: "Select Grammar...", shortcut: "Ctrl+Shift+L", action: () => setGrammarModalOpen(true) },
          {
            label: "Toggle Line Ending (LF/CRLF)",
            disabled: !activeTab,
            action: () => {
              if (!activeTab) return;
              setTabs((prev) => ({
                ...prev,
                [activeTab.id]: {
                  ...prev[activeTab.id],
                  lineEnding: prev[activeTab.id].lineEnding === "LF" ? "CRLF" : "LF",
                },
              }));
            },
          },
        ],
      },
      {
        id: "find",
        label: "Find",
        items: [
          { label: "Find in Buffer", shortcut: "Ctrl+F", action: () => { setFindOpen(true); setFindShowReplace(false); } },
          { label: "Replace in Buffer", shortcut: "Ctrl+H", action: () => { setFindOpen(true); setFindShowReplace(true); } },
          { label: "Find Next", shortcut: "Enter", action: () => searchControlRef.current?.findNext() },
          { label: "Find Previous", shortcut: "Shift+Enter", action: () => searchControlRef.current?.findPrev() },
          { separator: true },
          {
            label: "Find in Project",
            shortcut: "Ctrl+Shift+F",
            action: () => {
              setBottomOpen(true);
              setBottomTab("search");
            },
          },
        ],
      },
      {
        id: "packages",
        label: "Packages",
        items: [
          { label: "Command Palette", shortcut: "Ctrl+Shift+P", action: () => setCommandPaletteOpen(true) },
          { label: "Fuzzy Finder", shortcut: "Ctrl+P", action: openFuzzyFinder },
          { separator: true },
          { label: "Pyre Python: Run Script", shortcut: "F5", action: runPython },
          {
            label: "Pyre Python: Stop Script",
            disabled: activePid === null,
            action: stopPython,
          },
          {
            label: "Pyre Python: Pip Manager...",
            action: () => setPipManagerOpen(true),
          },
          {
            label: "Pyre Python: Environments",
            action: () => {
              setBottomOpen(true);
              setBottomTab("environments");
            },
          },
        ],
      },
      {
        id: "help",
        label: "Help",
        items: [
          { label: "Welcome Guide", action: () => openSpecialTab("welcome", "Welcome") },
          { label: "Keybindings", action: () => openSpecialTab("settings", "Settings", "keybindings") },
          { separator: true },
          {
            label: "About Pyre IDE",
            action: () => openSpecialTab("about", "About"),
          },
        ],
      },
    ],
    [
      createNewFileTab,
      handleOpenFolderDialog,
      openFuzzyFinder,
      activeTab,
      saveTab,
      openSpecialTab,
      closeTab,
      activePane.id,
      updateSettings,
      settings.softWrap,
      settings.showLineNumbers,
      settings.showInvisibles,
      settings.fontSize,
      splitPane,
      runPython,
      stopPython,
      activePid,
      notify,
      refreshWorkspaceState,
      fetchInterpreters,
      toggleAutoSave,
    ]
  );

  // Mouse drag resizers
  const startTreeResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = treeWidth;
    const onMove = (ev: MouseEvent) => {
      setTreeWidth(Math.max(170, Math.min(520, startW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startAgentResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = agentWidth;
    const onMove = (ev: MouseEvent) => {
      setAgentWidth(Math.max(300, Math.min(760, startW - (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startBottomResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = bottomHeight;
    const onMove = (ev: MouseEvent) => {
      setBottomHeight(Math.max(120, Math.min(520, startH - (ev.clientY - startY))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const renderPaneNode = (node: PaneNode): React.ReactNode => {
    if (node.type === "split") {
      return (
        <div
          key={node.id}
          className={`atom-pane-split ${node.direction}`}
        >
          <div style={{ flex: node.ratio, minWidth: 0, minHeight: 0, display: "flex" }}>
            {renderPaneNode(node.first)}
          </div>
          <div
            className={node.direction === "horizontal" ? "atom-resizer-v" : "atom-resizer-h"}
            onMouseDown={(e) => {
              e.preventDefault();
              const container = e.currentTarget.parentElement;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              const onMove = (ev: MouseEvent) => {
                const r =
                  node.direction === "horizontal"
                    ? (ev.clientX - rect.left) / rect.width
                    : (ev.clientY - rect.top) / rect.height;
                setPaneTree((tree) => updateSplitRatio(tree, node.id, r));
              };
              const onUp = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
              };
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
            }}
          />
          <div style={{ flex: 1 - node.ratio, minWidth: 0, minHeight: 0, display: "flex" }}>
            {renderPaneNode(node.second)}
          </div>
        </div>
      );
    }

    const paneTabs = node.tabIds.map((id) => tabs[id]).filter(Boolean);
    const paneActiveTab = node.activeTabId ? tabs[node.activeTabId] || null : null;
    const isFocusedPane = node.id === activePane.id;
    const isDropTarget = dragOverPaneId === node.id;

    return (
      <div
        key={node.id}
        className={`atom-pane ${isDropTarget ? "drop-target" : ""}`}
        onMouseDown={() => setActivePaneId(node.id)}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/x-pyre-path")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (dragOverPaneId !== node.id) setDragOverPaneId(node.id);
          }
        }}
        onDragLeave={() => {
          if (dragOverPaneId === node.id) setDragOverPaneId(null);
        }}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData("application/x-pyre-path");
          setDragOverPaneId(null);
          if (!raw) return;
          try {
            const data = JSON.parse(raw) as { path: string; isDir: boolean };
            if (!data.isDir && data.path) {
              e.preventDefault();
              e.stopPropagation();
              void openFile(data.path, true, undefined, node.id);
            }
          } catch {
            // ignore
          }
        }}
      >
        <TabBar
          paneId={node.id}
          tabs={paneTabs}
          activeTabId={node.activeTabId}
          isFocusedPane={isFocusedPane}
          onSelectTab={(pid, tid) => {
            if (settings.autoSave) {
              const prevLeaf = findLeaf(paneTree, pid);
              if (prevLeaf?.activeTabId && prevLeaf.activeTabId !== tid) {
                const prevTab = tabs[prevLeaf.activeTabId];
                if (prevTab?.dirty && prevTab.kind === "file" && prevTab.path) {
                  void saveTab(prevTab.id, true);
                }
              }
            }
            setActivePaneId(pid);
            setPaneTree((tree) =>
              updateLeaf(tree, pid, (l) => ({ ...l, activeTabId: tid }))
            );
          }}
          onMakePermanent={(tid) => {
            setTabs((prev) =>
              prev[tid] ? { ...prev, [tid]: { ...prev[tid], pending: false } } : prev
            );
          }}
          onCloseTab={closeTab}
          onCloseOtherTabs={(pid, keepId) => {
            const leaf = findLeaf(paneTree, pid);
            const toRemove = leaf ? leaf.tabIds.filter((id) => id !== keepId) : [];
            setPaneTree((tree) =>
              updateLeaf(tree, pid, (l) => ({
                ...l,
                tabIds: l.tabIds.filter((id) => id === keepId),
                activeTabId: keepId,
              }))
            );
            setTabs((prev) => {
              const next = { ...prev };
              for (const id of toRemove) delete next[id];
              return next;
            });
          }}
          onCloseAllTabs={(pid) => {
            const leaf = findLeaf(paneTree, pid);
            const toRemove = leaf ? leaf.tabIds : [];
            setPaneTree((tree) =>
              updateLeaf(tree, pid, (l) => ({
                ...l,
                tabIds: [],
                activeTabId: null,
              }))
            );
            setTabs((prev) => {
              const next = { ...prev };
              for (const id of toRemove) delete next[id];
              return next;
            });
          }}
          onSplitPane={splitPane}
          onCopyPath={(p) => {
            navigator.clipboard?.writeText(p);
            notify(`Copied path: ${p}`);
          }}
        />

        <div className="atom-pane-body">
          {!paneActiveTab ? (
            <div className="atom-empty-pane">
              <svg width="72" height="72" viewBox="0 0 120 120" fill="none" style={{ opacity: 0.35 }}>
                <circle cx="60" cy="60" r="7" fill="#9da5b4" />
                <ellipse cx="60" cy="60" rx="46" ry="18" transform="rotate(-30 60 60)" stroke="#9da5b4" strokeWidth="2.4" />
                <ellipse cx="60" cy="60" rx="46" ry="18" transform="rotate(30 60 60)" stroke="#9da5b4" strokeWidth="2.4" />
                <ellipse cx="60" cy="60" rx="46" ry="18" transform="rotate(90 60 60)" stroke="#9da5b4" strokeWidth="2.4" />
              </svg>
              <div className="atom-empty-pane-keys">
                <div className="atom-empty-pane-row">
                  <span>Show Command Palette</span>
                  <span className="atom-kbd">Ctrl+Shift+P</span>
                </div>
                <div className="atom-empty-pane-row">
                  <span>Find File in Project</span>
                  <span className="atom-kbd">Ctrl+P</span>
                </div>
                <div className="atom-empty-pane-row">
                  <span>Toggle Tree View</span>
                  <span className="atom-kbd">Ctrl+\</span>
                </div>
                <div className="atom-empty-pane-row">
                  <span>Open Settings</span>
                  <span className="atom-kbd">Ctrl+,</span>
                </div>
              </div>
            </div>
          ) : paneActiveTab.kind === "welcome" ? (
            <WelcomeTab
              settings={settings}
              onUpdateSettings={updateSettings}
              onOpenFolder={handleOpenFolderDialog}
              onOpenProjects={() => {
                void refreshWorkspaceState();
                setProjectManagerTab("projects");
                setProjectManagerOpen(true);
              }}
              onNewFile={createNewFileTab}
              onOpenFuzzyFinder={openFuzzyFinder}
              onOpenCommandPalette={() => setCommandPaletteOpen(true)}
              onOpenSettings={() => openSpecialTab("settings", "Settings", "core")}
              onOpenThemes={() => openSpecialTab("settings", "Settings", "themes")}
              onOpenPythonConsole={() => {
                setBottomOpen(true);
                setBottomTab("terminal");
              }}
            />
          ) : paneActiveTab.kind === "settings" ? (
            <SettingsTab
              settings={settings}
              interpreters={interpreters}
              initialSection={settingsSection}
              onUpdateSettings={updateSettings}
              onResetSettings={resetSettings}
              onRescanInterpreters={fetchInterpreters}
            />
          ) : paneActiveTab.kind === "about" ? (
            <AboutTab
              onCopyText={(label, value) => {
                navigator.clipboard?.writeText(value);
                notify(`Copied ${label}: ${value}`, "info");
              }}
              onOpenWelcome={() => openSpecialTab("welcome", "Welcome")}
              onOpenSettings={() => openSpecialTab("settings", "Settings", "core")}
            />
          ) : (
            <CodeEditor
              tab={paneActiveTab}
              settings={settings}
              isActivePane={isFocusedPane}
              pythonPath={pythonPath}
              projectRoot={rootPath}
              searchTerm={searchTerm}
              replaceTerm={replaceTerm}
              caseSensitive={caseSensitive}
              useRegex={useRegex}
              wholeWord={wholeWord}
              searchOpen={findOpen}
              onFocusPane={() => setActivePaneId(node.id)}
              onBlurEditor={(tid) => {
                if (settings.autoSave) {
                  void saveTab(tid, true);
                }
              }}
              onChangeContent={(tabId, nextContent) => {
                setTabs((prev) => {
                  const current = prev[tabId];
                  if (!current) return prev;
                  return {
                    ...prev,
                    [tabId]: {
                      ...current,
                      content: nextContent,
                      dirty: nextContent !== current.savedContent,
                      pending: false,
                    },
                  };
                });
              }}
              onCursorChange={setCursor}
              onSave={saveTab}
              onRegisterSearchControl={(ctrl) => {
                if (isFocusedPane) {
                  searchControlRef.current = ctrl;
                }
              }}
              onGotoLocations={handleGotoLocations}
              onOpenCommandPalette={() => setCommandPaletteOpen(true)}
              onOpenFind={() => {
                setFindOpen(true);
                setFindShowReplace(false);
              }}
              onSplitPane={(dir) => splitPane(node.id, dir)}
              onNotify={notify}
            />
          )}
        </div>
      </div>
    );
  };

  const projectName = rootPath ? rootPath.split("/").pop() || rootPath : "No Project";

  return (
    <div
      className="atom-app-shell"
      data-atom-theme={settings.uiTheme}
      data-atom-density={settings.uiDensity}
      data-atom-tab-sizing={settings.tabSizing}
      data-atom-tab-close={settings.tabCloseButton}
      data-atom-dock-buttons={settings.hideDockButtons ? "hidden" : "visible"}
      style={getAccentCssVars(settings.accentColor)}
    >
      <MenuBar
        menus={topMenus}
        projectTitle={
          activeTab?.path
            ? `${activeTab.title} — ${projectName}`
            : `${projectName} — Pyre IDE`
        }
        activePid={activePid}
        canRunActivePython={Boolean(activeTab?.path?.endsWith(".py"))}
        onRunPython={runPython}
        onStopPython={stopPython}
      />

      <main className="atom-workspace">
        <div className="atom-workspace-horizontal">
          {treeOpen && (
            <>
              <div className="atom-dock left" style={{ width: `${treeWidth}px` }}>
                <TreeView
                  rootPath={rootPath}
                  selectedPath={selectedTreePath}
                  gitStatuses={gitInfo.statuses}
                  showHiddenFiles={settings.showHiddenFiles}
                  onSelectPath={setSelectedTreePath}
                  onOpenFile={(p, perm) => openFile(p, perm)}
                  onOpenFolderPrompt={handleOpenFolderDialog}
                  onRefreshGit={() => refreshGit(rootPath)}
                  onPathMoved={handlePathMoved}
                  onNotify={notify}
                  refreshSignal={treeRefresh}
                />
              </div>
              <div className="atom-resizer-v" onMouseDown={startTreeResize} />
            </>
          )}

          <div className="atom-workspace-center">
            {/* Signature Atom half-circle edge dock toggle button for Left Tree View */}
            <div className="atom-dock-toggle-button left">
              <button
                type="button"
                className="atom-dock-toggle-button-inner left"
                title={treeOpen ? "Collapse Tree View (Ctrl+\\)" : "Expand Tree View (Ctrl+\\)"}
                onClick={() => setTreeOpen((v) => !v)}
              >
                <span className="atom-dock-toggle-icon">
                  <Octicon name={treeOpen ? "chevron-left" : "chevron-right"} size={14} />
                </span>
              </button>
            </div>

            <div className="atom-pane-container">{renderPaneNode(paneTree)}</div>

            <FindAndReplaceBar
              open={findOpen}
              showReplace={findShowReplace}
              searchTerm={searchTerm}
              replaceTerm={replaceTerm}
              caseSensitive={caseSensitive}
              useRegex={useRegex}
              wholeWord={wholeWord}
              matchStats={matchStats}
              onChangeSearch={setSearchTerm}
              onChangeReplace={setReplaceTerm}
              onToggleCaseSensitive={() => setCaseSensitive((v) => !v)}
              onToggleRegex={() => setUseRegex((v) => !v)}
              onToggleWholeWord={() => setWholeWord((v) => !v)}
              onFindNext={() => searchControlRef.current?.findNext()}
              onFindPrev={() => searchControlRef.current?.findPrev()}
              onReplaceNext={() => searchControlRef.current?.replaceNext()}
              onReplaceAll={() => searchControlRef.current?.replaceAll()}
              onClose={() => setFindOpen(false)}
            />

            {/* Signature Atom half-circle edge dock toggle button for Bottom Dock */}
            {!bottomOpen && (
              <div className="atom-dock-toggle-button bottom">
                <button
                  type="button"
                  className="atom-dock-toggle-button-inner bottom"
                  title="Open Bottom Dock (Ctrl+`)"
                  onClick={() => setBottomOpen(true)}
                >
                  <span className="atom-dock-toggle-icon">
                    <Octicon name="chevron-up" size={14} />
                  </span>
                </button>
              </div>
            )}
          </div>

          <div style={{ display: agentOpen ? "contents" : "none" }}>
            <div className="atom-resizer-v" onMouseDown={startAgentResize} />
            <AgentPanel
              rootPath={rootPath}
              width={agentWidth}
              editorContext={
                activeTab?.kind === "file" && activeTab.path
                  ? { path: activeTab.path, line: cursor.line, selection: null }
                  : null
              }
              onClose={() => setAgentOpen(false)}
              onOpenFile={(p, line) => void openFile(p, true, line)}
              onFileChanged={(p) => void reloadChangedFile(p)}
              onWorkspaceChanged={() => void reloadOpenTabs()}
              onNotify={notify}
            />
          </div>
        </div>

        {bottomOpen && (
          <>
            <div className="atom-resizer-h" onMouseDown={startBottomResize} />
            <BottomDock
              open={bottomOpen}
              height={bottomHeight}
              activeTab={bottomTab}
              rootPath={rootPath}
              logs={logs}
              activePid={activePid}
              pythonPath={pythonPath}
              scriptPath={scriptPath}
              interpreters={interpreters}
              loadingInterpreters={loadingInterpreters}
              references={references}
              referencesTitle={referencesTitle}
              onChangeTab={setBottomTab}
              onClose={() => setBottomOpen(false)}
              onChangePythonPath={setPythonPath}
              onChangeScriptPath={setScriptPath}
              onRunScript={runPython}
              onStopScript={stopPython}
              onSendInput={sendPythonInput}
              onClearLogs={() => setLogs([])}
              onRescanInterpreters={() => void fetchInterpreters()}
              onOpenPipManager={() => setPipManagerOpen(true)}
              onOpenSearchMatch={(path, line) => openFile(path, true, line)}
              onNotify={notify}
            />
          </>
        )}
      </main>

      <StatusBar
        activeTab={activeTab}
        cursor={cursor}
        gitInfo={gitInfo}
        treeOpen={treeOpen}
        bottomOpen={bottomOpen}
        autoSave={settings.autoSave}
        pythonPath={pythonPath}
        projectName={projectName}
        activePid={activePid}
        notification={notification}
        onToggleTree={() => setTreeOpen((v) => !v)}
        onToggleBottom={() => setBottomOpen((v) => !v)}
        onToggleAutoSave={toggleAutoSave}
        onOpenGrammarSelector={() => setGrammarModalOpen(true)}
        onOpenEnvironments={() => {
          setBottomOpen(true);
          setBottomTab("environments");
        }}
        onOpenPipManager={() => setPipManagerOpen(true)}
        onOpenProjects={() => {
          void refreshWorkspaceState();
          setProjectManagerTab("projects");
          setProjectManagerOpen(true);
        }}
        onToggleLineEnding={() => {
          if (!activeTab) return;
          setTabs((prev) => ({
            ...prev,
            [activeTab.id]: {
              ...prev[activeTab.id],
              lineEnding: prev[activeTab.id].lineEnding === "LF" ? "CRLF" : "LF",
            },
          }));
        }}
      />

      <AtomNotifications
        notifications={toasts}
        onDismiss={dismissToast}
        onDismissAll={() => setToasts([])}
      />

      <CommandPaletteModal
        open={commandPaletteOpen}
        commands={commands}
        onClose={() => setCommandPaletteOpen(false)}
      />

      <FuzzyFinderModal
        open={fuzzyFinderOpen}
        files={projectFiles}
        onSelectFile={(p) => openFile(p, true)}
        onClose={() => setFuzzyFinderOpen(false)}
      />

      <GrammarSelectorModal
        open={grammarModalOpen}
        grammars={ATOM_GRAMMARS}
        currentGrammar={activeTab?.grammar || "Plain Text"}
        onSelectGrammar={(grammar) => {
          if (!activeTab) return;
          setTabs((prev) => ({
            ...prev,
            [activeTab.id]: { ...prev[activeTab.id], grammar },
          }));
        }}
        onClose={() => setGrammarModalOpen(false)}
      />

      <OpenFolderModal
        open={openFolderModalOpen}
        currentPath={rootPath}
        onOpenPath={(newPath) => {
          void switchProject(newPath);
          notify(`Opened folder: ${newPath}`, "success");
        }}
        onClose={() => setOpenFolderModalOpen(false)}
      />

      <PipManagerModal
        open={pipManagerOpen}
        rootPath={rootPath}
        pythonPath={pythonPath}
        interpreters={interpreters}
        onChangePythonPath={setPythonPath}
        onNotify={notify}
        onClose={() => setPipManagerOpen(false)}
      />

      <ProjectManagerModal
        open={projectManagerOpen}
        initialTab={projectManagerTab}
        workspaceState={workspaceState}
        currentRootPath={rootPath}
        interpreters={interpreters}
        onOpenProject={(p, py) => void switchProject(p, py)}
        onOpenFolderDialog={handleOpenFolderDialog}
        onRefreshWorkspaceState={() => void refreshWorkspaceState()}
        onNotify={notify}
        onClose={() => setProjectManagerOpen(false)}
      />
    </div>
  );
}

export default App;
