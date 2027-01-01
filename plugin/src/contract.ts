/** Where a session ran, as the plugin reports it. Metadata only, never transcript text. */
export type Placement = { cwd: string; repoRoot: string | null; remote: string | null };

export type SignalStatus = "running" | "waiting" | "idle" | "ended";
export type SessionSignal = {
  externalId: string;
  status: SignalStatus;
  at: string; // ISO
  placement: Placement;
  branch: string | null;
  transcriptRef: string;
  workingOn: string | null; // first prompt line, already scrubbed and capped (first signal only)
  linkItemId: string | null; // from the "fwdbuilder item: <id>" marker
  pluginVersion: string | null; // the plugin's own version, so the app can say when an update is out
  /** The claude.ai id (`session_…`) while the session runs with Remote Control, for an Open link; plugins before 0.7.4 don't send it. */
  remoteSessionId?: string | null;
  /** Remote Control on or off, read from the transcript's newest marker; null when unknown. Plugins before 0.9.1 don't send it. */
  remote?: "on" | "off" | null;
  /** The name the person gave the session in Claude Code, scrubbed and capped at 80; null when it has none. Older plugins don't send it. */
  name?: string | null;
  /**
   * The iTerm2 pane the session runs in: the UUID after the colon in ITERM_SESSION_ID, so agentsidebar can show the
   * session on its pane (D-033); null outside iTerm2. Older plugins don't send it.
   */
  itermSessionId?: string | null;
  /**
   * True when the prompt takes its item over from the session that holds it (the "fwdbuilder take over: yes" line). Plugins
   * before 0.18.0 don't send it: they can't tell Claude what the answer's `claim` says.
   */
  takeOver?: boolean;
  /** The item of the last "lost" claim this session's Claude was told about, so the server stops saying it. */
  heardItemId?: string | null;
  /**
   * What Claude's last reply asks of the person (D-080), read on this Mac when Claude stops; null: nothing. Only sent when
   * Claude stops: missing on other signals and from plugins before 0.19.0, which means "don't know".
   */
  needs?: SessionNeeds | null;
  /** True when everything the session did in its folder is committed and pushed; null when git can't tell. Sent with `needs`. */
  saved?: boolean | null;
  /** True when the folder has no git remote at all, so its files are only on this Mac (D-093). Sent with `needs`. */
  noRemote?: boolean;
  /** The last reply read again later (D-093): it adds what wasn't known, and never asks again for a step already ticked. */
  reread?: boolean;
};

/** How much a question takes from the person: answer as is, choose, or look at something first. */
export type NeedsEffort = "quick" | "pick" | "read";
/** What a reply asks of the person: short lines, scrubbed and capped, never the reply itself. */
export type SessionNeeds = {
  question: string | null;
  effort: NeedsEffort | null;
  /** Answers the person can send word for word, the suggested one first; at most 4. */
  replies: string[];
  /** What to know before answering: what goes live, costs money or can't be undone. */
  know: string | null;
  /** Steps only the person can do, in order; at most 10. */
  steps: string[];
};

/** What Claude must hear about a roadmap item (D-079): another session holds the one it was started on, or took over the one it had. */
export type ClaimNotice = {
  state: "taken" | "lost"; itemId: string; title: string;
  /** Who holds it; `mine`: the same person, in another session. */
  by: string; mine: boolean; since: string;
};
export type SignalResponse = { sessionId: string; appId: string | null; linked: boolean; claim?: ClaimNotice | null; /** The session has a roadmap item now. */ holding?: boolean;
  /** The session should be on a roadmap item (D-099): it is in an app, and not a scheduled agent's run. */ track?: boolean };

/** A session asks for a roadmap item: the app's next free one (`itemId` null), or a named one, taken over when `takeOver`. */
export type ClaimPayload = { placement: Placement; externalId: string; itemId: string | null; takeOver: boolean };
export type ClaimResult =
  | { claimed: true; appName: string; item: { id: string; title: string; reason: string } }
  | { claimed: false; reason: "no_app" | "no_session" | "no_item" | "nothing_free" }
  | { claimed: false; reason: "taken"; notice: ClaimNotice };

