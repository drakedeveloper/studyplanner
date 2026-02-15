export async function openRouterChat({
  apiKey,
  model,
  messages,
  responseFormat,
  plugins,
  temperature = 0.4,
  maxTokens = 1400,
  timeoutMs = 60000,
  appTitle = "StudyPlan Multi-Agent (Node)",
  appUrl = "http://localhost:3000",
  provider = "openrouter",
  baseUrl
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (provider === "ollama") {
      const url = baseUrl || "http://localhost:11434/api/chat";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          options: {
            temperature,
            num_predict: maxTokens
          }
        }),
        signal: controller.signal
      });

      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Ollama error ${res.status}: ${txt}`);
      }

      const data = await res.json();
      return data?.message?.content ?? "";
    }

    const url = baseUrl || "https://openrouter.ai/api/v1/chat/completions";
    const body = {
      model,
      messages,
      temperature,
      max_tokens: maxTokens
    };

    if (responseFormat) body.response_format = responseFormat;
    if (plugins && plugins.length) body.plugins = plugins;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": appUrl,
        "X-Title": appTitle
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OpenRouter error ${res.status}: ${txt}`);
    }

    const data = await res.json();
    return data?.choices?.[0]?.message?.content ?? "";
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`LLM request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
