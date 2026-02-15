# StudyPlan Multi-Agent (Node)

A multi-agent AI system (Curriculum Agent → Time Estimation Agent → Critic Agent) that generates realistic study plans, validates feasibility, and flags unrealistic parts — with a web UI.

## Prereqs
- Node.js 18+

## Quick Start (Local, Free via Ollama)
1. Install Ollama: https://ollama.com/download
2. Pull a model (example):
```bash
ollama pull llama3.1
```
3. Install deps and run:
```bash
npm i
cp .env.example .env   # Windows: copy .env.example .env
npm run dev
```
Open: http://localhost:3000

## OpenRouter (Cloud API)
If you want to use OpenRouter instead of local Ollama:

1. Create an API key: https://openrouter.ai
2. In `.env`, set:
```
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=your_key_here
OPENROUTER_MODEL=openai/gpt-5.2-codex
```
3. Run:
```bash
npm run dev
```

## Configuration (.env)
```dotenv
# Provider selection
LLM_PROVIDER=ollama           # ollama | openrouter
LLM_BASE_URL=http://localhost:11434/api/chat

# Model selection
OPENROUTER_MODEL=llama3.1

# OpenRouter only
OPENROUTER_API_KEY=your_key_here
OPENROUTER_MAX_TOKENS=650

# App
APP_TITLE=StudyPlan Multi-Agent (Node)
APP_URL=http://localhost:3000
PORT=3000
OPENROUTER_TIMEOUT_MS=60000
```

## How It Works
1. **Curriculum Agent** proposes a plan.
2. **Time Estimation Agent** validates and adjusts feasibility.
3. **Critic Agent** reviews realism and requests changes.
4. The server validates the plan and returns a final version.

## Troubleshooting
- If the UI says “Generating...” forever, check the server terminal for errors.
- For OpenRouter 402 errors, lower `OPENROUTER_MAX_TOKENS` or add credits.
- For Ollama errors, make sure Ollama is running and the model is pulled.