/** How far a followed item has got (D-099): live is on the live site or released, done is someone saw it work. */
export type Stage = "building" | "built" | "live" | "done";
/**
 * A session is about to build something (D-099): is it on the app's roadmap already? `itemId`: the match the person picked;
 * `isNew`: they said it is none of them. `proof`: how we'll know it works, in one line.
 */
export type StartItemPayload = { placement: Placement; externalId: string; title: string; reason: string; proof: string | null; itemId: string | null; isNew: boolean };
export type StartItemResult =
  | { started: true; created: boolean; appName: string; item: { id: string; title: string; proof: string | null }; /** It is one site of something needed on several. */ rollout?: { title: string; live: number; total: number; instructions: string }; /** The person's other open things, when there are 3 or more. */ open: { title: string; stage: Stage }[] }
  | { started: false; reason: "no_app" | "no_session" | "no_item" | "full" | "agent" }
  | { started: false; reason: "taken"; notice: ClaimNotice }
  | { started: false; reason: "done"; match: { id: string; title: string; status: "done" | "dismissed"; closedAt: string | null } }
  | { started: false; reason: "similar"; matches: { id: string; title: string }[] };

/** How far the session's roadmap item has got (D-099). `text`: what was seen, how we'll know it works, or the next step; `owner`: who that step is for. */
export type ProgressPayload = { externalId: string; what: "built" | "live" | "seen" | "proof" | "next"; text: string | null; owner: "person" | "session" | null; /** The item start-item gave; without it, the one the session took last. */ itemId: string | null; /** With "built": its pull request, so it is reviewed (D-116). */ prUrl?: string };
/** `pr`: whether the pull request was noted; false: it isn't in one of the app's repos. Older servers don't say. */
export type ProgressResult = { ok: true; title: string; stage: Stage; proof: string | null; pr?: boolean } | { ok: false; reason: "no_session" | "no_item" };

/** An agent's session (D-084) asks for its item: the scheduled task's prompt named the agent. */
/** `canCheck`: this plugin knows the first check (D-086). An older one is told there is nothing to do until its owner has said yes. */
/** `canDraft`: it can send drafts (D-097). An older one is told there is nothing to do for an agent that makes content. */
export type AgentNextPayload = { agentId: string; placement: Placement; externalId: string; canCheck?: boolean; canDraft?: boolean };
/** What an agent that makes content (D-097) works from: where its numbers come from, its style rules, and the fwdpublish site that gets its drafts. */
export type AgentContentJob = { data: string; style: string; site: string };
export type AgentNextResult =
  | { go: true; check?: undefined; name: string; job: string; appName: string; item: { id: string; title: string; reason: string } }
  /** An agent across apps (D-085): no item to build; it looks at these apps and adds items. */
  | { go: true; check?: undefined; name: string; job: string; home: { repo: string; folder: string }; apps: { id: string; name: string; repo: string | null }[]; maxItems: number }
  /** An agent that makes content (D-097): it makes at most `maxDrafts` drafts about one app and sends them. */
  | { go: true; check?: undefined; name: string; job: string; home: { repo: string; folder: string }; app: { name: string; repo: string | null }; content: AgentContentJob; maxDrafts: number }
  /** Its first run (D-086): it says what it understood and what it can reach, and does nothing else. `home` null: it builds on one app. */
  | { go: true; check: true; name: string; job: string; home: { repo: string; folder: string } | null; apps: { id: string; name: string; repo: string | null }[]; content?: AgentContentJob }
  | { go: false; reason: "waiting_ok" | "no_agent" | "no_app" | "no_session" | "paused" | "max_runs" | "nothing_free" | "already_done" | "not_connected" | "no_site" | "old_plugin" };
/** An agent across apps puts one item on the roadmap of one of its apps, with what it saw. */
export type AgentAddPayload = { agentId: string; externalId: string; /** The app's id. */ app: string; title: string; reason: string; evidence: string };
export type AgentAddResult =
  | { added: true; appName: string; title: string; left: number }
  | { added: false; reason: "duplicate"; appName: string; match: { title: string; status: string } }
  | { added: false; reason: "no_run" | "paused" | "no_app" | "max_items" };
