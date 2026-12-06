import { CloudOff, RotateCw } from "lucide-react";
import type { ChromeState } from "../../shared/ipc";
import { api } from "./state";

/**
 * What sits under the title bar while the active tab's page isn't showing: last session's
 * picture of it (so a cold start looks instant), a skeleton when there's no picture, or the
 * offline screen when the page couldn't load.
 */
export function Stage({ state }: { state: ChromeState }) {
  const tab = state.tabs.find((t) => t.id === state.activeTabId);
  if (!tab) return <div className="stage" />;

  if (tab.failed)
    return (
      <div className="stage">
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

  if (tab.ready) return <div className="stage" />;

  return (
    <div className="stage" aria-busy>
      <div className="stage-progress" />
      {tab.snapshot ? (
        <img className="stage-snapshot" src={tab.snapshot} alt="" draggable={false} />
      ) : (
        <Skeleton />
      )}
    </div>
  );
}

function Skeleton() {
  const rows = [62, 48, 70, 54, 40, 66, 58];
  return (
    <div className="skeleton" aria-hidden>
      <div className="skeleton-sidebar">
        <div className="bone" style={{ width: "70%", height: 14 }} />
        <div className="bone" style={{ width: "100%", height: 26, borderRadius: 7 }} />
        {rows.map((w, i) => (
          <div key={i} className="bone" style={{ width: `${w}%`, animationDelay: `${i * 60}ms` }} />
        ))}
      </div>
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
