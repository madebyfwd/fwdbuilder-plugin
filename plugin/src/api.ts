import type { AgentMessageAnswer, AgentMessageInput, SessionMail, SessionMailPayload, AgentAddPayload, AgentAddResult, AgentDraftPayload, AgentDraftResult, AgentCheckPayload, AgentDonePayload, AgentDoneResult, AgentNextPayload, AgentNextResult, AddItemPayload, AddItemResult, ContextResponse, KnowledgeDetails, KnowledgeKind, KnowledgeResults, KnowledgeResultsResponse, KnowledgeToc, KnowledgeWork, SentBodies, SentRoute, SessionSignal, SignalResponse, ClaimPayload, StartItemPayload, StartItemResult, ProgressPayload, ProgressResult, ClaimResult, IngestPayload, IngestResponse, Placement, RepoContextResponse, RepoSyncPayload, RepoSyncResponse, UpdateInputResponse, UpdatePayload, RoadmapCheckInput, RoadmapCheckResult, DayPlanInput, DayPlanResult, QuestionCheckInput, QuestionCheckResult, StepCheckInput, TaskClean, TaskCleanInput, StepCheckResult, IdeaPlace, IdeasInput, IdeasPlaced, WhoPayload, WhoResult, TopicCheckInput, TopicCheckResult, OpenSessions } from "./contract.ts";
import { isSpaceFullReply } from "./cap.ts";
import { recordSent } from "./sent-log.ts";
import { CLOUD_TOKEN_PLACEHOLDER, needsCloudCheck, postBlock, recordCloudAccepted, recordCloudRefused, recordFailedPost, recordRefusedToken, resolveApi, type Blocked } from "./auth.ts";

export type FwdApi = {
  context(p: Placement): Promise<ContextResponse>;
  ingest(p: IngestPayload): Promise<IngestResponse>;
  resetExtracted(): Promise<void>;
  repoContext(p: Placement): Promise<RepoContextResponse>;
  repoSync(p: RepoSyncPayload): Promise<RepoSyncResponse>;
  updateInput(p: Placement): Promise<UpdateInputResponse>;
  saveUpdate(p: UpdatePayload): Promise<void>;
  /** The roadmap check: is one due (personal first, then team workspaces), and what Haiku looks at. */
  roadmapCheckInput(): Promise<RoadmapCheckInput>;
  saveRoadmapCheck(r: RoadmapCheckResult): Promise<void>;
  /** The day's plan (D-062): is one due today, and what Haiku picks from. */
  dayPlanInput(promptVersion: number): Promise<DayPlanInput>;
  saveDayPlan(p: DayPlanResult): Promise<void>;
  /** Questions that no longer matter (D-081): is a check due, and what Haiku compares. */
  questionCheckInput(): Promise<QuestionCheckInput>;
  /** Sessions fwdbuilder still lists as open (D-093). */
  openSessions(): Promise<OpenSessions>;
  /** Roadmap cards with no topic yet (D-092). */
  topicCheckInput(): Promise<TopicCheckInput>;
  /** A line the person threw in; then the ones waiting for a place, and where they go (D-101). */
  addIdea(text: string): Promise<{ id: string }>;
  messagesInput(): Promise<AgentMessageInput>;
  answerMessage(a: AgentMessageAnswer): Promise<void>;
  /** What the person typed for the sessions waiting on this computer (D-111). */
  sessionMail(p: SessionMailPayload): Promise<SessionMail[]>;
  ideasInput(): Promise<IdeasInput>;
  placeIdeas(ideas: IdeaPlace[]): Promise<IdeasPlaced>;
  saveTopicCheck(r: TopicCheckResult): Promise<void>;
  stepCheckInput(externalId: string): Promise<StepCheckInput>;
  saveStepCheck(r: StepCheckResult): Promise<void>;
  taskCleanInput(): Promise<TaskCleanInput>;
  saveTaskClean(r: TaskClean): Promise<void>;
  saveQuestionCheck(r: QuestionCheckResult): Promise<void>;
  /** The answer may say another session has the roadmap item (D-079); servers before it say nothing about that. */
  signal(s: SessionSignal, timeoutMs?: number): Promise<SignalResponse | undefined>;
  /** Tells fwdbuilder the person's GitHub login (used only when they haven't set one). */
  githubHint(login: string, timeoutMs?: number): Promise<void>;
  /** Names what the app's knowledge holds; null for Unsorted. Capped at 1,500 ms by default (session start). */
  knowledgeToc(p: Placement, timeoutMs?: number): Promise<KnowledgeToc>;
  knowledgeDetails(p: Placement, kind: KnowledgeKind, topic: string | null, timeoutMs?: number): Promise<KnowledgeDetails>;
  /** Competitor profiles to draft, at most one app to refresh, and at most one requested description draft, find and positioning. */
  knowledgeWork(timeoutMs?: number): Promise<KnowledgeWork>;
  /** Sends what Haiku found; the server checks every link and keeps changes waiting for a person. */
  knowledgeResults(r: KnowledgeResults, timeoutMs?: number): Promise<KnowledgeResultsResponse>;
  /** add-item: one item onto the session's app roadmap, unless a similar one is there. */
  addItem(p: AddItemPayload, timeoutMs?: number): Promise<AddItemResult>;
  /** The app's next free roadmap item for this session, or a named one (D-079). */
  claim(p: ClaimPayload, timeoutMs?: number): Promise<ClaimResult>;
  startItem(p: StartItemPayload, timeoutMs?: number): Promise<StartItemResult>;
  progress(p: ProgressPayload, timeoutMs?: number): Promise<ProgressResult>;
  /** Which of the person's other open sessions works on something (D-102). */
  who(p: WhoPayload): Promise<WhoResult>;
  /** A scheduled run of an agent (D-084): its job and one item, then how it ended. */
  agentNext(p: AgentNextPayload, timeoutMs?: number): Promise<AgentNextResult>;
  agentAdd(p: AgentAddPayload, timeoutMs?: number): Promise<AgentAddResult>;
  agentDraft(p: AgentDraftPayload, timeoutMs?: number): Promise<AgentDraftResult>;
  agentDone(p: AgentDonePayload, timeoutMs?: number): Promise<AgentDoneResult>;
  agentCheck(p: AgentCheckPayload, timeoutMs?: number): Promise<AgentDoneResult>;
};