/** One draft (D-097): a chart and its texts, for the person to approve and post in fwdpublish. fwdbuilder passes the picture on and keeps the title, the sources and the link. */
export type AgentDraftPayload = {
  agentId: string; externalId: string; title: string; posts: { channel: "linkedin" | "x"; text: string }[];
  link: string | null; /** A suggested day, YYYY-MM-DD. */ day: string | null;
  image: { type: "image/png" | "image/jpeg"; /** base64 */ data: string; alt: string } | null; sources: string[];
};
export type AgentDraftResult =
  | { sent: true; url: string; left: number }
  | { sent: false; reason: "no_run" | "paused" | "max_drafts" | "same_title" | "not_connected" | "no_site" | "unreachable" }
  | { sent: false; reason: "refused"; message: string };
/** How the run ended: the pull request it opened, or why it couldn't. Neither: an agent across apps that is done. */
export type AgentDonePayload = { agentId: string; externalId: string; prUrl: string | null; note: string | null; /** Its home folder holds the person's instructions.md; left out when the plugin can't tell. */ instructions?: boolean };
/** What an agent answers at its first check (D-086). */
export type AgentCheckPayload = { agentId: string; externalId: string; understood: string; reach: { what: string; ok: boolean; note: string | null }[]; instructions?: boolean };
export type AgentDoneResult = { saved: true } | { saved: false; reason: "no_run" | "bad_pr" };

export type ContextResponse = {
  appId: string | null;
  appName: string | null;
  openItems: { id: string; title: string }[]; // max 60, newest first
  openQuestions: { id: string; text: string }[]; // max 30
  findings: { id: string; topic: string; summary: string }[]; // max 40, current, not competitor notes
  competitors: { name: string; domain: string }[]; // max 30, not "not_for_us"; servers before this send none
};

/** Research page group (D-018). */
export type FindingKind = "market" | "technical";

export type FindingRecord = {
  // The plugin always sends one from prompt v4; plugins before it send none, stored as null.
  kind: FindingKind | null;
  topic: string;
  summary: string;
  details: string;
  sources: string[];
  quote: string;
  replacesId: string | null; // a current finding this one replaces
  informsQuestionIds: string[]; // open questions it informs
  competitor: string | null; // competitor name when the finding is about one
};

/** A brand decision from a session (slice 3 step 3). `value`: `#rrggbb`, a font name, an http(s) URL, or a repo path (a `data:` image URL once attachBrandFile has read the file). */
export type DesignKind = "logo" | "colour" | "font" | "board";
export type DesignRecord = { kind: DesignKind; label: string; value: string; repoPath: string | null; quote: string };

/**
 * The lines under a question that waits on someone (D-059): what led to it, the intent, the recommendation and where
 * to look. The question's own text says what they approve or decide. A line nobody stated is null. Plugins before
 * prompt v9 send no brief.
 */
export type QuestionBrief = { ledTo: string | null; intent: string | null; recommendation: string | null; lookAt: string | null };

export type ExtractedRecords = {
  items: { title: string; reason: string; quote: string }[];
  questions: { text: string; quote: string; kind?: "product" | "technical"; brief?: QuestionBrief | null }[];
  decisions: { text: string; why: string; optionsConsidered: string | null; quote: string }[];
  // The quote that proved a close or answer stays on the machine; only a decision keeps its quote.
  closedItems: { id: string }[];
  answeredQuestions: {
    id: string;
    answer: string;
    decision: { text: string; why: string; quote: string } | null;
  }[];
  workingOnItemIds: string[];
  findings: FindingRecord[];
  design: DesignRecord[]; // plugins before 0.7.0 send none
};

