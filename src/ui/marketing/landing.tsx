import {
  ArrowRight,
  CalendarClock,
  Check,
  Code2,
  Database,
  FileText,
  FileUp,
  Globe,
  History,
  LayoutTemplate,
  Lock,
  type LucideIcon,
  MessageSquare,
  Moon,
  PenLine,
  Search,
  ShieldCheck,
  SquareTerminal,
  Table2,
  Users,
  Workflow,
} from "@/ui/icons";
import type { CSSProperties, ComponentType, ReactNode } from "react";
import { EaselAgentFace } from "../ai/agent-avatar";
import { AiMark } from "../ai/mark";
import { EaselLogo } from "../easel-logo";
import { AgentIllustration } from "./illustrations/agent";
import { BlankEaselIllustration } from "./illustrations/blank-easel";
import { BoardIllustration } from "./illustrations/board";
import { CollabIllustration } from "./illustrations/collab";
import { FormsIllustration } from "./illustrations/forms";
import { HeroIllustration } from "./illustrations/hero";
import { PagesIllustration } from "./illustrations/pages";
import { SelfHostIllustration } from "./illustrations/self-host";
import { SharingIllustration } from "./illustrations/sharing";
import { LandingMotion } from "./reveal";
import { SketchDefs } from "./sketch";

const ROOT_ID = "mk";

type Feature = {
  id: string;
  eyebrow: string;
  icon: LucideIcon | ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  tint: string;
  title: string;
  body: string;
  points: string[];
  art: (props: { className?: string }) => ReactNode;
};

const FEATURES: Feature[] = [
  {
    id: "pages",
    eyebrow: "Pages",
    icon: FileText,
    tint: "orange",
    title: "Write in blocks that bend to the work.",
    body: "Type / for anything: toggles, callouts, code, Mermaid diagrams, equations, PDFs, whiteboards and embeds. Drag any block wherever it belongs.",
    points: [
      "Two to five resizable columns",
      "Synced blocks that stay the same everywhere",
      "Page themes, fonts and colours",
    ],
    art: PagesIllustration,
  },
  {
    id: "ai",
    eyebrow: "Easel Agent",
    icon: AgentMark,
    tint: "ai",
    title: "An agent that already knows your work.",
    body: "Ask a question and Easel Agent answers from your own pages, with sources. Then hand it the work: it drafts pages, tidies databases and builds whole trackers in front of you, with exactly your permissions.",
    points: [
      "Answers with citations from your workspace",
      "Writes and edits in the page while you watch",
      "Custom agents that run on a schedule or watch for changes",
    ],
    art: AgentIllustration,
  },
  {
    id: "databases",
    eyebrow: "Databases",
    icon: Database,
    tint: "blue",
    title: "One database, every way of seeing it.",
    body: "Tables, boards, galleries, lists, calendars, timelines, charts and dashboards, all on the same rows. Formulas, relations and rollups when you need them.",
    points: [
      "23 property types",
      "Filters, sorts, grouping and sub-grouping",
      "Several data sources in one database",
    ],
    art: BoardIllustration,
  },
  {
    id: "collaboration",
    eyebrow: "Collaboration",
    icon: Users,
    tint: "pink",
    title: "Edit together, in real time.",
    body: "See who is on the page, follow their cursors and talk it through in comments, right where the work is.",
    points: [
      "Live cursors and presence",
      "Comments, mentions and an inbox",
      "Page history with restore",
    ],
    art: CollabIllustration,
  },
  {
    id: "sharing",
    eyebrow: "Teamspaces",
    icon: Lock,
    tint: "green",
    title: "Share exactly as much as you mean to.",
    body: "Give each team its own space, then fine-tune access page by page. Mark wiki pages verified so people know what to trust.",
    points: [
      "Full access, edit, comment and view roles",
      "Guests and access requests",
      "Publish any page to the web",
    ],
    art: SharingIllustration,
  },
  {
    id: "forms",
    eyebrow: "Forms and automations",
    icon: Workflow,
    tint: "yellow",
    title: "Forms that fill your databases.",
    body: "Build a form from question blocks, with conditional logic and file uploads. Every answer lands as a row, and automations take it from there.",
    points: [
      "Set properties, add pages or notify people",
      "Anonymous forms with bot protection",
      "Response summaries per question",
    ],
    art: FormsIllustration,
  },
  {
    id: "self-hosting",
    eyebrow: "Self-hosting",
    icon: Code2,
    tint: "brown",
    title: "Yours to run, on your own Cloudflare.",
    body: "Easel is open source and deploys to your own Cloudflare account as one Worker with D1, R2 and Durable Objects. Your pages live in your database.",
    points: [
      "Open source under the AGPL",
      "Discord sign-in with role sync, or invite links",
      "AI through your own OpenRouter key, off until you turn it on",
    ],
    art: SelfHostIllustration,
  },
];

