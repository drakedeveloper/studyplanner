const $ = (id) => document.getElementById(id);

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderPlan(plan) {
  const weeksHtml = plan.weeks.map(w => `
    <div class="week">
      <div>
        <span class="badge">Week ${w.week}</span>
        <span class="badge">${w.estimated_hours}h</span>
      </div>
      <h3 style="margin:8px 0 6px;">${escapeHtml(w.focus)}</h3>
      <div class="small"><b>Topics:</b> ${w.topics.map(escapeHtml).join(", ")}</div>
      <div class="small" style="margin-top:6px;"><b>Deliverables:</b> ${w.deliverables.map(escapeHtml).join(", ")}</div>
    </div>
  `).join("");

  return `
    <div class="small">
      <span class="badge">${escapeHtml(plan.title)}</span>
      <span class="badge">Total: ${plan.total_estimated_hours}h</span>
    </div>

    <div style="margin-top:10px;">
      <div class="small"><b>Assumptions:</b></div>
      <ul>${plan.assumptions.map(a => `<li class="small">${escapeHtml(a)}</li>`).join("")}</ul>
    </div>

    <div style="margin-top:10px;">
      <div class="small"><b>Weeks:</b></div>
      ${weeksHtml}
    </div>

    <div style="margin-top:10px;">
      <div class="small"><b>Risks & mitigations:</b></div>
      <ul>${plan.risks_and_mitigations.map(r => `<li class="small">${escapeHtml(r)}</li>`).join("")}</ul>
    </div>

    <div style="margin-top:10px;">
      <div class="small"><b>Success criteria:</b></div>
      <ul>${plan.success_criteria.map(s => `<li class="small">${escapeHtml(s)}</li>`).join("")}</ul>
    </div>
  `;
}

function renderTranscript(items) {
  return items.map(m => `
    <div class="card" style="margin:12px 0;">
      <div class="small">
        <span class="badge">${escapeHtml(m.agent)}</span>
        <span class="badge">Round ${m.round}</span>
      </div>
      <pre>${escapeHtml(m.content)}</pre>
    </div>
  `).join("");
}

$("btn").addEventListener("click", async () => {
  $("btn").disabled = true;
  $("status").textContent = "Generating...";

  const payload = {
    subject: $("subject").value.trim(),
    goal: $("goal").value.trim(),
    level: $("level").value,
    deadline_weeks: Number($("deadline").value),
    hours_per_week: Number($("hpw").value),
    constraints: $("constraints").value.trim()
  };

  try {
    const res = await fetch("/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Unknown error");

    $("diag").textContent = JSON.stringify(data.diagnostics, null, 2);
    $("plan").innerHTML = renderPlan(data.validated_plan);
    $("transcript").innerHTML = renderTranscript(data.agent_transcript);
    $("status").textContent = "Done.";
  } catch (e) {
    $("status").textContent = `Error: ${e.message}`;
  } finally {
    $("btn").disabled = false;
  }
});