export type IngestPayload = {
  session: {
    externalId: string;
    agent: "claude-code";
    where: "local";
    branch: string | null;
    worktreePath: string | null;
    pluginVersion: string | null;
    transcriptRef: string;
    /** What the session did lately, in a line or two (D-113). Older plugins don't send it. */
    did?: string | null;
    startedAt: string;
    lastActivityAt: string;
    status: "idle" | "ended";
  };
  placement: Placement;
  extraction: {
    fromLine: number;
    toLine: number;
    model: string;
    promptVersion: string;
    ranAt: string;
    dropped: number;
  };
  records: ExtractedRecords;
};

export type IngestResponse = {
  sessionId: string;
  appId: string | null;
  created: { items: number; questions: number; decisions: number; findings: number };
  merged: number;
  closed: number;
  answered: number;
};

export type RepoContextResponse = {
  codeLinkId: string | null;
  appName: string | null;
  shippingOverride: string | null;
  days: { day: string; shas: string }[]; // what the server already has
  openItems: { id: string; title: string }[]; // max 60
};

export type RepoSyncPayload = {
  placement: Placement;
  remote: string | null;
  shippingBranch: string;
  localOnly: boolean;
  unpushed: number;
  /** `subject`: the tip commit's subject, scrubbed and capped at 200 chars; plugins before 0.3.1 leave it out. */
  branches: {
    name: string; pushed: boolean; lastCommitAt: string; ahead: number; subject: string | null;
    /** Its open pull request on GitHub (D-087); null when it has none, left out when this Mac couldn't ask GitHub. */
    pr?: BranchPull | null;
  }[];
  days: {
    day: string;
    shas: string;
    commitCount: number;
    subjects: string[];
    lines: string[];
    closedItemIds: string[];
  }[];
  fetchedAt: string | null;
};

export type BranchPull = { number: number; title: string; draft: boolean };

export type RepoSyncResponse = { stored: boolean; days: number; closed: number };

/** What the Mac needs to write an app's Update (Haiku runs on the Mac, D-006). */
export type UpdateInputResponse =
  | { due: false }
  | { due: true; appId: string; appName: string; goal: string | null; shipped: string[]; workingOn: string[]; questions: string[] };

export type UpdatePayload = { appId: string; text: string; at: string }; // at: ISO

/**
 * The roadmap check (Today redesign): is it due, and if so what Haiku looks at. Per app: the person's goals, all of Next (`placed`:
 * put there by hand in the last 7 days; `protected`: Haiku may not move it down) and the top of Later. Text is capped at 200.
 */
export type RoadmapCheckInput = { due: false } | {
  due: true;
  /** The workspace it is for (sent only when the post asked for `workspaces`); send it back with the result. */
  companyId?: string;
  /**
   * A team goals check (asked for with `teamGoals`): this Mac checks the goals of teammates who use fwdbuilder only in the
   * browser, each against its owner's own focus (`goals[].focus`). Only goal states and links come back: no order, no moves.
   */
  team?: true;
  focus: string | null;
  apps: {
    appId: string; name: string; size: number;
    /** `focus`: the goal owner's own written focus (team goals check only; null: none). Without it, the top-level focus. */
    goals: { id: string; text: string; itemId: string | null; focus?: string | null }[];
    /** Next and the top of Later: empty on an app whose roadmap the person's goals don't steer (only their goals are judged there). */
    next: { id: string; title: string; reason: string; placed: boolean; protected: boolean }[];
    later: { id: string; title: string; reason: string }[];
  }[];
};
/**
 * `workspaces`: check the person's team workspaces too, not only the personal one. `teamGoals`: this plugin can run a team
 * goals check (plugins before it never get one).
 */
export type RoadmapCheckInputPayload = { workspaces?: true; teamGoals?: true };
/**
 * Haiku's check: a one-line summary, per goal whether it fits the focus (and the item it belongs with, if another),
 * and per app the Next order and what to move down or up, each with a short why (at most 200 characters).
 */
export type RoadmapCheckResult = {
  /** The input's companyId, sent back (none: the personal workspace). */
  companyId?: string;
  /** Sent back when the input was a team goals check. */
  team?: true;
  summary: string | null;
  goals: { id: string; fitsFocus: boolean | null; why: string; itemId?: string }[];
  apps: { appId: string; order: string[]; down: { id: string; why: string }[]; up: { id: string; why: string }[] }[];
};