const EXTRAS: { icon: LucideIcon; tint: string; title: string; body: string }[] = [
  {
    icon: History,
    tint: "blue",
    title: "Page history",
    body: "A version after every editing session, with changes highlighted and one-click restore.",
  },
  {
    icon: MessageSquare,
    tint: "pink",
    title: "Comments and mentions",
    body: "Discuss on the page, mention people and pages, and catch up in your inbox.",
  },
  {
    icon: Globe,
    tint: "green",
    title: "Publish to the web",
    body: "Share any page publicly with a link, and stop sharing whenever you like.",
  },
  {
    icon: CalendarClock,
    tint: "red",
    title: "Calendar feeds",
    body: "Follow your database dates from any calendar app.",
  },
  {
    icon: FileUp,
    tint: "orange",
    title: "Import",
    body: "Bring your work over from Notion, Markdown, HTML and CSV.",
  },
  {
    icon: SquareTerminal,
    tint: "gray",
    title: "API",
    body: "A REST API with personal tokens and an OpenAPI document.",
  },
  {
    icon: LayoutTemplate,
    tint: "yellow",
    title: "Templates",
    body: "19 ready-made databases, from tasks and CRM to hiring and budgets.",
  },
  {
    icon: Moon,
    tint: "brown",
    title: "Light, dark and AMOLED",
    body: "Follows your system, all the way down to true black.",
  },
];

const AI_TOOLS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: PenLine,
    title: "Writing tools",
    body: "Select any text to rewrite, shorten, translate or continue it, right where it sits.",
  },
  {
    icon: Table2,
    title: "Databases from a sentence",
    body: "Describe a database and get it built; fill columns, filters and formulas the same way.",
  },
  {
    icon: Search,
    title: "Ask from search",
    body: "Type a question into ⌘K and get an answer from your pages, sources included.",
  },
  {
    icon: ShieldCheck,
    title: "Your models, your rules",
    body: "Pick models per workspace, set a monthly budget, and see every action AI took.",
  },
];

const NAV = [
  { href: "#pages", label: "Features" },
  { href: "#ai", label: "AI" },
  { href: "#databases", label: "Databases" },
  { href: "#collaboration", label: "Collaboration" },
  { href: "#self-hosting", label: "Self-hosting" },
];

/** A colour's tint and ink for an icon's square. Purple is AI's alone, so it is spelled "ai". */
const tint = (name: string) =>
  (name === "ai"
    ? { "--mk-tint": "var(--ai-bg-strong)", "--mk-tint-ink": "var(--ai-text)" }
    : {
        "--mk-tint": `var(--color-bg-${name})`,
        "--mk-tint-ink": `var(--callout-icon-${name})`,
      }) as CSSProperties;

/** The eyebrow's icon for Easel Agent: its own face, the little easel, in AI's purple. */
function AgentMark({ size = 16 }: { size?: number }) {
  return <EaselAgentFace size={size + 4} />;
}

function Mark() {
  return <EaselLogo className="mk-mark" />;
}

function FeatureRow({ feature, index }: { feature: Feature; index: number }) {
  const Icon = feature.icon;
  const Art = feature.art;
  const headingId = `${feature.id}-title`;
  return (
    <section
      id={feature.id}
      aria-labelledby={headingId}
      className="mk-feature"
      data-flip={index % 2 === 1 || undefined}
    >
      <div className="mk-feature-copy" data-reveal>
        <p className="mk-eyebrow" style={tint(feature.tint)}>
          <span className="mk-eyebrow-icon">
            <Icon size={16} aria-hidden />
          </span>
          {feature.eyebrow}
        </p>
        <h2 id={headingId} className="mk-h2">
          {feature.title}
        </h2>
        <p className="mk-body">{feature.body}</p>
        <ul className="mk-points">
          {feature.points.map((p) => (
            <li key={p}>
              <Check size={16} aria-hidden className="mk-point-icon" />
              {p}
            </li>
          ))}
        </ul>
      </div>
      <div className="mk-panel" data-reveal>
        <div className="mk-panel-art" data-live>
          <Art className="mk-art" />
        </div>
      </div>
    </section>
  );
}

