import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

import { openRouterChat } from "./openrouter.js";
import {
  curriculumMessages,
  timeEstimationMessages,
  criticMessages,
  parseJsonStrict,
  hardValidate,
  computeTotalHours,
  validatePlanShape,
  validateTimeReport,
  validateCritic
} from "./agents.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ===== Env =====
const PORT = Number(process.env.PORT || 3000);
const OPENROUTER_API_KEY = (process.env.OPENROUTER_API_KEY || "").trim();
const OPENROUTER_MODEL = (process.env.OPENROUTER_MODEL || "openrouter/free").trim();
const APP_TITLE = (process.env.APP_TITLE || "StudyPlan Multi-Agent (Node)").trim();
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).trim();
const OPENROUTER_TIMEOUT_MS = Math.max(5000, Number(process.env.OPENROUTER_TIMEOUT_MS || 60000));
const OPENROUTER_MAX_TOKENS = Math.max(256, Number(process.env.OPENROUTER_MAX_TOKENS || 900));
const LLM_PROVIDER = (process.env.LLM_PROVIDER || "openrouter").trim();
const LLM_BASE_URL = (process.env.LLM_BASE_URL || "").trim();

if (!OPENROUTER_API_KEY) {
  console.error("ERROR: Missing OPENROUTER_API_KEY in .env");
}

// ===== Static UI =====
app.use(express.static(path.join(__dirname, "public")));

// ===== Helpers =====
async function callJsonAgent({
  apiKey,
  model,
  messages,
  responseFormat,
  plugins,
  temperature,
  maxTokens,
  appTitle,
  appUrl,
  timeoutMs
}) {
  const raw = await openRouterChatWithRetry({
    apiKey,
    model,
    messages,
    responseFormat,
    plugins,
    temperature,
    maxTokens,
    timeoutMs,
    appTitle,
    appUrl,
    provider: LLM_PROVIDER,
    baseUrl: LLM_BASE_URL || undefined
  });

  try {
    return { raw, parsed: parseJsonStrict(salvageJson(stripCodeFences(raw))) };
  } catch (err) {
    // Attempt a single repair pass to fix invalid JSON from the model.
    const repair = await openRouterChatWithRetry({
      apiKey,
      model,
      messages: [
        {
          role: "system",
          content:
            "You are a JSON repair assistant. Fix invalid JSON and return ONLY valid JSON. " +
            "If information is missing, infer minimal safe defaults to make it valid."
        },
        { role: "user", content: raw }
      ],
      responseFormat,
      plugins,
      temperature: 0,
      maxTokens: Math.max(800, Math.floor(maxTokens || 0)),
      timeoutMs,
      appTitle,
      appUrl,
      provider: LLM_PROVIDER,
      baseUrl: LLM_BASE_URL || undefined
    });

    return { raw: repair, parsed: parseJsonStrict(salvageJson(stripCodeFences(repair))) };
  }
}

function stripCodeFences(value) {
  const text = String(value || "").trim();
  if (!text.startsWith("```")) return text;

  const lines = text.split("\n");
  if (lines.length <= 2) return text;

  const first = lines[0].trim();
  const last = lines[lines.length - 1].trim();
  if (first.startsWith("```") && last === "```") {
    return lines.slice(1, -1).join("\n").trim();
  }

  return text;
}

function salvageJson(value) {
  const text = String(value || "").trim();
  if (!text) return text;

  // Try to extract the largest JSON object/array block if the model added extra text.
  const firstObj = text.indexOf("{");
  const firstArr = text.indexOf("[");
  const start = firstObj === -1
    ? firstArr
    : firstArr === -1
      ? firstObj
      : Math.min(firstObj, firstArr);

  if (start === -1) return text;

  const lastObj = text.lastIndexOf("}");
  const lastArr = text.lastIndexOf("]");
  const end = Math.max(lastObj, lastArr);

  if (end === -1 || end <= start) return text;

  return text.slice(start, end + 1).trim();
}

