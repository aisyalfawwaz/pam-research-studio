import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Activity,
  ArrowDownToLine,
  AudioWaveform,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FlaskConical,
  Folder,
  FolderOpen,
  Grid2X2,
  Layers,
  Maximize2,
  Moon,
  Orbit,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Save,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Sun,
  Table2,
  Waves,
  Workflow,
  X,
} from "lucide-react";
import { methodKeys, methodLabels } from "../../../packages/contracts";
import type { Method } from "../../../packages/contracts";
import { identity } from "../../../packages/branding";
import { Inspector } from "./InstrumentControls";
import { MenuBar, Modal, Splitter } from "./DesktopControls";
import { LinePlot, RasterPlot, ScenePlot } from "./plots";
import type { Cursor, Palette } from "./plots";
import {
  arrivalWindow,
  BubbleView,
  EmptyView,
  mapDomain,
  Measurements,
  Messages,
  pairs,
  Profiles,
  ProjectTree,
  RunInfo,
  runLabel,
  RunTable,
  SourceTable,
  unitLabel,
} from "./WorkspaceViews";
import { useWorkbench } from "./useWorkbench";
import type { Editor } from "./useWorkbench";
import { WorkflowEditor } from "./WorkflowEditor";
import { LiveView } from "./LiveView";
import { AboutStudio } from "./AboutStudio";
import { CTWorkspace } from "./CTWorkspace";
import { BenchmarkView } from "./BenchmarkView";
import { StudiesView } from "./StudiesView";
import { SpectralView } from "./SpectralView";
import { PAMBenchView } from "./PAMBenchView";
import { PresentationExports } from "./PresentationExports";
import { PeakControls, PeakResults } from "./PeakEvaluation";
import { ErrorBoundary } from "./ErrorBoundary";
import {
  arrayList,
  createNextArray,
  createNextSource,
} from "./arrayGeometry";

function handleTablistKeyDown(event: React.KeyboardEvent<HTMLElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]:not(:disabled)',
    ),
  );
  if (!tabs.length) return;
  event.preventDefault();
  const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
  const nextIndex =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : event.key === "ArrowRight"
          ? (current + 1) % tabs.length
          : (current - 1 + tabs.length) % tabs.length;
  const target = tabs[nextIndex];
  target?.focus();
  target?.click();
}

function StatusCursor({
  editor,
  subscribe,
  getSnapshot,
}: {
  editor: Editor;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => Cursor | null;
}) {
  const cursor = useSyncExternalStore(subscribe, getSnapshot);
  if (!cursor) return null;
  return (
    <span className="coordinate-readout">
      {editor === "rf"
        ? `CH ${Math.round(cursor.x)}  t ${cursor.y.toFixed(3)} µs`
        : `x ${cursor.x.toFixed(3)} mm  z ${cursor.y.toFixed(3)} mm`}
      {cursor.value !== undefined
        ? `  ${cursor.value.toExponential(3)}`
        : ""}
    </span>
  );
}

const INITIAL_LAYOUT = {
  left: 214,
  right: 310,
  bottom: 196,
  project: true,
  properties: true,
  output: true,
};
type Layout = typeof INITIAL_LAYOUT;
function readLayout(): Layout {
  try {
    const v = JSON.parse(localStorage.getItem("pam.layout.v2") || "{}");
    return {
      ...INITIAL_LAYOUT,
      left: Math.max(170, Math.min(340, Number(v.left) || 214)),
      right: Math.max(260, Math.min(440, Number(v.right) || 310)),
      bottom: Math.max(100, Math.min(350, Number(v.bottom) || 196)),
      project: v.project !== false,
      properties: v.properties !== false,
      output: v.output !== false,
    };
  } catch {
    return INITIAL_LAYOUT;
  }
}