export function Landing({ signInHref }: { signInHref: string }) {
  return (
    <div id={ROOT_ID} className="mk">
      <SketchDefs />
      <LandingMotion rootId={ROOT_ID} />
      <span className="mk-top" data-mk-top aria-hidden />
      <a href="#main" className="mk-skip">
        Skip to content
      </a>

      <header className="mk-nav">
        <div className="mk-nav-inner">
          <a href="/" className="mk-brand" aria-label="Easel home">
            <Mark />
            <span>Easel</span>
          </a>
          <nav aria-label="Sections" className="mk-nav-links">
            {NAV.map((n) => (
              <a key={n.href} href={n.href}>
                {n.label}
              </a>
            ))}
          </nav>
          <a href={signInHref} className="mk-btn mk-btn-sm">
            Sign in
          </a>
        </div>
      </header>

      <main id="main">
        <section className="mk-hero" aria-labelledby="mk-hero-title">
          <div className="mk-hero-copy">
            <p className="mk-pill mk-rise">Open source · Self-hosted · AI on your terms</p>
            <h1 id="mk-hero-title" className="mk-h1 mk-rise" style={{ "--d": 1 } as CSSProperties}>
              Where your team’s work takes shape.
            </h1>
            <p className="mk-lede mk-rise" style={{ "--d": 2 } as CSSProperties}>
              Pages, databases and forms in one calm workspace you run yourself, with an AI agent
              that knows your work and does only what you let it.
            </p>
            <div className="mk-ctas mk-rise" style={{ "--d": 3 } as CSSProperties}>
              <a href={signInHref} className="mk-btn mk-btn-lg">
                Get started
                <ArrowRight size={16} aria-hidden />
              </a>
              <a href="#pages" className="mk-btn mk-btn-lg mk-btn-quiet">
                See what’s inside
              </a>
            </div>
          </div>
          <div className="mk-hero-art" data-live>
            <HeroIllustration className="mk-art" />
          </div>
        </section>

        <div className="mk-features">
          {FEATURES.map((f, i) => (
            <FeatureRow key={f.id} feature={f} index={i} />
          ))}
        </div>

        <section className="mk-extras mk-ai-tools" aria-labelledby="mk-ai-title">
          <span className="mk-ai-badge" data-reveal aria-hidden>
            <AiMark size={22} />
          </span>
          <h2 id="mk-ai-title" className="mk-h2 mk-center" data-reveal>
            AI in the places you already work.
          </h2>
          <p className="mk-body mk-center mk-sub" data-reveal>
            No separate app and no copy and paste. The same purple squiggle turns up wherever AI can
            help, and stays out of the way everywhere else.
          </p>
          <ul className="mk-grid">
            {AI_TOOLS.map((x) => {
              const Icon = x.icon;
              return (
                <li key={x.title} className="mk-tile" data-reveal>
                  <span className="mk-tile-icon">
                    <Icon size={18} aria-hidden />
                  </span>
                  <h3 className="mk-h3">{x.title}</h3>
                  <p>{x.body}</p>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="mk-extras" aria-labelledby="mk-extras-title">
          <h2 id="mk-extras-title" className="mk-h2 mk-center" data-reveal>
            And the details you’d expect.
          </h2>
          <ul className="mk-grid">
            {EXTRAS.map((x) => {
              const Icon = x.icon;
              return (
                <li key={x.title} className="mk-tile" data-reveal style={tint(x.tint)}>
                  <span className="mk-tile-icon">
                    <Icon size={18} aria-hidden />
                  </span>
                  <h3 className="mk-h3">{x.title}</h3>
                  <p>{x.body}</p>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="mk-closing" aria-labelledby="mk-closing-title">
          <div className="mk-closing-card" data-reveal>
            <BlankEaselIllustration className="mk-closing-art" />
            <div className="mk-closing-copy">
              <h2 id="mk-closing-title" className="mk-h2">
                A blank page, ready when you are.
              </h2>
              <p className="mk-body">
                Sign in with Discord, or with the username your workspace gave you. Easel Agent will
                be there when you want it.
              </p>
              <div className="mk-ctas">
                <a href={signInHref} className="mk-btn mk-btn-lg">
                  Get started
                  <ArrowRight size={16} aria-hidden />
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mk-footer">
        <div className="mk-footer-inner">
          <span className="mk-brand mk-brand-sm">
            <Mark />
            <span>Easel</span>
          </span>
          <p>Open source under the AGPL. Runs on Cloudflare. AI only if you switch it on.</p>
          <a href={signInHref}>Sign in</a>
        </div>
      </footer>
    </div>
  );
}