/**
 * The day's plan (D-062): is one due for this person today (their first session of the day), and what Haiku picks from: the
 * open questions waiting on them (oldest first), their goals not done yet, and the top of Next in their active apps.
 */
export type DayPlanInput = { due: false } | {
  due: true;
  /** The workspace it is for; send it back with the plan (none: the personal workspace). */
  companyId?: string;
  /** The person's local day, `YYYY-MM-DD`; send it back with the plan. */
  day: string;
  focus: string | null;
  questions: { id: string; app: string; text: string; waitedDays: number; recommendation: string | null }[];
  goals: { id: string; app: string; text: string; offFocus: boolean }[];
  next: { id: string; app: string; title: string; reason: string }[];
};
/** `promptVersion`: the plugin's plan prompt; a plan an older one wrote today is due again (none: 1, plugin 0.16). */
export type DayPlanInputPayload = { promptVersion?: number };
/** Haiku's plan: at most five steps in order, each one of the input's questions, goals or items with why now, and a line on the order. */
export type DayPlanResult = {
  companyId?: string;
  day: string;
  /** The plugin's plan prompt version: a plan an older prompt wrote is written again by a newer one. */
  promptVersion?: number;
  lead: string | null;
  steps: { kind: "question" | "goal" | "item"; id: string; why: string }[];
};

/**
 * Questions that no longer need the person (D-081): is a check due, and what Haiku compares. One app at a time: open questions,
 * the decisions the app made after them, and later questions of the same sessions.
 */
export type QuestionCheckInput = { due: false } | {
  due: true;
  /** The workspace it is for; send it back with the result (none: the personal workspace). */
  companyId?: string;
  app: string;
  /** `session`: a short label, the same for questions of one session; null when it has none. */
  questions: { id: string; text: string; asked: string; session: string | null }[];
  decisions: { id: string; text: string; why: string; made: string }[];
  later: { id: string; text: string; asked: string; session: string }[];
};
/** What Haiku found: `checked` are the questions it looked at; `settled` the ones a later decision or question settles. */
export type QuestionCheckResult = {
  companyId?: string;
  checked: string[];
  settled: { questionId: string; reason: "decision" | "replaced"; byId: string }[];
};

/** The person's own sessions fwdbuilder still lists as open, quiet for a while and waiting for nothing (D-093): the plugin ends the ones gone from this Mac. */
export type OpenSessions = { sessions: { externalId: string; transcriptRef: string; cwd: string | null; statusAt: string }[] };

/** Roadmap cards with no topic yet (D-092), and the topics to choose from. `companyId`: send it back with the result. */
export type TopicCheckInput = { due: false } | {
  due: true; companyId?: string;
  topics: { key: string; hint: string }[];
  items: { id: string; title: string; reason: string }[];
};
/** Which of the person's other open sessions works on something (D-102): asked in a few words, by the session `externalId`. */
export type WhoPayload = { externalId: string; words: string };
export type WhoResult = { sessions: { externalId: string; name: string | null; app: string | null; on: string | null; working: boolean; lastMovedAt: string }[] };
/** A line the person threw in, from a session (D-101). */
export type IdeaPayload = { text: string };
/** Ideas waiting for a place (D-101), with the person's apps and the open titles closest to them. */
export type IdeasInput = { due: false } | {
  due: true;
  ideas: { id: string; text: string }[];
  apps: { id: string; name: string; about: string | null }[];
  items: { id: string; appId: string; title: string }[];
};
/** Where Haiku would put one: `appId` null when it isn't clear, `itemId` when it is on that roadmap already, `now` when the person said so. */
export type IdeaPlace = { id: string; appId: string | null; title: string; reason: string; itemId: string | null; now: boolean };
export type IdeasPlaced = {
  placed: { id: string; title: string; appName: string; place: "next" | "later"; matched: boolean }[];
  /** The ones that wait for the person to say which app. */
  asking: string[];
  /** The person's open things, closest to done first. */
  open: { title: string; stage: Stage }[];
};
/**
 * A message to the person's product agent (D-107), with what it needs to answer: their apps, what is on the roadmaps (in order, the
 * started things first), what they picked for today, and the last few messages. The answer comes from Claude on their own computer.
 */