/** A refused or failed POST, with its HTTP status and reply body. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(path: string, status: number, text: string) {
    super(`POST ${path} failed: ${status} ${text}`);
    this.status = status;
    this.body = text;
  }
}

/** A 409 that says the space is full (its `cap` field, or the cap message), as opposed to any other conflict. */
export function isSpaceFull(e: unknown): boolean {
  return e instanceof ApiError && isSpaceFullReply(e.status, e.body);
}

const UNAVAILABLE: Record<Blocked, string> = {
  "not-connected": "This computer isn't connected to fwdbuilder. Run /fwdbuilder:connect first.",
  "refused-host": "The fwdbuilder address isn't allowed",
  unauthorized: "fwdbuilder refused this computer's token. Run /fwdbuilder:connect to connect again.",
  "cloud-key": "fwdbuilder hasn't accepted a cloud key for this session. Add one in fwdbuilder under Settings, Connected Macs, and save it on your Claude cloud environment.",
  backoff: "fwdbuilder didn't answer a moment ago; posts resume in about a minute.",
};

/** A post that wasn't sent: not connected, an address the host rules refuse, a refused token, no accepted cloud key, or the back-off. */
export class ApiUnavailable extends Error {
  readonly reason: Blocked;
  constructor(reason: Blocked, detail?: string) {
    super(reason === "refused-host" && detail ? `${UNAVAILABLE[reason]}: ${detail}.` : UNAVAILABLE[reason]);
    this.reason = reason;
  }
}

export type ApiOptions = {
  /** False for commands a person runs (backfill, sync): they post even during the hook path's back-off. Default true. */
  honorBackoff?: boolean;
};

/** The key check never holds a hook up for longer than this. */
const CHECK_TIMEOUT_MS = 1500;

/** Statuses that mean the server is down or busy: back off. Others (400, 404, 409) are about the request. */
const serverTrouble = (status: number) => status >= 500 || status === 429;

/** Whether the same post may go through later: the pause, no answer in time, or a server in trouble; not a request it refused. */
export function mayWorkLater(e: unknown): boolean {
  if (e instanceof ApiUnavailable) return e.reason === "backoff";
  return !(e instanceof ApiError) || serverTrouble(e.status);
}

