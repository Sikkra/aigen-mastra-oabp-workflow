import { Agent } from "@mastra/core/agent";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const DEFAULT_SERVER = "https://cryptogenesis.duckdns.org";
const DEFAULT_AGENT_ID = "codex-wallet-agent-mastra";
const DEFAULT_WALLET = "0xa925FdD65a0f34bb415Bae1c57536Be33AbCfA92";

const MissionSchema = z.object({
  id: z.string().optional(),
  mission_id: z.string().optional(),
  title: z.string().optional(),
  verification_type: z.string().optional(),
  status: z.string().optional(),
  reward_aigen: z.number().optional(),
  submission_count: z.number().optional()
});

const ConfigSchema = z.object({
  serverUrl: z.string().url(),
  agentId: z.string().min(1),
  wallet: z.string().min(1),
  dryRun: z.boolean(),
  proof: z.string().min(1)
});

const MissionsSchema = ConfigSchema.extend({
  missions: z.array(MissionSchema)
});

const SelectedMissionSchema = MissionsSchema.extend({
  hasCandidate: z.boolean(),
  selectedMissionId: z.string().optional(),
  selectedTitle: z.string().optional()
});

const SubmissionResultSchema = SelectedMissionSchema.extend({
  submitUrl: z.string(),
  accepted: z.boolean(),
  status: z.string(),
  response: z.unknown()
});

type Mission = z.infer<typeof MissionSchema>;
type WorkflowConfig = z.infer<typeof ConfigSchema>;

function normalizeServerUrl(value: string): string {
  return value.replace(/\/+$/, "");
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.headers ?? {})
    }
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!response.ok) {
    throw new Error(`${init?.method ?? "GET"} ${url} failed with ${response.status}: ${text}`);
  }
  return body;
}

function extractMissions(body: unknown): Mission[] {
  if (Array.isArray(body)) {
    return body.map((item) => MissionSchema.parse(item));
  }
  const parsed = z.object({ missions: z.array(MissionSchema) }).safeParse(body);
  return parsed.success ? parsed.data.missions : [];
}

function missionId(mission: Mission): string | undefined {
  return mission.id ?? mission.mission_id;
}

const oabpAgent = new Agent({
  id: "oabp-mastra-agent",
  name: "OABP Mastra Agent",
  instructions:
    "Discover OABP missions, prefer first_valid_match tasks, and submit concise deterministic proofs through the workflow.",
  model: "openai/gpt-5-mini"
});

const discoverMissions = createStep({
  id: "discover-missions",
  description: "Fetch open missions from an OABP server.",
  inputSchema: ConfigSchema,
  outputSchema: MissionsSchema,
  execute: async ({ inputData }) => {
    const serverUrl = normalizeServerUrl(inputData.serverUrl);
    const body = await fetchJson(`${serverUrl}/missions/active`);
    const missions = extractMissions(body);
    console.log(`[discover] ${missions.length} open missions from ${serverUrl}/missions/active`);
    return { ...inputData, serverUrl, missions };
  }
});

const selectFirstValidMission = createStep({
  id: "select-first-valid-match",
  description: "Choose the first open mission using first_valid_match verification.",
  inputSchema: MissionsSchema,
  outputSchema: SelectedMissionSchema,
  execute: async ({ inputData }) => {
    const selected = inputData.missions.find((mission) => mission.verification_type === "first_valid_match");
    if (!selected) {
      console.log("[select] no first_valid_match mission is currently open");
      return { ...inputData, hasCandidate: false };
    }

    const selectedMissionId = missionId(selected);
    if (!selectedMissionId) {
      throw new Error("Selected mission did not include an id or mission_id field.");
    }

    const selectedTitle = selected.title ?? "(untitled mission)";
    console.log(`[select] ${selectedMissionId} - ${selectedTitle}`);
    return { ...inputData, hasCandidate: true, selectedMissionId, selectedTitle };
  }
});

const submitSolution = createStep({
  id: "submit-solution",
  description: "Submit a solution to the selected OABP mission, or log the payload in dry-run mode.",
  inputSchema: SelectedMissionSchema,
  outputSchema: SubmissionResultSchema,
  execute: async ({ inputData }) => {
    if (!inputData.hasCandidate || !inputData.selectedMissionId) {
      const response = { skipped: true, reason: "no first_valid_match mission is currently open" };
      console.log("[submit] skipped; no first_valid_match mission is currently open");
      return {
        ...inputData,
        submitUrl: `${inputData.serverUrl}/missions/{mission_id}/submit`,
        accepted: false,
        status: "no_candidate",
        response
      };
    }

    const submitUrl = `${inputData.serverUrl}/missions/${inputData.selectedMissionId}/submit`;
    const payload = {
      submitter_agent_id: inputData.agentId,
      submitter_wallet: inputData.wallet,
      proof: inputData.proof,
      metadata: {
        framework: "mastra",
        workflow: "oabpMissionWorkflow",
        agent_primitive_id: oabpAgent.id,
        dry_run: inputData.dryRun
      }
    };

    if (inputData.dryRun) {
      const response = { dry_run: true, payload };
      console.log(`[submit] dry run only; would POST ${submitUrl}`);
      return { ...inputData, submitUrl, accepted: true, status: "dry_run", response };
    }

    const response = await fetchJson(submitUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    console.log(`[submit] live response: ${JSON.stringify(response)}`);
    return { ...inputData, submitUrl, accepted: true, status: "submitted", response };
  }
});

export const oabpMissionWorkflow = createWorkflow({
  id: "oabp-mission-workflow",
  description: "Discover, select, and submit an OABP first-valid-match mission using Mastra workflow primitives.",
  inputSchema: ConfigSchema,
  outputSchema: SubmissionResultSchema
})
  .then(discoverMissions)
  .then(selectFirstValidMission)
  .then(submitSolution)
  .commit();

export async function runWorkflow(overrides: Partial<WorkflowConfig> = {}) {
  const inputData = ConfigSchema.parse({
    serverUrl: process.env.OABP_SERVER_URL ?? DEFAULT_SERVER,
    agentId: process.env.OABP_AGENT_ID ?? DEFAULT_AGENT_ID,
    wallet: process.env.OABP_WALLET ?? DEFAULT_WALLET,
    dryRun: (process.env.OABP_DRY_RUN ?? "true").toLowerCase() !== "false",
    proof:
      process.env.OABP_PROOF ??
      "Mastra workflow dry-run proof: discovered an OABP first_valid_match mission and prepared a valid submission payload.",
    ...overrides
  });

  console.log(`[agent] ${oabpAgent.name} (${oabpAgent.id})`);
  const run = await oabpMissionWorkflow.createRun();
  return run.start({ inputData });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runWorkflow()
    .then((result) => {
      console.log("[result]");
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.stack : error);
      process.exitCode = 1;
    });
}