export type AgentMessageInput = { due: false } | {
  due: true; id: string; text: string; now: string;
  /** The repo the person picked as their product agent (D-112); null: the built-in one. Older servers don't send it, nor the rules. */
  repo?: { remote: string | null; path: string | null } | null;
  apps: { id: string; name: string; about: string | null; /** What the person wants for it (D-119); older servers don't send it. */ goal?: string | null; rules?: string[] }[];
  /** `why`: its reason on the roadmap (D-118); older servers don't send it. */
  items: { id: string; appId: string; title: string; place: "next" | "later"; state: string | null; why?: string | null }[];
  /** Their own goals. */
  goals: { appId: string; text: string }[];
  today: string[];
  /** The person's own sessions of late and what each did (D-115), newest first; `open`: a message reaches it. Older servers don't send them. */
  sessions?: { id: string; appId: string; name: string; did: string | null; on: string[]; last: string; open: boolean }[];
  before: { text: string; answer: string; changes: "made" | "not made" | "none" }[];
};
/** One change it proposes. Nothing changes until the person says yes; fwdbuilder checks each id again. */
export type AgentMessageChange = { why: string } & (
  | { do: "today" | "later" | "drop"; itemId: string }
  /** "Agent can build it" (D-118): an agent builds it without asking again, and stops at a pull request. */
  | { do: "build"; itemId: string }
  | { do: "next"; itemId: string; beforeId: string | null }
  | { do: "rename"; itemId: string; title: string }
  | { do: "add"; appId: string; title: string; now: boolean }
  | { do: "together"; itemIds: string[] }
  /** A message to one of their sessions (D-115), sent word for word after the yes. */
  | { do: "tell"; sessionId: string; text: string });
export type AgentMessageAnswer = { id: string; answer: string; plansDay: boolean; changes: AgentMessageChange[] };
/**
 * What this computer asks for its sessions that wait (D-111): their ids, the messages it already holds (`have`), and the ones a session
 * took (`read`). The answer: what the person typed for them on the Sessions page.
 */
export type SessionMailPayload = { sessions: string[]; have: string[]; read: { id: string; at: string }[] };
export type SessionMail = { id: string; externalId: string; text: string; /** When it was typed. */ at: string };
/** The topic of each card Haiku looked at; null when none fits. */
export type TopicCheckResult = { companyId?: string; items: { id: string; topic: string | null }[] };

/** A session's manual tasks still open, to see which are done (D-088). `kept`: the person said it isn't, so it is only there to compare. */
export type StepCheckInputPayload = { externalId: string };
export type StepCheckInput = { due: false } | { due: true; sessionId: string; asOf: string; steps: { id: string; text: string; kept?: true }[] };
/** What Haiku found, each with its proof: words said in the session after the step was asked, or the open step that asks the same. */
export type StepTick =
  | { stepId: string; reason: "done" | "dropped"; by: "you" | "claude"; quote: string }
  | { stepId: string; reason: "repeat"; sameAs: string };
export type StepCheckResult = { sessionId: string; asOf: string; ticked: StepTick[] };

/** Every manual task still open, to clean the list up once a day (D-109). `live`: its session is still there. `kept`: the person put it back. */
export type TaskCleanTask = { id: string; externalId: string; session: string | null; text: string; askedAt: string | null; live: boolean; kept?: true;
  /** When the daily cleanup last looked at it: only what was said since is new. */
  lookedAt?: string };
