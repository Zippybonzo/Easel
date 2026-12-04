import {
  ArrowRight,
  Bell,
  CalendarClock,
  CalendarDays,
  Check,
  Code2,
  Database,
  FileText,
  FileUp,
  Globe,
  Hash,
  History,
  Layers,
  LayoutTemplate,
  LineChart,
  Lock,
  type LucideIcon,
  Mail,
  PenLine,
  Search,
  ShieldCheck,
  SquareTerminal,
  Table2,
  Tag,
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
import { ChatIllustration } from "./illustrations/chat";
import { CollabIllustration } from "./illustrations/collab";
import { FormsIllustration } from "./illustrations/forms";
import { HeroIllustration } from "./illustrations/hero";
import { MailIllustration } from "./illustrations/mail";
import { PagesIllustration } from "./illustrations/pages";
import { SelfHostIllustration } from "./illustrations/self-host";
import { LandingMotion } from "./reveal";
import { SketchDefs } from "./sketch";

const ROOT_ID = "mk";

type Icon = LucideIcon | ComponentType<{ size?: number; "aria-hidden"?: boolean }>;

type Feature = {
  id: string;
  eyebrow: string;
  icon: Icon;
  tint: string;
  isNew?: boolean;
  title: string;
  body: string;
  points: string[];
  art: (props: { className?: string }) => ReactNode;
};

/** The suite at a glance, under the hero. Those with a row of their own link down to it. */
const SUITE: {
  icon: Icon;
  tint: string;
  title: string;
  body: string;
  href?: string;
  isNew?: boolean;
}[] = [
  {
    icon: FileText,
    tint: "orange",
    title: "Pages",
    body: "Docs and wikis written in blocks.",
    href: "#pages",
  },
  {
    icon: Database,
    tint: "blue",
    title: "Databases",
    body: "Tables, boards, calendars and timelines.",
    href: "#databases",
  },
  {
    icon: Hash,
    tint: "pink",
    title: "Chat",
    body: "Channels, groups and DMs for the team.",
    href: "#chat",
    isNew: true,
  },
  {
    icon: Mail,
    tint: "green",
    title: "Mail",
    body: "Your inbox, as a database you can shape.",
    href: "#mail",
    isNew: true,
  },
  {
    icon: AgentMark,
    tint: "ai",
    title: "Easel Agent",
    body: "Answers from your work, then does it.",
    href: "#ai",
  },
  {
    icon: Workflow,
    tint: "yellow",
    title: "Forms",
    body: "Answers land as rows; automations follow.",
    href: "#forms",
  },
  {
    icon: Layers,
    tint: "gray",
    title: "Bases",
    body: "Typed tables for data at scale, with syncs.",
  },
  {
    icon: CalendarDays,
    tint: "red",
    title: "Calendar",
    body: "Database dates in any calendar app.",
  },
];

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
    id: "databases",
    eyebrow: "Databases and Bases",
    icon: Database,
    tint: "blue",
    title: "One database, every way of seeing it.",
    body: "Tables, boards, galleries, calendars, timelines, charts and dashboards, all on the same rows. When the data outgrows a page, Bases give it real typed tables of its own.",
    points: [
      "23 property types, with formulas, relations and rollups",
      "Filters, sorts, grouping and sub-grouping",
      "Bases with CSV, Excel and Google Sheets syncs",
    ],
    art: BoardIllustration,
  },
  {
    id: "chat",
    eyebrow: "Easel Chat",
    icon: Hash,
    tint: "pink",
    isNew: true,
    title: "Talk it through without leaving the work.",
    body: "Channels, group chats and DMs live right in your workspace, next to the pages they're about. Reply inline, react, pin what matters, and bring an agent into the conversation when you want a hand.",
    points: [
      "Channels gated by role or teamspace access",
      "Images, GIFs, custom emoji and full-text search",
      "Push notifications, with do not disturb",
    ],
    art: ChatIllustration,
  },
  {
    id: "mail",
    eyebrow: "Easel Mail",
    icon: Mail,
    tint: "green",
    isNew: true,
    title: "An inbox that works like a database.",
    body: "Connect Gmail, Outlook or any IMAP mailbox, or receive mail at your own domain. Every email is a page, so views, filters and properties all just work, and replies are written in the block editor.",
    points: [
      "Auto labels that file new mail for you",
      "AI summaries at the top of long threads",
      "Personal by default; share one email when you need to",
    ],
    art: MailIllustration,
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
    id: "collaboration",
    eyebrow: "Collaboration",
    icon: Users,
    tint: "brown",
    title: "Edit together, share on purpose.",
    body: "See who is on the page, follow their cursors and talk it through in comments. Give each team its own space, then fine-tune access page by page.",
    points: [
      "Live cursors, comments, mentions and an inbox",
      "Teamspaces, guests and access requests",
      "Page history with restore, and publishing to the web",
    ],
    art: CollabIllustration,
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
    icon: Tag,
    title: "Mail that files itself",
    body: "Describe a label in a sentence and new mail is sorted under it, with a summary on top.",
  },
  {
    icon: Hash,
    title: "Agents in chat",
    body: "Mention an agent in a channel or DM and it answers right there, in the thread of things.",
  },
  {
    icon: ShieldCheck,
    title: "Your models, your rules",
    body: "Pick models per workspace, set a monthly budget, and see every action AI took.",
  },
];

