# 궁궐 관람객 데이터 Agent

A Korean data-grounded LLM Agent for the 2025 Royal Palace visitor dataset.

- The chat agent selects `visitor_stats` for calculations and `search_documents` for date-level evidence.
- The Data Detective mode creates a three-clue quiz from monthly visitor totals, then explains the answer from the source data.
- The OpenAI API key must be set as the server-side `OPENAI_API_KEY` environment variable. Never put it in browser code or the public repository.

## Deploy

Deploy this project with Vercel. Add `OPENAI_API_KEY` to the project's Production environment variables, then redeploy. The app uses Vercel Functions in `api/agent.js` and reads the source CSV from `data/visitors.csv`.

Source: Korea Heritage Service, Royal Palaces and Tombs Center, 2025 visitor statistics via the Public Data Portal.