async function repairToSchema({
  apiKey,
  model,
  responseFormat,
  plugins,
  schemaHint,
  value,
  errors,
  maxTokens,
  appTitle,
  appUrl,
  timeoutMs
}) {
  const raw = await openRouterChatWithRetry({
    apiKey,
    model,
    messages: [
      {
        role: "system",
        content:
          "You fix JSON to match the required schema. Return ONLY valid JSON. " +
          "No markdown, no backticks."
      },
      {
        role: "user",
        content:
          `Schema:\n${schemaHint}\n\nErrors:\n${JSON.stringify(errors, null, 2)}\n\nJSON:\n` +
          JSON.stringify(value, null, 2)
      }
    ],
    responseFormat,
    plugins,
    temperature: 0,
    maxTokens: Math.max(800, Math.floor(maxTokens || 0)),
    timeoutMs,
    appTitle,
    appUrl,
    provider: LLM_PROVIDER,
    baseUrl: LLM_BASE_URL || undefined
  });

  return { raw, parsed: parseJsonStrict(stripCodeFences(raw)) };
}

function parseAffordableTokens(errorMessage) {
  const match = /can only afford (\d+)/i.exec(String(errorMessage || ""));
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

async function openRouterChatWithRetry(params) {
  try {
    return await openRouterChat(params);
  } catch (err) {
    const affordable = parseAffordableTokens(err?.message || err);
    if (!affordable || !Number.isFinite(params.maxTokens)) throw err;

    const lowered = Math.max(256, Math.min(params.maxTokens, affordable));
    if (lowered >= params.maxTokens) throw err;

    return openRouterChat({ ...params, maxTokens: lowered });
  }
}

const PLAN_SCHEMA_HINT =
  "{ title: string, assumptions: string[], weeks: [{ week: number, focus: string, topics: string[], " +
  "deliverables: string[], estimated_hours: number }], risks_and_mitigations: string[], success_criteria: string[] }";
const TIME_SCHEMA_HINT =
  "{ feasible: boolean, issues: string[], adjusted_plan: " +
  PLAN_SCHEMA_HINT +
  " }";
const CRITIC_SCHEMA_HINT =
  "{ approved: boolean, critiques: string[], required_changes: string[], revised_plan: " +
  PLAN_SCHEMA_HINT +
  " }";

const PLAN_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "assumptions", "weeks", "risks_and_mitigations", "success_criteria"],
  properties: {
    title: { type: "string" },
    assumptions: { type: "array", items: { type: "string" } },
    weeks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["week", "focus", "topics", "deliverables", "estimated_hours"],
        properties: {
          week: { type: "integer", minimum: 1 },
          focus: { type: "string" },
          topics: { type: "array", items: { type: "string" } },
          deliverables: { type: "array", items: { type: "string" } },
          estimated_hours: { type: "integer", minimum: 0 }
        }
      }
    },
    risks_and_mitigations: { type: "array", items: { type: "string" } },
    success_criteria: { type: "array", items: { type: "string" } }
  }
};

const TIME_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["feasible", "issues", "adjusted_plan"],
  properties: {
    feasible: { type: "boolean" },
    issues: { type: "array", items: { type: "string" } },
    adjusted_plan: PLAN_JSON_SCHEMA
  }
};

const CRITIC_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["approved", "critiques", "required_changes", "revised_plan"],
  properties: {
    approved: { type: "boolean" },
    critiques: { type: "array", items: { type: "string" } },
    required_changes: { type: "array", items: { type: "string" } },
    revised_plan: PLAN_JSON_SCHEMA
  }
};