const HOSTING: { title: string; body: string }[] = [
  { title: "Open source", body: "AGPL licensed. Read it, fork it, run it." },
  { title: "One Worker", body: "D1, R2, Durable Objects and Queues on your account." },
  { title: "Your sign-in", body: "Discord with role sync, or invite links and passwords." },
  { title: "AI off by default", body: "Your own OpenRouter key, only when you switch it on." },
];

const EXTRAS: { icon: LucideIcon; tint: string; title: string; body: string }[] = [
  {
    icon: History,
    tint: "blue",
    title: "Page history",
    body: "A version after every editing session, with changes highlighted and one-click restore.",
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
    icon: Bell,
    tint: "pink",
    title: "Push notifications",
    body: "Mentions and messages reach you even with Easel closed.",
  },
  {
    icon: LineChart,
    tint: "orange",
    title: "Grafana charts",
    body: "Chart Prometheus metrics in a page, with a visual query builder.",
  },
  {
    icon: FileUp,
    tint: "brown",
    title: "Import",
    body: "Bring your work over from Notion, Markdown, HTML and CSV.",
  },
  {
    icon: SquareTerminal,
    tint: "gray",
    title: "API and MCP",
    body: "A REST API with personal tokens, an OpenAPI document and an MCP server.",
  },
  {
    icon: LayoutTemplate,
    tint: "yellow",
    title: "Templates",
    body: "19 ready-made databases, from tasks and CRM to hiring and budgets.",
  },
];