export default function App() {
  const [about, setAbout] = useState(false);
  const w = useWorkbench();
  const [layout, setLayout] = useState(readLayout),
    [theme, setTheme] = useState(
      () => localStorage.getItem("pam.theme.v2") || "light",
    );
  const [output, setOutput] = useState<"messages" | "measurements" | "info">(
    "messages",
  );
  const outputRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (outputRef.current) outputRef.current.scrollTop = 0;
  }, [output]);
  const [category, setCategory] = useState<"model" | "analysis">("model"),
    [source, setSource] = useState(0);
  const [sourceFocus, setSourceFocus] = useState(0);
  const [selectedArray, setSelectedArray] = useState(0);
  const [parameterFocus, setParameterFocus] = useState({ kind: "", token: 0 });
  const normalPanels = useRef<Pick<
    typeof INITIAL_LAYOUT,
    "project" | "properties" | "output"
  > | null>(null);
  useEffect(() => {
    const immersive =
      w.editor === "live" ||
      w.editor === "ct" ||
      w.editor === "spectral" ||
      w.editor === "pambench" ||
      w.editor === "benchmark" ||
      w.editor === "bubble" ||
      w.editor === "studies";
    if (immersive && !normalPanels.current) {
      normalPanels.current = {
        project: layout.project,
        properties: layout.properties,
        output: layout.output,
      };
      setLayout((v) => ({
        ...v,
        project: false,
        properties: false,
        output: false,
      }));
    } else if (!immersive && normalPanels.current) {
      const saved = normalPanels.current;
      normalPanels.current = null;
      setLayout((v) => ({
        ...v,
        project: v.project || saved.project,
        properties: v.properties || saved.properties,
        output: v.output || saved.output,
      }));
    }
  }, [w.editor]);
  const [newProject, setNewProject] = useState(false),
    [projectName, setProjectName] = useState("Point source");
  const [exportOpen, setExportOpen] = useState(false),
    [rawExport, setRawExport] = useState(false),
    [help, setHelp] = useState(false);
  const [presentationBusy, setPresentationBusy] = useState(false);
  const [display, setDisplay] = useState<"db" | "linear">("db"),
    [floor, setFloor] = useState(-40),
    [palette, setPalette] = useState<Palette>("viridis");
  const [truth, setTruth] = useState(true),
    [crosshair, setCrosshair] = useState(true),
    [profiles, setProfiles] = useState(true),
    [tiled, setTiled] = useState(false);
  const [reset, setReset] = useState(0),
    [selection, setSelection] = useState<[number, number] | null>(null);
  const cursorRef = useRef<Cursor | null>(null);
  const cursorListenersRef = useRef<Set<() => void>>(new Set());
  const setCursor = useCallback((next: Cursor | null) => {
    cursorRef.current = next;
    cursorListenersRef.current.forEach((listener) => listener());
  }, []);
  const subscribeCursor = useCallback((listener: () => void) => {
    cursorListenersRef.current.add(listener);
    return () => {
      cursorListenersRef.current.delete(listener);
    };
  }, []);
  const getCursorSnapshot = useCallback(() => cursorRef.current, []);
  const [winSize, setWinSize] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 800,
  }));
  useEffect(() => {
    const onResize = () =>
      setWinSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [tabScroll, setTabScroll] = useState({ left: false, right: false });
  const updateTabScroll = useCallback(() => {
    const el = tabsRef.current;
    if (!el) return;
    setTabScroll({
      left: el.scrollLeft > 1,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
    });
  }, []);
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    updateTabScroll();
    const observer = new ResizeObserver(updateTabScroll);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateTabScroll, w.runs.length]);
  useEffect(() => {
    const activeTab = tabsRef.current?.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    );
    activeTab?.scrollIntoView({ block: "nearest", inline: "nearest" });
    updateTabScroll();
  }, [w.editor, updateTabScroll]);
  const [timeView, setTimeView] = useState<"signal" | "record">("signal");
  const [spectrumView, setSpectrumView] = useState("signal");
  const cfg = w.config,
    viewCfg = w.run?.config || cfg;
  useEffect(() => {
    if (!cfg) return;
    const maxArr = Math.max(0, arrayList(cfg).length - 1);
    const maxSrc = Math.max(0, cfg.sources.length - 1);
    if (selectedArray > maxArr) setSelectedArray(maxArr);
    if (source > maxSrc) setSource(maxSrc);
  }, [cfg, selectedArray, source]);
  const requiredSolvers = [
    ...(cfg?.simulation ? [{ id: "jwave", label: "j-Wave" }] : []),
    ...(cfg?.bubble ? [{ id: "jbubble", label: "jBubble" }] : []),
  ];
  const unavailableSolvers = requiredSolvers.filter(
    ({ id }) =>
      !w.backends.some((backend) => backend.id === id && backend.ready),
  );
  const waitingForSolvers =
    unavailableSolvers.length > 0 &&
    !w.backends.length &&
    !w.backendCheckFailed;
  const canSimulate =
    !!w.project && !!cfg && !w.locked && !unavailableSolvers.length;
  const simulationHint =
    !w.ready || w.pending || w.busy
      ? null
      : !w.project
        ? "Create or open a project to enable simulation and save its results."
        : waitingForSolvers
          ? `Checking ${unavailableSolvers.map(({ label }) => label).join(" and ")}…`
          : unavailableSolvers.length
            ? w.backendCheckFailed
              ? "Solver check failed. See Messages for details or load the point-source preset."
              : `${unavailableSolvers.map(({ label }) => label).join(" and ")} unavailable. Run ${unavailableSolvers.map(({ id }) => `scripts/setup-${id}.ps1`).join(" and ")}, then restart the app.`
            : null;
  const canReconstruct =
    !!w.rf &&
    !!w.run &&
    !w.captureChanged &&
    !w.locked &&
    w.analysis.methods.length > 0 &&
    (!w.analysis.methods.includes("atp") || w.analysis.atp_timing_known);
  const canExport = w.run?.status === "complete" && !w.locked;
  const canPresent =
    !!w.run && ["simulated", "complete"].includes(w.run.status) && !w.locked;
  const available = methodKeys.filter((k) => w.run?.metrics?.methods[k]);
  const tracePoints = useMemo(() => pairs(w.trace, 1e6), [w.trace]),
    spectrumPoints = useMemo(() => pairs(w.spectrum, 1e-6), [w.spectrum]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("pam.theme.v2", theme);
  }, [theme]);
  useEffect(
    () =>
      localStorage.setItem(
        "pam.layout.v2",
        JSON.stringify({ ...layout, ...(normalPanels.current || {}) }),
      ),
    [layout],
  );
  useEffect(() => {
    setSelection(null);
    setCursor(null);
    if (w.run?.status === "complete") setOutput("measurements");
  }, [w.run?.id, w.method]);
  useEffect(() => {
    if (w.error) {
      setOutput("messages");
      setLayout((v) => ({ ...v, output: true }));
    }
  }, [w.error]);
  const toggle = (key: "project" | "properties" | "output") =>
    setLayout((v) => ({ ...v, [key]: !v[key] }));
  const fit = () => setReset((v) => v + 1);
  const properties = (tab: "model" | "analysis") => {
    setCategory(tab);
    setLayout((v) => ({ ...v, properties: true }));
  };
  const showMethod = (method: Method) => {
    w.setMethod(method);
    w.setEditor("map");
  };
  const reconstruct = () => {
    if (canReconstruct) {
      setCategory("analysis");
      setOutput("measurements");
      setLayout((v) => ({ ...v, output: true }));
      void w.reconstruct();
    }
  };
  const preset = () => {
    void w.preset();
    setSource(0);
    setCategory("model");
  };
  const keydownRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keydownRef.current = (e: KeyboardEvent) => {
    if (document.querySelector("dialog[open]")) return;
    const ctrl = e.ctrlKey || e.metaKey,
      editing =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement;
    if (e.key === "F1") {
      e.preventDefault();
      setHelp(true);
    } else if (e.key === "F7") {
      e.preventDefault();
      if (w.project && !w.locked) void w.runWorkflow();
    } else if (e.key === "F5") {
      e.preventDefault();
      if (canSimulate) void w.simulate();
    } else if (e.key === "F6") {
      e.preventDefault();
      reconstruct();
    } else if (e.key === "Escape" && w.busy) {
      e.preventDefault();
      void w.cancel();
    } else if (ctrl && e.key.toLowerCase() === "n") {
      e.preventDefault();
      if (!w.locked) setNewProject(true);
    } else if (ctrl && e.key.toLowerCase() === "o") {
      e.preventDefault();
      if (!w.locked) void w.openProject(false);
    } else if (ctrl && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (w.project && !w.locked) void w.save();
    } else if (ctrl && e.key.toLowerCase() === "e") {
      e.preventDefault();
      if (canPresent) setExportOpen(true);
    } else if (ctrl && !editing && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (!w.locked) e.shiftKey ? w.redo() : w.undo();
    } else if (ctrl && !editing && e.key.toLowerCase() === "y") {
      e.preventDefault();
      if (!w.locked) w.redo();
    }
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keydownRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  const menus = [
    {
      label: "File",
      items: [
        {
          label: "New project…",
          shortcut: "Ctrl+N",
          disabled: w.locked,
          action: () => setNewProject(true),
        },
        {
          label: "Open project…",
          shortcut: "Ctrl+O",
          disabled: w.locked,
          action: () => void w.openProject(false),
        },
        {
          label: "Save project",
          shortcut: "Ctrl+S",
          disabled: !w.project || w.locked,
          action: () => void w.save(),
        },
        {
          label: "Import experiment…",
          separator: true,
          disabled: !w.project || w.locked,
          action: () => void w.importBundle(),
        },
        {
          label: "Export experiment…",
          shortcut: "Ctrl+E",
          disabled: !canExport,
          action: () => setExportOpen(true),
        },
        {
          label: "Export channel CSV…",
          disabled: !w.rf || w.locked,
          action: () => void w.exportRF("csv"),
        },
        {
          label: "Export RF HDF5…",
          disabled: !w.rf || w.locked,
          action: () => void w.exportRF("h5"),
        },
        {
          label: "Close application",
          separator: true,
          disabled: w.busy,
          action: () => window.close(),
        },
      ],
    },
    {
      label: "Edit",
      items: [
        {
          label: "Undo model edit",
          shortcut: "Ctrl+Z",
          disabled: !w.canUndo || w.locked,
          action: w.undo,
        },
        {
          label: "Redo model edit",
          shortcut: "Ctrl+Y",
          disabled: !w.canRedo || w.locked,
          action: w.redo,
        },
        {
          label: "Load selected run configuration",
          separator: true,
          disabled: !w.run || w.locked,
          action: w.loadRunConfig,
        },
      ],
    },
    {
      label: "View",
      items: [
        {
          label: "Project panel",
          checked: layout.project,
          action: () => toggle("project"),
        },
        {
          label: "Properties panel",
          checked: layout.properties,
          action: () => toggle("properties"),
        },
        {
          label: "Output panel",
          checked: layout.output,
          action: () => toggle("output"),
        },
        {
          label: "Tile reconstruction plots",
          separator: true,
          checked: tiled,
          action: () => {
            setTiled(!tiled);
            w.setEditor("map");
          },
        },
        {
          label: "Axial / lateral profiles",
          checked: profiles,
          action: () => setProfiles(!profiles),
        },
        {
          label: "Ground-truth markers",
          checked: truth,
          action: () => setTruth(!truth),
        },
        {
          label: "Crosshair",
          checked: crosshair,
          action: () => setCrosshair(!crosshair),
        },
        { label: "Fit plots", separator: true, action: fit },
        {
          label: "Dark theme",
          checked: theme === "dark",
          action: () => setTheme(theme === "dark" ? "light" : "dark"),
        },
        {
          label: "Reset layout",
          separator: true,
          action: () => setLayout(INITIAL_LAYOUT),
        },
      ],
    },
    {
      label: "Simulation",
      items: [
        { label: "Load 64-channel preset", disabled: w.locked, action: preset },
        {
          label: "Simulate RF",
          shortcut: "F5",
          disabled: !canSimulate,
          action: () => void w.simulate(),
        },
        {
          label: "Stop calculation",
          shortcut: "Esc",
          disabled: !w.busy,
          action: () => void w.cancel(),
        },
      ],
    },
    {
      label: "Analysis",
      items: [
        {
          label: "Reconstruct selected methods",
          shortcut: "F6",
          disabled: !canReconstruct,
          action: reconstruct,
        },
        { label: "Method parameters", action: () => properties("analysis") },
        {
          label: "Benchmark saved PAM results",
          action: () => w.setEditor("benchmark"),
        },
        {
          label: "Measurements",
          action: () => {
            setOutput("measurements");
            setLayout((v) => ({ ...v, output: true }));
          },
        },
        {
          label: "Method reference…",
          separator: true,
          action: () => setHelp(true),
        },
      ],
    },
    {
      label: "Help",
      items: [
        { label: "About & credits…", action: () => setAbout(true) },
        {
          label: "Methods and units…",
          shortcut: "F1",
          action: () => setHelp(true),
        },
      ],
    },
  ];
  const leftW = layout.project
    ? Math.max(150, Math.min(layout.left, Math.floor(winSize.w * 0.24)))
    : 0;
  const rightW = layout.properties
    ? Math.max(220, Math.min(layout.right, Math.floor(winSize.w * 0.32)))
    : 0;
  const bottomH = layout.output
    ? Math.max(
        100,
        Math.min(layout.bottom, Math.floor((winSize.h - 160) * 0.38)),
      )
    : 0;
  return (
    <div className="instrument-shell">
      <div className="application-bar">
        <MenuBar menus={menus} />
        <span className="application-name">
          <img src="./brand/app-icon.svg" alt="" />
          PAM Research Studio
          <span className="brand-badge">
            {identity.version.replace(/\.0$/, "")}
          </span>
        </span>
      </div>
      <div
        className="main-toolbar"
        role="toolbar"
        aria-label="Project and calculation commands"
      >
        <div className="tool-group">
          <button
            title="New project (Ctrl+N)"
            disabled={w.locked}
            onClick={() => setNewProject(true)}
          >
            <FilePlus2 size={16} />
            New
          </button>
          <button
            title="Open project (Ctrl+O)"
            disabled={w.locked}
            onClick={() => void w.openProject(false)}
          >
            <FolderOpen size={16} />
            Open
          </button>
          <button
            title="Save project (Ctrl+S)"
            disabled={!w.project || w.locked}
            onClick={() => void w.save()}
          >
            <Save size={16} />
            Save
          </button>
        </div>
        <div className="tool-group">
          <button
            title="Undo model edit (Ctrl+Z)"
            aria-label="Undo model edit"
            disabled={!w.canUndo || w.locked}
            onClick={w.undo}
          >
            <RotateCcw size={15} />
          </button>
          <button
            title="Redo model edit (Ctrl+Y)"
            aria-label="Redo model edit"
            disabled={!w.canRedo || w.locked}
            onClick={w.redo}
          >
            <RotateCw size={15} />
          </button>
        </div>
        <div className="tool-group">
          <button
            title="Load 64-channel point-source preset"
            disabled={w.locked}
            onClick={preset}
          >
            <Radio size={16} />
            Preset
          </button>
          <button
            className="run-command"
            aria-label="Simulate"
            aria-keyshortcuts="F5"
            aria-describedby={simulationHint ? "simulation-hint" : undefined}
            title="Simulate RF (F5)"
            disabled={!canSimulate}
            onClick={() => void w.simulate()}
          >
            <Play size={15} />
            Simulate<kbd>F5</kbd>
          </button>
          <button
            className="reconstruct-command"
            title="Reconstruct selected methods (F6)"
            aria-label="Reconstruct"
            aria-keyshortcuts="F6"
            disabled={!canReconstruct}
            onClick={reconstruct}
          >
            <Layers size={15} />
            Reconstruct<kbd>F6</kbd>
          </button>
          <button
            className="stop-command"
            title="Stop calculation (Esc)"
            aria-label="Stop calculation"
            disabled={!w.busy || w.job?.status === "cancelling"}
            onClick={() => void w.cancel()}
          >
            <Square size={13} />
          </button>
        </div>
        <div className="tool-group">
          <button
            title="Export experiment, report or video (Ctrl+E)"
            disabled={!canPresent}
            onClick={() => setExportOpen(true)}
          >
            <ArrowDownToLine size={16} />
            Export
          </button>
        </div>
        <div className="strip-space" />
        <div className="tool-group theme-group">
          <button
            title={
              theme === "dark"
                ? "Switch to Light Studio theme"
                : "Switch to Dark Instrument theme"
            }
            aria-label="Toggle dark appearance"
            aria-pressed={theme === "dark"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
        <div className="tool-group panel-buttons">
          <button
            title="Project panel"
            aria-label="Toggle Project panel"
            aria-pressed={layout.project}
            onClick={() => toggle("project")}
          >
            <PanelLeft size={16} />
          </button>
          <button
            title="Output panel"
            aria-label="Toggle Output panel"
            aria-pressed={layout.output}
            onClick={() => toggle("output")}
          >
            <PanelBottom size={16} />
          </button>
          <button
            title="Properties panel"
            aria-label="Toggle Properties panel"
            aria-pressed={layout.properties}
            onClick={() => toggle("properties")}
          >
            <PanelRight size={16} />
          </button>
        </div>
      </div>
      <div className="workspace-location">
        <Folder size={13} />
        <strong>{w.project?.name || "Untitled"}</strong>
        <ChevronRight size={12} />
        <span>
          {w.editor === "scene"
            ? "Scene model"
            : w.editor === "rf"
              ? "Channel data"
              : w.editor === "map"
                ? "Reconstruction"
                : w.editor === "spectral"
                  ? "Spectral PAM"
                  : w.editor === "bubble"
                    ? "Bubble dynamics"
                    : w.editor === "workflow"
                      ? "Model builder"
                      : w.editor === "live"
                        ? "Live simulation"
                        : w.editor === "ct"
                          ? "CT medium"
                          : w.editor === "benchmark"
                            ? "PAM benchmark"
                            : w.editor === "studies"
                              ? "Research studies"
                              : w.editor === "pambench"
                                ? "PAMBench validation · Beta"
                                : "Run history"}
        </span>
        <span
          className="location-save"
          data-state={
            !w.project
              ? "unsaved"
              : w.draftStatus.startsWith("Invalid")
                ? "invalid"
                : w.draftStatus === "Saved"
                  ? "saved"
                  : "modified"
          }
        >
          {w.project
            ? w.draftStatus.startsWith("Invalid")
              ? "Invalid draft"
              : w.draftStatus
            : "Not saved"}
        </span>
      </div>
      <div className="document-tabs-bar">
        <button
          type="button"
          className="tab-scroll-btn"
          aria-label="Scroll workspace tabs left"
          disabled={!tabScroll.left}
          onClick={() =>
            tabsRef.current?.scrollBy({ left: -160, behavior: "smooth" })
          }
        >
          <ChevronLeft size={14} />
        </button>
        <div
          ref={tabsRef}
          className="document-tabs"
          role="tablist"
          aria-label="Workspace views"
          onScroll={updateTabScroll}
          onKeyDown={handleTablistKeyDown}
          onWheel={(e) => {
            const el = tabsRef.current;
            if (
              el &&
              el.scrollWidth > el.clientWidth &&
              Math.abs(e.deltaY) > Math.abs(e.deltaX)
            ) {
              el.scrollLeft += e.deltaY;
            }
          }}
        >
          {(
            [
              ["scene", "Scene", Radio],
              ["workflow", "Model builder", Workflow],
              ["live", "Live simulation", Activity],
              ["rf", "RF data", Waves],
              ["bubble", "Bubble dynamics", Orbit],
              ["ct", "CT medium", ScanLine],
              ["map", "Reconstruction", Layers],
              ["spectral", "Spectral", AudioWaveform],
              ["benchmark", "Benchmark", BarChart3],
              ["studies", "Studies", FlaskConical],
              ["pambench", "PAMBench", ShieldCheck],
              ["runs", "Runs", Table2],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              role="tab"
              disabled={w.pending}
              aria-selected={w.editor === key}
              onClick={() => w.setEditor(key)}
            >
              <Icon size={14} />
              {label}
              {key === "pambench" ? (
                <small className="beta-tag">Beta</small>
              ) : null}
              {key === "runs" && w.runs.length ? (
                <small>{w.runs.length}</small>
              ) : null}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="tab-scroll-btn"
          aria-label="Scroll workspace tabs right"
          disabled={!tabScroll.right}
          onClick={() =>
            tabsRef.current?.scrollBy({ left: 160, behavior: "smooth" })
          }
        >
          <ChevronRight size={14} />
        </button>
      </div>
      {simulationHint ? (
        <div className="simulation-hint" role="status">
          <span id="simulation-hint">{simulationHint}</span>
          {!w.project ? (
            <button onClick={() => setNewProject(true)}>New project</button>
          ) : !waitingForSolvers ? (
            <button onClick={preset}>Load point-source preset</button>
          ) : null}
        </div>
      ) : null}
      {w.error ? (
        <div className="error-strip" role="alert">
          <span className="severity-error">Error</span>
          <span>{w.error.split("\n")[0]}</span>
          <button
            onClick={() => {
              setOutput("messages");
              setLayout((v) => ({ ...v, output: true }));
            }}
          >
            Show details
          </button>
          <button aria-label="Dismiss error" onClick={() => w.setError("")}>
            <X size={13} />
          </button>
        </div>
      ) : null}
      <div
        className="desktop-grid"
        style={{
          gridTemplateColumns: `${leftW}px ${layout.project ? 4 : 0}px minmax(220px,1fr) ${layout.properties ? 4 : 0}px ${rightW}px`,
          gridTemplateRows: `minmax(180px,1fr) ${layout.output ? 4 : 0}px ${bottomH}px`,
        }}
      >
        {layout.project ? (
          <aside className="project-dock" aria-label="Project panel">
            <div className="dock-title">
              <span>Project</span>
              <button
                aria-label="Hide Project panel"
                onClick={() => toggle("project")}
              >
                <X size={12} />
              </button>
            </div>
            <ProjectTree
              w={w}
              selectedArray={selectedArray}
              selectedSource={source}
              onArray={(i) => {
                setSelectedArray(i);
                setCategory("model");
                setLayout((v) => ({ ...v, properties: true }));
                setParameterFocus((v) => ({
                  kind: "probe",
                  token: v.token + 1,
                }));
                w.setEditor("scene");
              }}
              onSource={(i) => {
                setSource(i);
                setSourceFocus((v) => v + 1);
                setCategory("model");
                setLayout((v) => ({ ...v, properties: true }));
                w.setEditor("scene");
              }}
              onMethod={showMethod}
            />
            <div className="workspace-variables">
              <div className="dock-title secondary-title">Model summary</div>
              {cfg ? (
                <dl>
                  <dt>Medium</dt>
                  <dd>{cfg.sound_speed_m_s} m/s</dd>
                  <dt>Sources</dt>
                  <dd>{cfg.sources.length}</dd>
                  <dt>Channels</dt>
                  <dd>{cfg.channels}</dd>
                  <dt>Sample rate</dt>
                  <dd>{cfg.sampling_hz / 1e6} MHz</dd>
                  <dt>Grid</dt>
                  <dd>
                    {cfg.grid_n} × {cfg.grid_n}
                  </dd>
                </dl>
              ) : null}
            </div>
          </aside>
        ) : null}
        {layout.project ? (
          <Splitter
            className="left-split"
            label="Resize Project panel"
            value={layout.left}
            min={170}
            max={340}
            onChange={(left) => setLayout((v) => ({ ...v, left }))}
          />
        ) : null}
        <main className="editor-dock" aria-label="Scientific workspace">
          {cfg && w.editor === "scene" ? (
            <ErrorBoundary label="Scene CAD workspace">
              <div className="scene-workspace">
              <div className="editor-strip">
                <strong>Scene model</strong>
                <span>Draft</span>
                <div className="strip-space" />
                <span>
                  {cfg.sources.length}{" "}
                  {cfg.bubble
                    ? cfg.sources.length === 1
                      ? "microbubble"
                      : "microbubbles"
                    : cfg.sources.length === 1
                      ? "source"
                      : "sources"}{" "}
                  · {arrayList(cfg).length}{" "}
                  {arrayList(cfg).length === 1 ? "array" : "arrays"} ·{" "}
                  {cfg.channels} ch
                </span>
                <button
                  title="Edit model properties"
                  onClick={() => properties("model")}
                >
                  <SlidersHorizontal size={13} />
                </button>
              </div>
              <ScenePlot
                onGestureStart={w.beginGesture}
                onGestureEnd={w.endGesture}
                selectedArray={selectedArray}
                onSelectArray={(i) => {
                  setSelectedArray(i);
                  setCategory("model");
                  setLayout((v) => ({ ...v, properties: true }));
                  setParameterFocus((v) => ({
                    kind: "probe",
                    token: v.token + 1,
                  }));
                }}
                cfg={cfg}
                onChange={w.editConfig}
                selectedSource={source}
                onSelectSource={(i) => {
                  setSource(i);
                  setSourceFocus((v) => v + 1);
                  setCategory("model");
                }}
                onCursor={setCursor}
                disabled={w.locked}
                reset={reset}
              />
              <SourceTable
                cfg={cfg}
                selected={source}
                selectedArray={selectedArray}
                disabled={w.locked}
                onSelect={(i) => {
                  setSource(i);
                  setSourceFocus((v) => v + 1);
                  properties("model");
                }}
                onSelectArray={(i) => {
                  setSelectedArray(i);
                  setCategory("model");
                  setLayout((v) => ({ ...v, properties: true }));
                  setParameterFocus((v) => ({
                    kind: "probe",
                    token: v.token + 1,
                  }));
                }}
                onAddSource={() => {
                  const next = createNextSource(cfg, source);
                  if (!next) return;
                  w.editConfig({ ...cfg, sources: [...cfg.sources, next] });
                  setSource(cfg.sources.length);
                  setSourceFocus((v) => v + 1);
                }}
                onRemoveSource={(i) => {
                  if (cfg.sources.length <= 1) return;
                  w.editConfig({
                    ...cfg,
                    sources: cfg.sources.filter((_, idx) => idx !== i),
                  });
                  setSource((prev) =>
                    Math.max(0, Math.min(prev, cfg.sources.length - 2)),
                  );
                }}
                onAddArray={() => {
                  const existing = arrayList(cfg);
                  const next = createNextArray(cfg, existing, 0);
                  if (!next) return;
                  const updated = [...existing, next];
                  w.editConfig({
                    ...cfg,
                    arrays: updated,
                    channels: updated.reduce((s, a) => s + a.elements, 0),
                    pitch_m: updated[0]?.pitch_m ?? cfg.pitch_m,
                    active_channels: null,
                    receiver_offsets_m: undefined,
                  });
                  setSelectedArray(existing.length);
                  setCategory("model");
                  setLayout((v) => ({ ...v, properties: true }));
                  setParameterFocus((v) => ({
                    kind: "probe",
                    token: v.token + 1,
                  }));
                }}
                onRemoveArray={(i) => {
                  const existing = arrayList(cfg);
                  if (existing.length <= 1) return;
                  const updated = existing.filter((_, idx) => idx !== i);
                  w.editConfig({
                    ...cfg,
                    arrays: updated,
                    channels: updated.reduce((s, a) => s + a.elements, 0),
                    pitch_m: updated[0]?.pitch_m ?? cfg.pitch_m,
                    active_channels: null,
                    receiver_offsets_m: undefined,
                  });
                  setSelectedArray((prev) =>
                    Math.max(0, Math.min(prev, updated.length - 1)),
                  );
                }}
              />
              </div>
            </ErrorBoundary>
          ) : null}
          {w.editor === "bubble" ? (
            <ErrorBoundary label="Bubble dynamics">
              <BubbleView
                trace={w.bubbleTrace}
                run={w.run}
                sourceIndex={w.bubbleSource}
                onSource={w.setBubbleSource}
              />
            </ErrorBoundary>
          ) : null}
          {w.editor === "studies" ? (
            <ErrorBoundary label="Research studies">
              <StudiesView key={w.project?.project_id || "none"} w={w} />
            </ErrorBoundary>
          ) : null}
          {w.editor === "ct" ? (
            <ErrorBoundary label="CT medium">
              <CTWorkspace
                w={w}
                onScene={() => w.setEditor("scene")}
                onExpand={() =>
                  setLayout((v) => ({
                    ...v,
                    project: false,
                    properties: false,
                    output: false,
                  }))
                }
              />
            </ErrorBoundary>
          ) : null}
          {w.editor === "workflow" ? (
            <ErrorBoundary label="Model builder">
              <WorkflowEditor
              w={w}
              onInspect={(kind) => {
                if (kind === "ct") {
                  w.setEditor("ct");
                  return;
                }
                setCategory(
                  kind === "reconstruct" || kind === "dsp"
                    ? "analysis"
                    : "model",
                );
                setLayout((v) => ({ ...v, properties: true }));
                setParameterFocus((v) => ({ kind, token: v.token + 1 }));
              }}
              onScene={() => {
                w.setEditor("scene");
                setCategory("model");
                setLayout((v) => ({ ...v, properties: true }));
                setParameterFocus((v) => ({
                  kind: "probe",
                  token: v.token + 1,
                }));
              }}
              onExpand={() =>
                setLayout((v) => ({
                  ...v,
                  project: false,
                  properties: false,
                  output: false,
                }))
              }
              />
            </ErrorBoundary>
          ) : null}
          {w.editor === "live" ? (
            <ErrorBoundary label="Live simulation">
              <LiveView
                w={w}
                onExpand={() =>
                  setLayout((v) => ({
                    ...v,
                    project: false,
                    properties: false,
                    output: false,
                  }))
                }
              />
            </ErrorBoundary>
          ) : null}
          {w.editor === "rf" ? (
            <ErrorBoundary label="RF data">
              {w.run && w.rf && viewCfg ? (
                <div className="rf-workspace">
                <div className="editor-strip">
                  <strong>RF · {runLabel(w.run.id, w.runs)}</strong>
                  <span>
                    {viewCfg.samples.toLocaleString()} × {viewCfg.channels}
                  </span>
                  <div className="strip-space" />
                  <label>
                    Channel{" "}
                    <input
                      aria-label="Selected channel"
                      type="number"
                      min={0}
                      max={viewCfg.channels - 1}
                      value={Math.min(w.channel, viewCfg.channels - 1)}
                      onChange={(e) =>
                        w.setChannel(
                          Math.max(
                            0,
                            Math.min(
                              viewCfg.channels - 1,
                              Math.round(e.target.valueAsNumber || 0),
                            ),
                          ),
                        )
                      }
                    />
                  </label>
                  <label>
                    Signal{" "}
                    <select
                      aria-label="RF signal"
                      value={w.conditioned ? "processed" : "raw"}
                      onChange={(e) =>
                        w.setSignal(e.target.value as "raw" | "processed")
                      }
                    >
                      <option value="raw">Raw acquisition</option>
                      <option
                        value="processed"
                        disabled={
                          !w.run?.config.processing ||
                          w.run?.status !== "complete"
                        }
                      >
                        Conditioned · SciPy
                      </option>
                    </select>
                  </label>
                  <button
                    disabled={w.locked}
                    onClick={() => void w.exportRF("csv")}
                  >
                    CSV
                  </button>
                  <button
                    disabled={w.locked}
                    onClick={() => void w.exportRF("h5")}
                  >
                    HDF5
                  </button>
                </div>
                {w.captureChanged ? (
                  <div className="run-notice">
                    Scene or acquisition changed. Simulate to update RF data.
                  </div>
                ) : null}
                <div className="rf-plots">
                  <RasterPlot
                    array={w.rf}
                    title="RF overview"
                    display="signed"
                    domain={{
                      x0: 0,
                      x1: viewCfg.channels - 1,
                      y0: viewCfg.capture_t0_s * 1e6,
                      y1:
                        (viewCfg.capture_t0_s +
                          (viewCfg.samples - 1) / viewCfg.sampling_hz) *
                        1e6,
                    }}
                    xLabel="Channel (zero-based)"
                    yLabel="Receive time (µs)"
                    onCursor={setCursor}
                    onPick={(x) =>
                      w.setChannel(
                        Math.max(
                          0,
                          Math.min(viewCfg.channels - 1, Math.round(x)),
                        ),
                      )
                    }
                    reset={reset}
                  />
                  <div className="rf-traces">
                    <div className="trace-controls">
                      <label>
                        Spectrum{" "}
                        <select
                          aria-label="Spectrum content"
                          value={spectrumView}
                          onChange={(e) => setSpectrumView(e.target.value)}
                        >
                          <option value="signal">Signal FFT</option>
                          <option value="filter" disabled={!w.dspResponse}>
                            Receive filter response
                          </option>
                        </select>
                      </label>
                      <label>
                        Trace window{" "}
                        <select
                          aria-label="Trace window"
                          value={timeView}
                          onChange={(e) =>
                            setTimeView(e.target.value as "signal" | "record")
                          }
                        >
                          <option value="signal">Source arrivals</option>
                          <option value="record">Full record</option>
                        </select>
                      </label>
                      <span>
                        CH {Math.min(w.channel, viewCfg.channels - 1)}
                      </span>
                      <input
                        aria-label="Channel slider"
                        type="range"
                        min={0}
                        max={viewCfg.channels - 1}
                        value={Math.min(w.channel, viewCfg.channels - 1)}
                        onChange={(e) => w.setChannel(Number(e.target.value))}
                      />
                    </div>
                    <LinePlot
                      points={tracePoints}
                      title="Channel waveform"
                      xLabel="Receive time (µs)"
                      yLabel="Amplitude (a.u.)"
                      symmetric
                      xWindow={
                        timeView === "signal"
                          ? arrivalWindow(viewCfg)
                          : undefined
                      }
                    />
                    {spectrumView === "filter" && w.dspResponse ? (
                      <LinePlot
                        points={pairs(w.dspResponse, 1e-6)}
                        title="Receive filter · forward/backward response"
                        xLabel="Frequency (MHz)"
                        yLabel="Amplitude gain · DC/trend not shown"
                      />
                    ) : (
                      <LinePlot
                        points={spectrumPoints}
                        title="Amplitude spectrum"
                        xLabel="Frequency (MHz)"
                        yLabel="a.u. · Hann window"
                      />
                    )}
                  </div>
                </div>
                <div className="data-footnote">
                  Overview: {w.rf.shape[0]} signed peak bins. Traces and FFT use
                  all {viewCfg.samples} samples. Channel order follows array
                  order then local element order.{" "}
                  {w.conditioned
                    ? "Conditioned RF; CSV exports this conditioned trace. HDF5 retains all RF datasets."
                    : "Raw acquisition RF."}
                </div>
              </div>
            ) : (
              <EmptyView
                title={
                  w.arraysLoading ? "Loading RF data…" : "No RF data selected"
                }
                text="Simulate the scene or select an RF run in the Project panel."
                action={
                  canSimulate
                    ? { label: "Simulate RF", run: () => void w.simulate() }
                    : undefined
                }
              />
            )}
            </ErrorBoundary>
          ) : null}
          {w.editor === "map" ? (
            <ErrorBoundary label="Reconstruction">
              {w.run?.metrics && viewCfg && available.length ? (
                <div className="map-workspace">
                <div className="editor-strip result-strip">
                  <strong>{runLabel(w.run.id, w.runs)}</strong>
                  <div
                    className="method-tabs"
                    role="tablist"
                    aria-label="Reconstruction method"
                  >
                    {methodKeys.map((k) => (
                      <button
                        key={k}
                        role="tab"
                        aria-selected={w.method === k}
                        disabled={!w.maps[k]}
                        title={
                          available.includes(k)
                            ? methodLabels[k]
                            : "Not calculated in this run"
                        }
                        onClick={() => w.setMethod(k)}
                      >
                        {k.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <div className="strip-space" />
                  <button
                    aria-label="Tile results"
                    title="Tile result plots"
                    aria-pressed={tiled}
                    onClick={() => setTiled(!tiled)}
                  >
                    <Grid2X2 size={14} />
                  </button>
                  <button
                    aria-label="Fit plots"
                    title="Fit plots"
                    onClick={fit}
                  >
                    <Maximize2 size={14} />
                  </button>
                </div>
                <div className="display-strip">
                  <label>
                    Display{" "}
                    <select
                      aria-label="Map display"
                      value={display}
                      onChange={(e) =>
                        setDisplay(e.target.value as "db" | "linear")
                      }
                    >
                      <option value="db">Relative dB</option>
                      <option value="linear">Linear</option>
                    </select>
                  </label>
                  <label>
                    Range{" "}
                    <select
                      aria-label="Dynamic range"
                      value={floor}
                      onChange={(e) => setFloor(Number(e.target.value))}
                    >
                      <option value={-20}>20 dB</option>
                      <option value={-40}>40 dB</option>
                      <option value={-60}>60 dB</option>
                    </select>
                  </label>
                  <label>
                    Colour{" "}
                    <select
                      aria-label="Colour map"
                      value={palette}
                      onChange={(e) => setPalette(e.target.value as Palette)}
                    >
                      <option value="viridis">Viridis</option>
                      <option value="thermal">Thermal</option>
                      <option value="gray">Grayscale</option>
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={truth}
                      onChange={(e) => setTruth(e.target.checked)}
                    />
                    Truth
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={profiles}
                      onChange={(e) => setProfiles(e.target.checked)}
                    />
                    Profiles
                  </label>
                  <button
                    className="text-command"
                    onClick={() => setHelp(true)}
                  >
                    Method…
                  </button>
                </div>
                <PeakControls
                  value={w.peakSettings}
                  onChange={w.setPeakSettings}
                  disabled={w.locked}
                />
                <PeakResults
                  compact
                  evaluation={w.peakReport?.methods[w.method]?.detections}
                />
                {w.draftDiffers || w.analysisDiffers ? (
                  <div className="run-notice">
                    {w.captureChanged
                      ? "Scene or acquisition changed. Simulate to update RF."
                      : "Draft analysis settings differ from this saved result."}
                    <button
                      disabled={w.locked}
                      onClick={() => void w.loadRunConfig()}
                    >
                      Load run into draft
                    </button>
                  </div>
                ) : null}
                <div
                  className={
                    tiled
                      ? "tile-results"
                      : `result-plots ${profiles ? "with-profiles" : ""}`
                  }
                >
                  {tiled ? (
                    available.map((k) =>
                      w.maps[k] ? (
                        <RasterPlot
                          key={k}
                          array={w.maps[k]!}
                          title={`${methodLabels[k]} · ${unitLabel(w.run!.methods[k]?.unit)}`}
                          detections={w.peakReport?.methods[k]?.detections}
                          domain={mapDomain(viewCfg)}
                          xLabel="Lateral x (mm)"
                          yLabel="Depth z (mm)"
                          display={display}
                          floor={floor}
                          palette={palette}
                          truth={
                            truth
                              ? viewCfg.sources.map((s) => [
                                  s.x_m * 1000,
                                  s.z_m * 1000,
                                ])
                              : []
                          }
                          peak={[
                            w.run!.metrics!.methods[k]!.peak_x_m * 1000,
                            w.run!.metrics!.methods[k]!.peak_z_m * 1000,
                          ]}
                          showCrosshair={crosshair}
                          onCursor={setCursor}
                          reset={reset}
                        />
                      ) : null,
                    )
                  ) : w.maps[w.method] && w.run.metrics.methods[w.method] ? (
                    <>
                      <RasterPlot
                        array={w.maps[w.method]!}
                        title={`${methodLabels[w.method]} · ${unitLabel(w.run.methods[w.method]?.unit)}`}
                        detections={w.peakReport?.methods[w.method]?.detections}
                        domain={mapDomain(viewCfg)}
                        xLabel="Lateral x (mm)"
                        yLabel="Depth z (mm)"
                        display={display}
                        floor={floor}
                        palette={palette}
                        truth={
                          truth
                            ? viewCfg.sources.map((s) => [
                                s.x_m * 1000,
                                s.z_m * 1000,
                              ])
                            : []
                        }
                        peak={[
                          w.run.metrics.methods[w.method]!.peak_x_m * 1000,
                          w.run.metrics.methods[w.method]!.peak_z_m * 1000,
                        ]}
                        selection={selection || undefined}
                        onPick={(x, y) => setSelection([x, y])}
                        onCursor={setCursor}
                        reset={reset}
                        showCrosshair={crosshair}
                      />
                      {profiles ? (
                        <Profiles
                          array={w.maps[w.method]!}
                          cfg={viewCfg}
                          selection={
                            selection || [
                              w.run.metrics.methods[w.method]!.peak_x_m * 1000,
                              w.run.metrics.methods[w.method]!.peak_z_m * 1000,
                            ]
                          }
                        />
                      ) : null}
                    </>
                  ) : (
                    <EmptyView title="Loading reconstruction…" />
                  )}
                </div>
                <div className="data-footnote">
                  <span>◇ Peak · + Ground truth</span>
                  <span>
                    {w.run.methods[w.method]?.status === "experimental"
                      ? "Experimental method"
                      : "Reference implementation"}{" "}
                    · {w.run.methods[w.method]?.method_version}
                  </span>
                  <span>
                    {viewCfg.grid_n} × {viewCfg.grid_n} ·{" "}
                    {display === "db" ? "10 log₁₀(P / max P)" : "Linear values"}
                  </span>
                </div>
              </div>
            ) : (
              <EmptyView
                title={
                  w.arraysLoading
                    ? "Loading reconstruction…"
                    : "No reconstruction selected"
                }
                text="Select RF data, choose methods in Analysis properties, then reconstruct."
                action={
                  canReconstruct
                    ? { label: "Reconstruct", run: reconstruct }
                    : undefined
                }
              />
            )}
            </ErrorBoundary>
          ) : null}
          {w.editor === "spectral" ? (
            <ErrorBoundary label="Spectral PAM">
              <SpectralView w={w} onCursor={setCursor} />
            </ErrorBoundary>
          ) : null}
          {w.editor === "runs" ? (
            <ErrorBoundary label="Run history">
              <RunTable
                runs={w.runs}
                current={w.run?.id}
                locked={w.locked}
                select={(id) => void w.selectRun(id)}
              />
            </ErrorBoundary>
          ) : null}
          {w.editor === "benchmark" ? (
            <ErrorBoundary label="PAM benchmark">
              <BenchmarkView w={w} />
            </ErrorBoundary>
          ) : null}
          {w.editor === "pambench" ? (
            <ErrorBoundary label="PAMBench validation">
              <PAMBenchView w={w} />
            </ErrorBoundary>
          ) : null}
          {!cfg ? (
            <EmptyView title="Connecting to calculation engine…" />
          ) : null}
        </main>
        {layout.properties ? (
          <Splitter
            className="right-split"
            label="Resize Properties panel"
            value={layout.right}
            min={260}
            max={440}
            direction={-1}
            onChange={(right) => setLayout((v) => ({ ...v, right }))}
          />
        ) : null}
        {layout.properties ? (
          <aside className="properties-dock" aria-label="Properties panel">
            {cfg ? (
              <Inspector
                focus={parameterFocus}
                selectedArray={selectedArray}
                onSelectArray={setSelectedArray}
                backends={w.backends}
                cfg={cfg}
                onChange={w.editConfig}
                analysis={w.analysis}
                onAnalysis={w.editAnalysis}
                source={source}
                onSource={setSource}
                sourceFocus={sourceFocus}
                disabled={w.locked}
                draftStatus={w.draftStatus}
                category={category}
                onCategory={setCategory}
              />
            ) : (
              <div className="dock-title">Properties</div>
            )}
          </aside>
        ) : null}
        {layout.output ? (
          <Splitter
            className="bottom-split"
            label="Resize Output panel"
            value={layout.bottom}
            min={100}
            max={350}
            axis="y"
            direction={-1}
            onChange={(bottom) => setLayout((v) => ({ ...v, bottom }))}
          />
        ) : null}
        {layout.output ? (
          <section className="output-dock" aria-label="Output panel">
            <div className="output-tabs">
              <div
                className="output-tablist"
                role="tablist"
                aria-label="Output tabs"
                onKeyDown={handleTablistKeyDown}
              >
                <button
                  role="tab"
                  aria-selected={output === "messages"}
                  onClick={() => setOutput("messages")}
                >
                  Messages <small>{w.messages.length}</small>
                </button>
                <button
                  role="tab"
                  aria-selected={output === "measurements"}
                  onClick={() => setOutput("measurements")}
                >
                  Measurements
                </button>
                <button
                  role="tab"
                  aria-selected={output === "info"}
                  onClick={() => setOutput("info")}
                >
                  Run info
                </button>
              </div>
              <div className="strip-space" />
              {output === "messages" ? (
                <button
                  className="clear-output"
                  onClick={() => w.setMessages([])}
                >
                  Clear
                </button>
              ) : null}
              <button
                className="dock-close"
                aria-label="Hide Output panel"
                onClick={() => toggle("output")}
              >
                <X size={12} />
              </button>
            </div>
            <div className="output-content" ref={outputRef}>
              {output === "messages" ? (
                <Messages messages={w.messages} />
              ) : output === "measurements" ? (
                <Measurements
                  run={w.run}
                  method={w.method}
                  select={showMethod}
                />
              ) : (
                <RunInfo run={w.run} />
              )}
            </div>
          </section>
        ) : null}
      </div>
      <footer className="instrument-status" role="status">
        <span
          className={`engine-indicator ${w.busy ? "busy" : w.ready ? "ready" : ""}`}
        />
        <span>
          {!w.ready
            ? "Connecting"
            : w.busy
              ? w.job?.status === "cancelling"
                ? "Stopping…"
                : w.job?.stage === "simulate"
                  ? "Simulating RF…"
                  : w.job?.stage === "reconstruct"
                    ? "Reconstructing…"
                    : w.job?.stage
              : "Ready"}
        </span>
        {w.busy ? (
          <>
            <progress
              aria-label="Calculation progress"
              value={
                (cfg?.simulation || cfg?.bubble) &&
                w.job?.stage !== "reconstruct"
                  ? undefined
                  : w.job?.progress || 0
              }
              max={1}
            />
            {(cfg?.simulation || cfg?.bubble) &&
            w.job?.stage !== "reconstruct" ? null : (
              <span>{Math.round((w.job?.progress || 0) * 100)}%</span>
            )}
          </>
        ) : null}
        <span className="status-divider" />
        <span className="status-project">{w.project?.name || "No project"}</span>
        <div className="strip-space" />
        <StatusCursor
          editor={w.editor}
          subscribe={subscribeCursor}
          getSnapshot={getCursorSnapshot}
        />
        <span className="status-divider" />
        <span className="status-pill">
          {(w.editor === "scene" ? cfg : viewCfg)?.coupling
            ? "jBubble → j-Wave → NumPy"
            : (w.editor === "scene" ? cfg : viewCfg)?.simulation
              ? "j-Wave → NumPy"
              : (w.editor === "scene" ? cfg : viewCfg)?.bubble
                ? "jBubble → NumPy"
                : "NumPy"}{" "}
          · CPU · float64
        </span>
        {w.run?.metrics ? (
          <span className="status-pill">
            {(w.run.metrics.runtime_ms / 1000).toFixed(3)} s
          </span>
        ) : null}
      </footer>
      <Modal
        open={newProject}
        title="New project"
        onClose={() => setNewProject(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void w
              .openProject(true, projectName.trim())
              .then(() => setNewProject(false));
          }}
        >
          <label className="dialog-field">
            Name
            <input
              autoFocus
              value={projectName}
              maxLength={120}
              onChange={(e) => setProjectName(e.target.value)}
            />
          </label>
          <p>Choose a new project folder in the next dialog.</p>
          <div className="dialog-buttons">
            <button type="button" onClick={() => setNewProject(false)}>
              Cancel
            </button>
            <button
              className="default-button"
              type="submit"
              disabled={!projectName.trim() || w.locked}
            >
              Create
            </button>
          </div>
        </form>
      </Modal>
      <Modal
        open={exportOpen}
        title="Export experiment"
        onClose={() => {
          if (!presentationBusy) setExportOpen(false);
        }}
      >
        <dl className="export-summary">
          <dt>Run</dt>
          <dd>{w.run?.id.slice(0, 8)}</dd>
          <dt>Methods</dt>
          <dd>{available.map((k) => k.toUpperCase()).join(", ")}</dd>
          <dt>Format</dt>
          <dd>ZIP + companion folder</dd>
        </dl>
        <label className="check-row">
          <input
            type="checkbox"
            checked={rawExport}
            onChange={(e) => setRawExport(e.target.checked)}
          />
          Include raw RF data
        </label>
        <p>
          Configuration, maps, measurements, figures, citations and checksums
          are included.
        </p>
        <PresentationExports w={w} onBusy={setPresentationBusy} />
        <div className="dialog-buttons">
          <button
            disabled={presentationBusy}
            onClick={() => setExportOpen(false)}
          >
            Close
          </button>
          <button
            className="default-button"
            disabled={!canExport || presentationBusy}
            onClick={() => {
              setExportOpen(false);
              void w.exportBundle(rawExport);
            }}
          >
            Export ZIP…
          </button>
        </div>
      </Modal>
      <Modal
        open={about}
        title="About PAM Research Studio"
        className="about-dialog"
        onClose={() => setAbout(false)}
      >
        <AboutStudio />
        <div className="dialog-buttons">
          <button onClick={() => setAbout(false)}>Close</button>
        </div>
      </Modal>
      <Modal
        open={help}
        title="Method reference"
        className="method-dialog"
        onClose={() => setHelp(false)}
      >
        <div
          className="reference-methods"
          role="tablist"
          aria-label="Method reference tabs"
        >
          {methodKeys.map((k) => (
            <button
              role="tab"
              key={k}
              aria-selected={w.method === k}
              onClick={() => w.setMethod(k)}
            >
              {k.toUpperCase()}
            </button>
          ))}
        </div>
        <h2>{methodLabels[w.method]}</h2>
        <dl className="method-definition">
          <dt>Definition</dt>
          <dd>
            <code>{w.registry[w.method]?.definition}</code>
          </dd>
          <dt>Output</dt>
          <dd>
            {w.registry[w.method]?.quantity} ·{" "}
            {unitLabel(w.registry[w.method]?.unit)}
          </dd>
          <dt>Status</dt>
          <dd>{w.registry[w.method]?.status}</dd>
          <dt>Reference</dt>
          <dd>
            {w.registry[w.method]?.reference ||
              "Gyöngy & Coussios (2010), DOI 10.1121/1.3467491; explicit reference variant."}
          </dd>
        </dl>
        {w.method !== "sparse" && (
          <p>
            Receive alignment uses sₘ(u + distanceₘ/c), where u is emission time.
            Acquisition sample n occurs at t₀ + n/fₛ. Amplitude units are arbitrary.
          </p>
        )}
        {w.method === "sparse" ? (
          <p>
            Sparse L1 fits cross-channel spectra at the configured carrier.
            Strongly coherent emitters can bias source power. Run info records
            the sampled baselines, residual, and iteration count.
          </p>
        ) : w.method === "rcb" ? (
          <p>
            The steering uncertainty constraint is solved independently of
            numerical loading. Spatial smoothing changes the effective aperture.
            Condition numbers are recorded in Run info.
          </p>
        ) : w.method === "atp" ? (
          <p>
            ATP requires known short-pulse timing. Known-emission mode uses
            receive propagation only. Plane-wave mode also uses (z − zₚₗₐₙₑ)/c.
            Ground-truth coordinates are not used to calculate the image.
          </p>
        ) : w.method === "tea" ? (
          <p>
            Coherent exposure is integrated without self-energy subtraction.
            This is an explicit TEA variant, not a claim of equivalence to all
            published formulations.
          </p>
        ) : null}
        <p>
          Error measures the global peak to nearest truth. FWHM is omitted for
          multiple sources and truncated lobes. Synthetic tests do not establish
          clinical validity.
        </p>
        <div className="dialog-buttons">
          <button onClick={() => setHelp(false)}>Close</button>
        </div>
      </Modal>
    </div>
  );
}