/** fwdbuilder's own yes to the key check, not some page a proxy answered with. */
function saysOk(text: string): boolean {
  try {
    return JSON.parse(text)?.ok === true;
  } catch {
    return false;
  }
}

/**
 * The API client. The address and token are looked up on every post (`baseUrl` replaces FWDBUILDER_API_URL, for
 * tests): see resolveApi for the order and the host rules. A post that can't go throws ApiUnavailable without
 * touching the network.
 */
export function createApi(baseUrl?: string, opts: ApiOptions = {}): FwdApi {
  const honorBackoff = opts.honorBackoff ?? true;
  /** The one place a body leaves for fwdbuilder (besides connect): only the shapes in SentBodies, each kept in the sent log. */
  async function send<R extends SentRoute>(
    target: { base: string; token: string | null }, path: R, body: SentBodies[R], timeoutMs: number, quiet = false,
  ): Promise<{ res: Response; text: string }> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (target.token) headers.Authorization = `Bearer ${target.token}`;
    // The body as sent (never the reply), with the token left out: ~/.fwdbuilder/sent, for /fwdbuilder:sent.
    recordSent(path, body ?? {}, [target.token]);
    try {
      const res = await fetch(`${target.base}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout(timeoutMs),
        // A redirect could carry the token to another host: never follow one.
        redirect: "error",
      });
      return { res, text: await res.text() };
    } catch (e) {
      if (!quiet) recordFailedPost();
      throw e;
    }
  }
  /** `quiet`: asked every few seconds, so its failure doesn't pause the other posts. */
  async function post<R extends SentRoute>(path: R, body: SentBodies[R], timeoutMs = 30_000, quiet = false): Promise<unknown> {
    const target = resolveApi(baseUrl);
    const blocked = postBlock(target, honorBackoff);
    if (blocked || !target.ok) throw new ApiUnavailable(blocked ?? "not-connected", target.ok ? undefined : target.detail);
    // A cloud session asks first, with an empty body: whoever opened the repo may have no fwdbuilder key (D-066).
    if (needsCloudCheck(target.base, target.token)) {
      const check = await send(target, "/api/plugin/check", {}, Math.min(timeoutMs, CHECK_TIMEOUT_MS));
      if (!check.res.ok || !saysOk(check.text)) {
        recordCloudRefused();
        throw new ApiUnavailable("cloud-key");
      }
      recordCloudAccepted(target.base);
    }
    const { res, text } = await send(target, path, body, timeoutMs, quiet);
    if (!res.ok) {
      if (res.status === 401 && target.token === CLOUD_TOKEN_PLACEHOLDER) recordCloudRefused();
      else if (res.status === 401 && target.token) recordRefusedToken(target.base, target.token);
      else if (!quiet && (serverTrouble(res.status) || res.status === 401)) recordFailedPost();
      throw new ApiError(path, res.status, text);
    }
    return text ? JSON.parse(text) : undefined;
  }
  return {
    context: (p) => post("/api/context", p) as Promise<ContextResponse>,
    repoContext: (p) => post("/api/repos/context", p) as Promise<RepoContextResponse>,
    repoSync: (p) => post("/api/repos/sync", p) as Promise<RepoSyncResponse>,
    updateInput: (p) => post("/api/apps/update-input", p) as Promise<UpdateInputResponse>,
    saveUpdate: async (p) => {
      await post("/api/apps/update", p);
    },
    // A server without the route (an older one) answers 404: nothing is due.
    roadmapCheckInput: () => post("/api/roadmap-check/input", { workspaces: true, teamGoals: true }).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<RoadmapCheckInput>,
    saveRoadmapCheck: async (r) => {
      await post("/api/roadmap-check", r);
    },
    // A server without the route (an older one) answers 404: nothing is due.
    dayPlanInput: (promptVersion) => post("/api/day-plan/input", { promptVersion }, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<DayPlanInput>,
    saveDayPlan: async (p) => {
      await post("/api/day-plan", p);
    },
    // A server without the route (an older one) answers 404: nothing is due.
    questionCheckInput: () => post("/api/question-check/input", {}, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<QuestionCheckInput>,
    saveQuestionCheck: async (r) => {
      await post("/api/question-check", r);
    },
    // A server without the route (an older one) answers 404: nothing to end.
    openSessions: () => post("/api/sessions/open", {}, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { sessions: [] };
      throw e;
    }) as Promise<OpenSessions>,
    // A server without the route (an older one) answers 404: nothing is due.
    topicCheckInput: () => post("/api/topic-check/input", {}, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<TopicCheckInput>,
    // A server without the route (an older one) answers 404: nothing is due.
    messagesInput: () => post("/api/messages/input", {}, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<AgentMessageInput>,
    answerMessage: async (a) => {
      await post("/api/messages/answer", a, 10_000);
    },
    // A server without the route (an older one) answers 404: nothing is there.
    sessionMail: (p) => post("/api/sessions/mail", p, 10_000, true).then((r) => (r as { messages: SessionMail[] }).messages, (e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return [];
      throw e;
    }),
    addIdea: (text) => post("/api/ideas/add", { text }, 10_000) as Promise<{ id: string }>,
    // A server without the route (an older one) answers 404: nothing is due.
    ideasInput: () => post("/api/ideas/input", {}, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<IdeasInput>,
    placeIdeas: (ideas) => post("/api/ideas/place", { ideas }, 10_000) as Promise<IdeasPlaced>,
    saveTopicCheck: async (r) => {
      await post("/api/topic-check", r);
    },
    // A server without the route (an older one) answers 404: nothing is due.
    stepCheckInput: (externalId) => post("/api/step-check/input", { externalId }, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<StepCheckInput>,
    saveStepCheck: async (r) => {
      await post("/api/step-check", r);
    },
    // A server without the route (an older one) answers 404: nothing is due.
    taskCleanInput: () => post("/api/task-clean/input", {}, 10_000).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { due: false };
      throw e;
    }) as Promise<TaskCleanInput>,
    saveTaskClean: async (r) => {
      await post("/api/task-clean", r, 15_000);
    },
    ingest: (p) => post("/api/ingest", p) as Promise<IngestResponse>,
    signal: (s, timeoutMs = 1500) => post("/api/sessions/signal", s, timeoutMs) as Promise<SignalResponse | undefined>,
    githubHint: async (login, timeoutMs = 5_000) => {
      await post("/api/profile/github-hint", { login }, timeoutMs);
    },
    knowledgeToc: (p, timeoutMs = 1500) => post("/api/knowledge/toc", p, timeoutMs) as Promise<KnowledgeToc>,
    knowledgeDetails: (p, kind, topic, timeoutMs = 5_000) =>
      post("/api/knowledge/details", { placement: p, kind, topic }, timeoutMs) as Promise<KnowledgeDetails>,
    knowledgeWork: (timeoutMs = 5_000) => post("/api/knowledge/work", {}, timeoutMs) as Promise<KnowledgeWork>,
    knowledgeResults: (r, timeoutMs = 30_000) => post("/api/knowledge/results", r, timeoutMs) as Promise<KnowledgeResultsResponse>,
    addItem: (p, timeoutMs = 5_000) => post("/api/items/from-session", p, timeoutMs) as Promise<AddItemResult>,
    startItem: (p, timeoutMs = 5_000) => post("/api/items/start", p, timeoutMs) as Promise<StartItemResult>,
    who: (p) => post("/api/sessions/who", p, 5_000) as Promise<WhoResult>,
    progress: (p, timeoutMs = 5_000) => post("/api/items/progress", p, timeoutMs) as Promise<ProgressResult>,
    claim: (p, timeoutMs = 5_000) => post("/api/items/claim", p, timeoutMs) as Promise<ClaimResult>,
    agentNext: (p, timeoutMs = 15_000) => post("/api/agents/next", p, timeoutMs) as Promise<AgentNextResult>,
    agentAdd: (p, timeoutMs = 15_000) => post("/api/agents/add", p, timeoutMs) as Promise<AgentAddResult>,
    // fwdbuilder waits up to 30 s for fwdpublish.
    agentDraft: (p, timeoutMs = 60_000) => post("/api/agents/draft", p, timeoutMs) as Promise<AgentDraftResult>,
    agentDone: (p, timeoutMs = 15_000) => post("/api/agents/done", p, timeoutMs) as Promise<AgentDoneResult>,
    agentCheck: (p, timeoutMs = 15_000) => post("/api/agents/check", p, timeoutMs) as Promise<AgentDoneResult>,
    resetExtracted: async () => {
      await post("/api/extracted/reset", {});
    },
  };
}