const NAV = [
  { href: "#suite", label: "Product" },
  { href: "#chat", label: "Chat" },
  { href: "#mail", label: "Mail" },
  { href: "#ai", label: "AI" },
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

function NewBadge() {
  return <span className="mk-new">New</span>;
}

function SuiteGrid() {
  return (
    <section id="suite" className="mk-suite" aria-labelledby="mk-suite-title">
      <h2 id="mk-suite-title" className="mk-h2 mk-center" data-reveal>
        Everything your team works in. One place.
      </h2>
      <p className="mk-body mk-center mk-sub" data-reveal>
        No more stitching a wiki, a tracker, a chat app and an inbox together. They share one
        search, one set of permissions and one agent.
      </p>
      <ul className="mk-suite-grid">
        {SUITE.map((s) => {
          const Icon = s.icon;
          const inner = (
            <>
              <span className="mk-tile-icon">
                <Icon size={18} aria-hidden />
              </span>
              <span className="mk-suite-name">
                {s.title}
                {s.isNew ? <NewBadge /> : null}
              </span>
              <span className="mk-suite-body">{s.body}</span>
            </>
          );
          return (
            <li key={s.title} data-reveal style={tint(s.tint)}>
              {s.href ? (
                <a href={s.href} className="mk-suite-card">
                  {inner}
                  <ArrowRight size={14} aria-hidden className="mk-suite-go" />
                </a>
              ) : (
                <div className="mk-suite-card">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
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
      style={tint(feature.tint)}
    >
      <div className="mk-feature-copy" data-reveal>
        <p className="mk-eyebrow">
          <span className="mk-eyebrow-icon">
            <Icon size={16} aria-hidden />
          </span>
          {feature.eyebrow}
          {feature.isNew ? <NewBadge /> : null}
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

function Tiles({
  items,
  columns = 4,
}: {
  items: { icon: LucideIcon; tint?: string; title: string; body: string }[];
  columns?: 3 | 4;
}) {
  return (
    <ul className="mk-grid" data-cols={columns}>
      {items.map((x) => {
        const Icon = x.icon;
        return (
          <li
            key={x.title}
            className="mk-tile"
            data-reveal
            style={x.tint ? tint(x.tint) : undefined}
          >
            <span className="mk-tile-icon">
              <Icon size={18} aria-hidden />
            </span>
            <h3 className="mk-h3">{x.title}</h3>
            <p>{x.body}</p>
          </li>
        );
      })}
    </ul>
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
            <a href="#chat" className="mk-pill mk-rise">
              <span className="mk-pill-new">New</span>
              Easel Chat and Mail are here
              <ArrowRight size={13} aria-hidden />
            </a>
            <h1 id="mk-hero-title" className="mk-h1 mk-rise" style={{ "--d": 1 } as CSSProperties}>
              Where your team’s work takes shape.
            </h1>
            <p className="mk-lede mk-rise" style={{ "--d": 2 } as CSSProperties}>
              Pages, databases, chat and mail in one calm workspace you run yourself, with an AI
              agent that knows your work and does only what you let it.
            </p>
            <div className="mk-ctas mk-rise" style={{ "--d": 3 } as CSSProperties}>
              <a href={signInHref} className="mk-btn mk-btn-lg">
                Get started
                <ArrowRight size={16} aria-hidden />
              </a>
              <a href="#suite" className="mk-btn mk-btn-lg mk-btn-quiet">
                See what’s inside
              </a>
            </div>
            <ul className="mk-trust mk-rise" style={{ "--d": 4 } as CSSProperties}>
              <li>
                <Code2 size={14} aria-hidden />
                Open source
              </li>
              <li>
                <Lock size={14} aria-hidden />
                Self-hosted on Cloudflare
              </li>
              <li>
                <AiMark size={14} />
                AI off until you turn it on
              </li>
            </ul>
          </div>
          <div className="mk-hero-art" data-live>
            <HeroIllustration className="mk-art" />
          </div>
        </section>

        <SuiteGrid />

        <div className="mk-features">
          {FEATURES.map((f, i) => (
            <FeatureRow key={f.id} feature={f} index={i} />
          ))}
        </div>

        <section className="mk-band mk-ai-tools" aria-labelledby="mk-ai-title">
          <span className="mk-ai-badge" data-reveal aria-hidden>
            <AiMark size={22} />
          </span>
          <h2 id="mk-ai-title" className="mk-h2 mk-center" data-reveal>
            AI in the places you already work.
          </h2>
          <p className="mk-body mk-center mk-sub" data-reveal>
            No separate app and no copy and paste. The same purple squiggle turns up wherever AI can
            help, in pages, databases, chat and mail, and stays out of the way everywhere else.
          </p>
          <Tiles items={AI_TOOLS} columns={3} />
        </section>

        <section id="self-hosting" className="mk-band" aria-labelledby="mk-host-title">
          <div className="mk-host" data-reveal>
            <div className="mk-host-copy">
              <p className="mk-eyebrow" style={tint("gray")}>
                <span className="mk-eyebrow-icon">
                  <Code2 size={16} aria-hidden />
                </span>
                Self-hosting
              </p>
              <h2 id="mk-host-title" className="mk-h2">
                Yours to run, on your own Cloudflare.
              </h2>
              <p className="mk-body">
                Easel deploys to your own Cloudflare account. Your pages, messages and mail live in
                your database, and nobody else’s servers sit in between.
              </p>
            </div>
            <div className="mk-host-art" data-live>
              <SelfHostIllustration className="mk-art" />
            </div>
            <ul className="mk-host-facts">
              {HOSTING.map((h) => (
                <li key={h.title}>
                  <h3 className="mk-h3">{h.title}</h3>
                  <p>{h.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mk-band" aria-labelledby="mk-extras-title">
          <h2 id="mk-extras-title" className="mk-h2 mk-center" data-reveal>
            And the details you’d expect.
          </h2>
          <Tiles items={EXTRAS} />
        </section>

        <section className="mk-closing" aria-labelledby="mk-closing-title">
          <div className="mk-closing-card" data-reveal>
            <BlankEaselIllustration className="mk-closing-art" />
            <div className="mk-closing-copy">
              <h2 id="mk-closing-title" className="mk-h2">
                A blank page, ready when you are.
              </h2>
              <p className="mk-body">
                Sign in with Discord, or with the username your workspace gave you. Your pages,
                channels and inbox will be waiting.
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
          <nav aria-label="Footer" className="mk-footer-links">
            {NAV.slice(1).map((n) => (
              <a key={n.href} href={n.href}>
                {n.label}
              </a>
            ))}
            <a href={signInHref}>Sign in</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