function parseMaybeJsonString(value, label) {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;

  try {
    return JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Invalid JSON in ${label}. Error: ${err?.message || String(err)}`);
  }
}

function normalizeStringArray(value, label) {
  const parsed = parseMaybeJsonString(value, label);

  if (Array.isArray(parsed)) return parsed.map(v => String(v));
  if (parsed == null) return [];
  if (typeof parsed === "object") return Object.values(parsed).map(v => String(v));

  // If we only got a plain string, treat it as a single item.
  return [String(parsed)];
}

function normalizePlanShape(plan) {
  const safeTitle = (plan && typeof plan.title === "string" && plan.title.trim())
    ? plan.title.trim()
    : "Study Plan";

  const safeWeeks = Array.isArray(plan?.weeks)
    ? plan.weeks.map((week, idx) => ({
      week: Number.isFinite(Number(week?.week)) ? Number(week.week) : idx + 1,
      focus: typeof week?.focus === "string" ? week.focus : "",
      topics: normalizeStringArray(week?.topics, `weeks[${idx}].topics`),
      deliverables: normalizeStringArray(week?.deliverables, `weeks[${idx}].deliverables`),
      estimated_hours: Number.isFinite(Number(week?.estimated_hours))
        ? Number(week.estimated_hours)
        : 0
    }))
    : [];

  return {
    ...plan,
    title: safeTitle,
    assumptions: normalizeStringArray(plan?.assumptions, "assumptions"),
    risks_and_mitigations: normalizeStringArray(plan?.risks_and_mitigations, "risks_and_mitigations"),
    success_criteria: normalizeStringArray(plan?.success_criteria, "success_criteria"),
    weeks: safeWeeks
  };
}

// ===== API =====
app.post("/api/plan", async (req, res) => {
  try {
    if (!OPENROUTER_API_KEY) {
      return res.status(500).json({ error: "Server missing OPENROUTER_API_KEY" });
    }

    // Basic input normalization (UI already constrains types, but keep server safe)
    const request = {
      subject: String(req.body.subject || ""),
      goal: String(req.body.goal || ""),
      level: String(req.body.level || "beginner"),
      deadline_weeks: Math.max(1, Math.min(52, Number(req.body.deadline_weeks || 4))),
      hours_per_week: Math.max(1, Math.min(80, Number(req.body.hours_per_week || 6))),
      constraints: String(req.body.constraints || "")
    };

    const transcript = [];
    const diagnostics = { iterations: [] };

    let finalPlan = null;
    let mutableConstraints = request.constraints;

    // Collaboration loop:
    // Curriculum proposes → Time agent adjusts → Critic approves/revises → Hard-check validates
    // Up to 3 rounds total (initial + 2 revisions)
    for (let round = 1; round <= 3; round++) {
      const reqForRound = { ...request, constraints: mutableConstraints };
      const responseHealing = [{ id: "response-healing" }];

      // 1) Curriculum Agent
      const planResponse = await callJsonAgent({
        apiKey: OPENROUTER_API_KEY,
        model: OPENROUTER_MODEL,
        messages: curriculumMessages(reqForRound),
        responseFormat: {
          type: "json_schema",
          json_schema: { name: "study_plan", strict: true, schema: PLAN_JSON_SCHEMA }
        },
        plugins: responseHealing,
        temperature: 0.4,
        maxTokens: OPENROUTER_MAX_TOKENS,
        timeoutMs: OPENROUTER_TIMEOUT_MS,
        appTitle: APP_TITLE,
        appUrl: APP_URL
      });
      transcript.push({ agent: "Curriculum Agent", round, content: planResponse.raw });

      let planObj = normalizePlanShape(parseMaybeJsonString(planResponse.parsed, "plan"));
      let plan;
      try {
        plan = validatePlanShape(planObj);
      } catch (err) {
        const repair = await repairToSchema({
          apiKey: OPENROUTER_API_KEY,
          model: OPENROUTER_MODEL,
          responseFormat: {
            type: "json_schema",
            json_schema: { name: "study_plan", strict: true, schema: PLAN_JSON_SCHEMA }
          },
          plugins: responseHealing,
          schemaHint: PLAN_SCHEMA_HINT,
          value: planObj,
          errors: err?.issues || err?.message || String(err),
          maxTokens: Math.max(512, Math.floor(OPENROUTER_MAX_TOKENS * 0.9)),
          timeoutMs: OPENROUTER_TIMEOUT_MS,
          appTitle: APP_TITLE,
          appUrl: APP_URL
        });
        transcript.push({ agent: "Repair Agent", round, content: repair.raw });
        planObj = normalizePlanShape(parseMaybeJsonString(repair.parsed, "plan-repaired"));
        plan = validatePlanShape(planObj);
      }

      // 2) Time Estimation Agent
      const timeResponse = await callJsonAgent({
        apiKey: OPENROUTER_API_KEY,
        model: OPENROUTER_MODEL,
        messages: timeEstimationMessages(reqForRound, plan),
        responseFormat: {
          type: "json_schema",
          json_schema: { name: "time_report", strict: true, schema: TIME_JSON_SCHEMA }
        },
        plugins: responseHealing,
        temperature: 0.2,
        maxTokens: OPENROUTER_MAX_TOKENS,
        timeoutMs: OPENROUTER_TIMEOUT_MS,
        appTitle: APP_TITLE,
        appUrl: APP_URL
      });
      transcript.push({ agent: "Time Estimation Agent", round, content: timeResponse.raw });

      let timeObj = timeResponse.parsed;
      timeObj.adjusted_plan = normalizePlanShape(
        parseMaybeJsonString(timeObj.adjusted_plan, "adjusted_plan")
      );
      let timeReport;
      try {
        timeReport = validateTimeReport(timeObj);
      } catch (err) {
        const repair = await repairToSchema({
          apiKey: OPENROUTER_API_KEY,
          model: OPENROUTER_MODEL,
          responseFormat: {
            type: "json_schema",
            json_schema: { name: "time_report", strict: true, schema: TIME_JSON_SCHEMA }
          },
          plugins: responseHealing,
          schemaHint: TIME_SCHEMA_HINT,
          value: timeObj,
          errors: err?.issues || err?.message || String(err),
          maxTokens: Math.max(512, Math.floor(OPENROUTER_MAX_TOKENS * 0.9)),
          timeoutMs: OPENROUTER_TIMEOUT_MS,
          appTitle: APP_TITLE,
          appUrl: APP_URL
        });
        transcript.push({ agent: "Repair Agent", round, content: repair.raw });
        timeObj = repair.parsed;
        timeObj.adjusted_plan = normalizePlanShape(
          parseMaybeJsonString(timeObj.adjusted_plan, "adjusted_plan-repaired")
        );
        timeReport = validateTimeReport(timeObj);
      }
      const adjustedPlan = timeReport.adjusted_plan;

      // 3) Critic Agent
      const critResponse = await callJsonAgent({
        apiKey: OPENROUTER_API_KEY,
        model: OPENROUTER_MODEL,
        messages: criticMessages(reqForRound, adjustedPlan, timeReport),
        responseFormat: {
          type: "json_schema",
          json_schema: { name: "critic_report", strict: true, schema: CRITIC_JSON_SCHEMA }
        },
        plugins: responseHealing,
        temperature: 0.3,
        maxTokens: OPENROUTER_MAX_TOKENS,
        timeoutMs: OPENROUTER_TIMEOUT_MS,
        appTitle: APP_TITLE,
        appUrl: APP_URL
      });
      transcript.push({ agent: "Critic Agent", round, content: critResponse.raw });

      let critObj = critResponse.parsed;
      critObj.revised_plan = normalizePlanShape(
        parseMaybeJsonString(critObj.revised_plan, "revised_plan")
      );
      let critic;
      try {
        critic = validateCritic(critObj);
      } catch (err) {
        const repair = await repairToSchema({
          apiKey: OPENROUTER_API_KEY,
          model: OPENROUTER_MODEL,
          responseFormat: {
            type: "json_schema",
            json_schema: { name: "critic_report", strict: true, schema: CRITIC_JSON_SCHEMA }
          },
          plugins: responseHealing,
          schemaHint: CRITIC_SCHEMA_HINT,
          value: critObj,
          errors: err?.issues || err?.message || String(err),
          maxTokens: Math.max(512, Math.floor(OPENROUTER_MAX_TOKENS * 0.9)),
          timeoutMs: OPENROUTER_TIMEOUT_MS,
          appTitle: APP_TITLE,
          appUrl: APP_URL
        });
        transcript.push({ agent: "Repair Agent", round, content: repair.raw });
        critObj = repair.parsed;
        critObj.revised_plan = normalizePlanShape(
          parseMaybeJsonString(critObj.revised_plan, "revised_plan-repaired")
        );
        critic = validateCritic(critObj);
      }
      const revisedPlan = critic.revised_plan;

      // 4) Hard validation (non-LLM guardrails)
      const hard = hardValidate(reqForRound, revisedPlan);

      diagnostics.iterations.push({
        round,
        time_feasible: timeReport.feasible,
        critic_approved: critic.approved,
        hard_ok: hard.ok,
        hard_issues: hard.issues,
        time_issues: timeReport.issues,
        critic_critiques: critic.critiques
      });

      if (critic.approved && hard.ok) {
        finalPlan = revisedPlan;
        break;
      }

      // Feed required changes into next round
      const required = (critic.required_changes && critic.required_changes.length)
        ? critic.required_changes.join("\n")
        : "(No specific required_changes returned; tighten scope and add buffers)";
      mutableConstraints = `${reqForRound.constraints || ""}\nREQUIRED CHANGES:\n${required}`.trim();
    }

    if (!finalPlan) {
      return res.status(502).json({ error: "Failed to produce a validated plan. Try again." });
    }

    const totalHours = computeTotalHours(finalPlan);

    res.json({
      validated_plan: { ...finalPlan, total_estimated_hours: totalHours },
      agent_transcript: transcript,
      diagnostics
    });
  } catch (err) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

app.listen(PORT, () => {
  console.log(`StudyPlan Multi-Agent (Node) running at ${APP_URL}`);
});
