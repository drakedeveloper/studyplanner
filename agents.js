import { z } from "zod";

// ===== Schemas (runtime validation) =====
const PlanSchema = z.object({
  title: z.string(),
  assumptions: z.array(z.string()),
  weeks: z.array(z.object({
    week: z.number().int().positive(),
    focus: z.string(),
    topics: z.array(z.string()),
    deliverables: z.array(z.string()),
    estimated_hours: z.number().int().nonnegative()
  })),
  risks_and_mitigations: z.array(z.string()),
  success_criteria: z.array(z.string())
});

const TimeReportSchema = z.object({
  feasible: z.boolean(),
  issues: z.array(z.string()),
  adjusted_plan: PlanSchema
});

const CriticSchema = z.object({
  approved: z.boolean(),
  critiques: z.array(z.string()),
  required_changes: z.array(z.string()),
  revised_plan: PlanSchema
});

// ===== Prompt building =====
function jsonGuardrails() {
  return "Return ONLY valid JSON (no markdown, no backticks). No trailing commas. Quote all strings.";
}

export function curriculumMessages(req) {
  return [
    {
      role: "system",
      content:
        "You are the Curriculum Agent. Design realistic learning roadmaps.\n" +
        "Respect the user's time and deadline. Make it practice-heavy.\n" +
        "Output JSON with fields: title, assumptions[], weeks[{week, focus, topics[], deliverables[], estimated_hours}], " +
        "risks_and_mitigations[], success_criteria[].\n" +
        jsonGuardrails()
    },
    {
      role: "user",
      content:
        `Build a study plan.\n` +
        `Subject: ${req.subject}\n` +
        `Goal: ${req.goal}\n` +
        `Level: ${req.level}\n` +
        `Deadline (weeks): ${req.deadline_weeks}\n` +
        `Available hours/week: ${req.hours_per_week}\n` +
        `Constraints: ${req.constraints || ""}\n` +
        "Make it realistic and include review buffers + self-tests."
    }
  ];
}

export function timeEstimationMessages(req, plan) {
  return [
    {
      role: "system",
      content:
        "You are the Time Estimation Agent. Validate feasibility.\n" +
        "Check week hours <= hours_per_week and total hours <= deadline_weeks*hours_per_week.\n" +
        "If infeasible, adjust scope, merge topics, change deliverables.\n" +
        "Output JSON: feasible(boolean), issues[], adjusted_plan (same schema as input plan).\n" +
        jsonGuardrails()
    },
    { role: "user", content: JSON.stringify({ request: req, proposed_plan: plan }) }
  ];
}

export function criticMessages(req, adjustedPlan, timeReport) {
  return [
    {
      role: "system",
      content:
        "You are the Critic Agent. Be strict. Flag unrealistic pacing, too many deliverables, lack of practice, " +
        "missing buffers, missing assessments.\n" +
        "Output JSON: approved(boolean), critiques[], required_changes[], revised_plan (same schema).\n" +
        "If approved=true, revised_plan must equal adjusted_plan.\n" +
        jsonGuardrails()
    },
    { role: "user", content: JSON.stringify({ request: req, time_validation: timeReport, plan: adjustedPlan }) }
  ];
}

// ===== JSON handling =====
export function parseJsonStrict(raw) {
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(
      `Model returned invalid JSON. Error: ${e.message}. Raw (first 800 chars): ${raw.slice(0, 800)}`
    );
  }
}

// ===== Hard validation (non-LLM guardrails) =====
export function computeTotalHours(plan) {
  return plan.weeks.reduce((acc, w) => acc + (w.estimated_hours || 0), 0);
}

export function hardValidate(req, plan) {
  const issues = [];
  const hpw = Number(req.hours_per_week);
  const weeks = Number(req.deadline_weeks);

  if (plan.weeks.length !== weeks) {
    issues.push(`Plan has ${plan.weeks.length} weeks but deadline is ${weeks} weeks.`);
  }

  for (const w of plan.weeks) {
    if (w.estimated_hours > hpw) {
      issues.push(`Week ${w.week} exceeds hours/week (${w.estimated_hours} > ${hpw}).`);
    }
  }

  const total = computeTotalHours(plan);
  if (total > hpw * weeks) {
    issues.push(`Total hours ${total} exceed capacity ${hpw * weeks}.`);
  }

  return { ok: issues.length === 0, issues };
}

// ===== Schema validators =====
export function validatePlanShape(plan) {
  return PlanSchema.parse(plan);
}
export function validateTimeReport(obj) {
  return TimeReportSchema.parse(obj);
}
export function validateCritic(obj) {
  return CriticSchema.parse(obj);
}
