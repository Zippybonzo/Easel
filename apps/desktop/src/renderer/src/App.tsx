import { useEffect } from "react";
import { EaselMark } from "./EaselMark";
import { Login } from "./Login";
import { Stage } from "./Stage";
import { TitleBar } from "./TitleBar";
import { UpdateCard } from "./Update";
import { useChromeState } from "./state";

/** The update card's window loads this same page with `?card=update` (main/update-card.ts). */
const isUpdateCard = new URLSearchParams(window.location.search).get("card") === "update";
if (isUpdateCard) document.documentElement.dataset.card = "update";

export function App() {
  const state = useChromeState();

  useEffect(() => {
    if (!state) return;
    const root = document.documentElement;
    root.dataset.theme = state.theme;
    root.dataset.focused = String(state.focused);
    root.dataset.platform = state.platform;
  }, [state?.theme, state?.focused, state?.platform]);

  if (isUpdateCard) return state ? <UpdateCard state={state} /> : null;

  if (!state || state.phase === "boot")
    return (
      <div className="welcome">
        <div className="login-drag" />
        <EaselMark size={56} className="welcome-mark" />
      </div>
    );

  if (state.phase === "login") return <Login state={state} />;

  return (
    <>
      <TitleBar state={state} />
      <Stage state={state} />
    </>
  );
}
