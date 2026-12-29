import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Activity, MessageSquare, PanelLeft, PanelRight, Settings2 } from "lucide-react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { messages } from "../../shared/i18n";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Separator } from "@/components/ui/separator";
import { ErrorNotice } from "@/design-system/error-notice";
import { Flow } from "@/design-system/flow";
import { panelSizes, useDesktopLayout } from "@/design-system/layout";
import { Text } from "@/design-system/typography";
import { ActivityTrace, type Turn } from "./activity";
import { ThemePicker } from "./theme";
import { TopBar } from "./top-bar";

const { ui } = messages;
const navigation = [
  { view: "chat", Icon: MessageSquare },
  { view: "activity", Icon: Activity },
  { view: "settings", Icon: Settings2 },
] as const;
type View = (typeof navigation)[number]["view"];
type Side = Exclude<View, "chat">;
const panels = {
  settings: { Icon: PanelLeft, toggleLabel: ui.toggleSettings, resizeLabel: ui.resizeSettings },
  activity: { Icon: PanelRight, toggleLabel: ui.toggleActivity, resizeLabel: ui.resizeActivity },
};

function SidePanel({ side, children }: { side: Side; children: ReactNode }) {
  return <aside id={side} aria-labelledby={`${side}-title`} className="workspace-panel">
    <Text as="h2" id={`${side}-title`} variant="section" className="pane-heading">{ui[side]}</Text>
    <Flow gap="lg" className="panel-content">{children}</Flow>
  </aside>;
}

function DesktopPanel({ side, open, initialWidth, panelRef, onWidthChange, children }: {
  side: Side;
  open: boolean;
  initialWidth: number | string;
  panelRef: Ref<PanelImperativeHandle>;
  onWidthChange(width: number): void;
  children: ReactNode;
}) {
  const [defaultSize] = useState(initialWidth);
  const handle = open && <ResizableHandle aria-label={panels[side].resizeLabel} />;
  return <>
    {side === "activity" && handle}
    <ResizablePanel id={`${side}-panel`} defaultSize={defaultSize} minSize={panelSizes.minimum}
      maxSize={panelSizes.maximum} collapsible panelRef={panelRef} groupResizeBehavior="preserve-pixel-size"
      onResize={({ inPixels }) => onWidthChange(inPixels)}>
      {open && <SidePanel side={side}>{children}</SidePanel>}
    </ResizablePanel>
    {side === "settings" && handle}
  </>;
}

export function Workspace({ account, authBusy, signOut, notice, latestTurn, children }: {
  account: string;
  authBusy: boolean;
  signOut(): void;
  notice: string;
  latestTurn?: Turn;
  children: ReactNode;
}) {
  const desktop = useDesktopLayout();
  const [open, setOpen] = useState({ settings: false, activity: false });
  const [view, setView] = useState<View>("chat");
  const title = useRef<HTMLHeadingElement>(null);
  const settingsPanel = useRef<PanelImperativeHandle>(null);
  const activityPanel = useRef<PanelImperativeHandle>(null);
  const panelRefs = { settings: settingsPanel, activity: activityPanel };
  const widths = useRef<Record<Side, number | string>>({ settings: panelSizes.settings, activity: panelSizes.activity });

  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);

  const content = {
    settings: <>
      <Flow direction="row" gap="sm" align="center" justify="between">
        <Text as="span" variant="detail">{account}</Text>
        <Button size="sm" variant="outline" onClick={signOut} disabled={authBusy}>{ui.signOut}</Button>
      </Flow>
      <Separator />
      <ThemePicker />
    </>,
    activity: latestTurn?.progress.length ? <>
      <Text variant="detail">{latestTurn.question}</Text>
      <Separator />
      <ActivityTrace turn={latestTurn} />
    </> : <Text variant="detail" tone="muted">{ui.noActivity}</Text>,
  };

  function toggle(side: Side) {
    const panel = panelRefs[side].current;
    if (open[side]) panel?.collapse();
    else panel?.resize(widths.current[side]);
  }

  function sidePanel(side: Side) {
    if (!desktop) return null;
    return <DesktopPanel side={side} panelRef={panelRefs[side]} open={open[side]}
      initialWidth={open[side] ? widths.current[side] : 0} onWidthChange={(width) => {
        if (width > 0) widths.current[side] = width;
        const expanded = width > 0;
        setOpen((state) => state[side] === expanded ? state : { ...state, [side]: expanded });
      }}>
      {content[side]}
    </DesktopPanel>;
  }

  const mobilePanel = !desktop && view !== "chat" ? view : null;
  return <main className="app-shell">
    <TopBar>
      {desktop && <Flow direction="row" gap="xs" role="group" aria-label={ui.panels}>
        {(["settings", "activity"] as const).map((side) => {
          const { Icon, toggleLabel } = panels[side];
          return <Button key={side} variant={open[side] ? "selected" : "ghost"} layout="icon" size="sm"
            title={toggleLabel} aria-label={toggleLabel} aria-expanded={open[side]} aria-controls={open[side] ? side : undefined}
            onClick={() => toggle(side)}>
            <Icon aria-hidden="true" />
          </Button>;
        })}
      </Flow>}
    </TopBar>
    {notice && <ErrorNotice text={notice} className="workspace-notice" />}
    <div className="workspace-body">
      <ResizablePanelGroup orientation="horizontal" disabled={!desktop} className={mobilePanel ? "invisible" : undefined}>
        {sidePanel("settings")}
        <ResizablePanel id="chat-panel" minSize={panelSizes.chatMinimum}>
          <section id="chat" className="chat-pane" aria-labelledby="chat-title">
            <Text as="h1" id="chat-title" variant="section" className="pane-heading chat-heading" tabIndex={-1} ref={title}>{ui.chat}</Text>
            {children}
          </section>
        </ResizablePanel>
        {sidePanel("activity")}
      </ResizablePanelGroup>
      {mobilePanel && <div className="mobile-pane">
        <SidePanel side={mobilePanel}>{content[mobilePanel]}</SidePanel>
      </div>}
    </div>
    {!desktop && <nav className="mobile-nav" aria-label={ui.navigation}>
      {navigation.map(({ view: item, Icon }) => <Button key={item} layout="stacked" size="lg"
        variant={view === item ? "selected" : "ghost"}
        aria-current={view === item ? "page" : undefined} aria-controls={item === "chat" || view === item ? item : undefined}
        onClick={() => setView(item)}>
        <Icon aria-hidden="true" /><span className="max-w-full truncate">{ui[item]}</span>
      </Button>)}
    </nav>}
  </main>;
}