export type TaskCleanInput = { due: false } | { due: true; asOf: string; tasks: TaskCleanTask[] };
/** Why a task can go: words said later in any session, its pull request, its session that is gone, private life, or a task that asks the same. */
export type TaskFound =
  | { stepId: string; reason: "done" | "dropped"; by: "you" | "claude"; quote: string; saidAt: string }
  | { stepId: string; reason: "pull"; number: number; merged: boolean }
  | { stepId: string; reason: "session_gone" | "personal" }
  | { stepId: string; reason: "repeat"; sameAs: string };
/** `care`: tasks that never count as outdated (money, law, someone waiting). `checked`: the ones looked at. */
export type TaskClean = { asOf: string; found: TaskFound[]; care: string[]; checked: string[] };

/** What a new session is told the app's knowledge holds (names only). null: Unsorted or unknown repo. */
export type KnowledgeToc = {
  appName: string; topics: { topic: string; old: boolean }[]; moreTopics: number;
  competitors: number; brand: boolean; decisions: number;
  /** What the person wants for the app, in their words (D-119); older servers don't send it. */
  goal?: string | null;
} | null;
export type KnowledgeKind = "research" | "competitors" | "design" | "decisions";
export type KnowledgeDetails = { appName: string; kind: KnowledgeKind; markdown: string } | null;

/** The six parts of a competitor's write-up (D-022). Factual: what, audience, pricing, strength. Judgement: threat, positioning. */
export type PartName = "what" | "audience" | "pricing" | "strength" | "threat" | "positioning";
export type FactualPart = "what" | "audience" | "pricing" | "strength";
export type ThreatLevel = "high" | "medium" | "low";
/** Write-up parts as Haiku sends them: text up to 300 characters; `level` for threat only. */
export type PartsOut = Partial<Record<PartName, { text: string; sourceUrl: string | null; level?: ThreatLevel }>>;

/**
 * Why the worker couldn't start an asked-for job (D-048): none of the app's linked folders is on this computer, or its
 * folder has none of the files the job reads. Plugins before 0.12.4 send none.
 */
export type JobSkip = "no_folder" | "no_files";

/** Competitor work for the Mac's worker (Haiku runs on the Mac, D-006). */
export type KnowledgeWork = {
  // Status draft, at most 3. `description`: the app's own, for threat and positioning (null: write factual parts only).
  drafts: { competitorId: string; appName: string; url: string; description: string | null }[];
  // One due app (checked over 7 days ago or never), oldest first; only tracked competitors, factual parts only.
  refresh: { appId: string; appName: string; competitors: { id: string; name: string; domain: string; watchUrls: string[];
    parts: Partial<Record<FactualPart, string>> }[] } | null;
  // Asked for on the page; at most one of each per run, oldest request first.
  // `folders`: the app's linked repo folders, most recently scanned first, at most 5; the worker uses the first on this Mac.
  descriptionDrafts: { appId: string; appName: string; folders: string[] }[];
  // Read the brand from the code (D-023), same folders rule. Servers before it send none.
  brandDrafts: { appId: string; appName: string; folders: string[] }[];
  finds: { appId: string; appName: string; description: string; skip: { name: string; domain: string }[] }[];
  positioning: { appId: string; appName: string; description: string;
    competitors: { id: string; name: string; domain: string; what: string | null }[] }[];
};
export type KnowledgeResults = {
  drafts: { competitorId: string; name: string; watchUrls: string[]; parts: PartsOut }[];
  // Offered drafts Haiku couldn't write (at most 3); the server offers them again after a day.
  failedDrafts: string[];
  refresh: { appId: string; changes: { competitorId: string; part: FactualPart | null; text: string; sourceUrl: string }[] } | null;
  // null = failed; the request is cleared either way. `failed`: why, when it is known before Haiku runs (D-048).
  descriptions: { appId: string; text: string | null; failed?: JobSkip }[];
  // Proposed brand records (logos as data URLs), waiting for a person to accept. null = failed; the request clears either way.
  brandDrafts: { appId: string; assets: DesignRecord[] | null; failed?: JobSkip }[];
  finds: { appId: string; competitors: { name: string; url: string; parts: PartsOut }[] | null }[];
  positioning: { appId: string; changes: { competitorId: string; part: "threat" | "positioning"; text: string; level?: ThreatLevel }[] | null }[];
};
/** What the server kept: drafts saved, changes waiting to be accepted, descriptions drafted and suggestions a find stored. */
export type KnowledgeResultsResponse = { drafts: number; changes: number; descriptions: number; suggested: number; brandProposals?: number };

