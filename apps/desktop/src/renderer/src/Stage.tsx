import { CloudOff, RotateCw } from "lucide-react";
import type { ChromeState } from "../../shared/ipc";
import { api } from "./state";

/**
 * What sits under the title bar while the pages aren't showing: the shared sidebar's place
 * (drawn in its colours, so its view fades in over itself), and beside it last session's picture
 * of the active tab (so a cold start looks instant), a skeleton when there's no picture, or the
 * offline screen when the page couldn't load.
 */
export function Stage({ state }: { state: ChromeState }) {
  const side = state.sidebarShared ? state.sidebarWidth : 0;
  return (
    <>
      {side ? (
        <div className="stage-side" style={{ width: side }} aria-hidden>
          {state.sidebarReady ? null : <SidebarBones />}
        </div>
      ) : null}
      <TabStage state={state} side={side} />
    </>
  );
}

function TabStage({ state, side }: { state: ChromeState; side: number }) {
  const style = side ? { left: side } : undefined;
  const tab = state.tabs.find((t) => t.id === state.activeTabId);
  if (!tab) return <div className="stage" style={style} />;

  if (tab.failed)
    return (
      <div className="stage" style={style}>
        <div className="offline" role="alert">
          <div className="offline-art">
            <CloudOff size={30} strokeWidth={1.6} />
          </div>
          <h2>{tab.failed.title}</h2>
          <p>{tab.failed.message}</p>
          <button type="button" className="btn btn-quiet" onClick={() => api().retryTab(tab.id)}>
            <RotateCw size={14} /> Try again
          </button>
        </div>
      </div>
    );

  if (tab.ready) return <div className="stage" style={style} />;

  return (
    <div className="stage" style={style} aria-busy>
      <div className="stage-progress" />
      {tab.snapshot ? (
        <img className="stage-snapshot" src={tab.snapshot} alt="" draggable={false} />
      ) : (
        <Skeleton withSidebar={!side} />
      )}
    </div>
  );
}

const SIDEBAR_ROWS = [62, 48, 70, 54, 40, 66, 58];

function SidebarBones() {
  return (
    <div className="skeleton-sidebar">
      <div className="bone" style={{ width: "70%", height: 14 }} />
      {SIDEBAR_ROWS.map((w, i) => (
        <div key={i} className="bone" style={{ width: `${w}%`, animationDelay: `${i * 60}ms` }} />
      ))}
    </div>
  );
}

function Skeleton({ withSidebar }: { withSidebar: boolean }) {
  return (
    <div className="skeleton" aria-hidden>
      {withSidebar ? <SidebarBones /> : null}
      <div className="skeleton-main">
        <div className="bone" style={{ width: 52, height: 52, borderRadius: 10 }} />
        <div className="bone" style={{ width: "46%", height: 30, borderRadius: 8 }} />
        <div className="bone" style={{ width: "88%" }} />
        <div className="bone" style={{ width: "76%" }} />
        <div className="bone" style={{ width: "82%" }} />
        <div className="bone" style={{ width: "40%" }} />
      </div>
    </div>
  );
}