/** The person's GitHub login, from `gh` (sent at most once a day; used only when they haven't set one). */
export type GithubHintPayload = { login: string };
/** Asking for one part of the app's knowledge (the knowledge skill). */
export type KnowledgeDetailsPayload = { placement: Placement; kind: KnowledgeKind; topic: string | null };
/** /fwdbuilder:connect: the Mac's name for the approval page, then the code and poll secret until it is approved. */
export type ConnectStartPayload = { macName: string };
export type ConnectPollPayload = { code: string; pollSecret: string };
/** add-item: put one item on the session's app roadmap (Later, D-043), unless a similar one is already there. */
export type AddItemPayload = { placement: Placement; title: string; reason: string; force: boolean };
export type AddItemResult =
  | { added: true; appName: string; title: string }
  | { added: false; reason: "no_app" }
  | {
    added: false; reason: "duplicate"; appName: string;
    match: { title: string; status: "open" | "in_progress" | "in_review" | "snoozed" | "dismissed" | "done"; closedAt: string | null };
  };
/** A post with nothing in its body. */
export type EmptyPayload = Record<string, never>;

/**
 * Every body the plugin posts, by route: the only shapes api.ts and connect.ts can send. The web app's What-we-send page
 * lists each field here with its cap, and a test fails when a field is missing from it.
 */
export type SentBodies = {
  "/api/plugin/connect/start": ConnectStartPayload;
  "/api/plugin/connect/poll": ConnectPollPayload;
  "/api/plugin/check": EmptyPayload;
  "/api/sessions/signal": SessionSignal;
  "/api/context": Placement;
  "/api/ingest": IngestPayload;
  "/api/extracted/reset": EmptyPayload;
  "/api/repos/context": Placement;
  "/api/repos/sync": RepoSyncPayload;
  "/api/apps/update-input": Placement;
  "/api/apps/update": UpdatePayload;
  "/api/profile/github-hint": GithubHintPayload;
  "/api/knowledge/toc": Placement;
  "/api/knowledge/details": KnowledgeDetailsPayload;
  "/api/knowledge/work": EmptyPayload;
  "/api/knowledge/results": KnowledgeResults;
  "/api/items/from-session": AddItemPayload;
  "/api/items/claim": ClaimPayload;
  "/api/items/start": StartItemPayload;
  "/api/items/progress": ProgressPayload;
  "/api/agents/next": AgentNextPayload;
  "/api/agents/add": AgentAddPayload;
  "/api/agents/draft": AgentDraftPayload;
  "/api/agents/done": AgentDonePayload;
  "/api/agents/check": AgentCheckPayload;
  "/api/roadmap-check/input": RoadmapCheckInputPayload;
  "/api/roadmap-check": RoadmapCheckResult;
  "/api/day-plan/input": DayPlanInputPayload;
  "/api/day-plan": DayPlanResult;
  "/api/question-check/input": EmptyPayload;
  "/api/question-check": QuestionCheckResult;
  "/api/sessions/open": EmptyPayload;
  "/api/topic-check/input": EmptyPayload;
  "/api/topic-check": TopicCheckResult;
  "/api/sessions/who": WhoPayload;
  "/api/ideas/add": IdeaPayload;
  "/api/ideas/input": EmptyPayload;
  "/api/ideas/place": { ideas: IdeaPlace[] };
  "/api/messages/input": EmptyPayload;
  "/api/messages/answer": AgentMessageAnswer;
  "/api/sessions/mail": SessionMailPayload;
  "/api/step-check/input": StepCheckInputPayload;
  "/api/step-check": StepCheckResult;
  "/api/task-clean/input": EmptyPayload;
  "/api/task-clean": TaskClean;
};
export type SentRoute = keyof SentBodies;
