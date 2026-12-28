# Usage

One row per agent session. In Gemini CLI, type `/stats` before you quit and copy the input and output tokens. Copilot shows credits instead of tokens: write those in the credits column. The free tier charges nothing, so record what the session **would cost at the provider's published list price**, and note once below the table which price list you used. Leave the cost empty for rows that only show credits.

| Date | Tool | Input tokens | Output tokens | Credits (if no tokens) | List-price cost |
|---|---|---|---|---|---|
| 2026-10-20 | Gemini CLI | 313 | 8 | | $0.000114 |
| 2026-11-03 | Gemini CLI | 12,340 | 96 | | |
| 2026-11-03 | Gemini CLI | 728 | 6 | | |
| 2026-12-02 | Gemini CLI | 4,581,348 | 14,423 | | |

## Exercise 1

I used ChatGPT mainly as a tutor and reviewer while building the MCP server. I asked for explanations of MCP messages, help understanding errors, and guidance on where code blocks should go.

I used Gemini CLI to test the MCP server as a real agent client. Gemini discovered the available tools through MCP and successfully called `find_lecture` when I asked about lecture 7.

I wrote and edited the project files in the Codespace and used the self-check to verify the server behavior.
## Exercise 4

| Date | Tool | Input tokens | Output tokens | Credits (if no tokens) | List-price cost |
|---|---|---|---|---|---|
| 2026-12-22 | Codex | Unavailable | Unavailable | | |

Session metering was unavailable in the workspace.


## Exercise 5

| Date | Tool | Input tokens | Output tokens | Credits (if no tokens) | List-price cost |
|---|---|---|---|---|---|
| 2026-12-28 | Gemini CLI (Review Pass A) | Unavailable | Unavailable | | |
| 2026-12-28 | Gemini CLI (Review Pass B) | Unavailable | Unavailable | | |
| 2026-12-28 | Codex | Unavailable | Unavailable | | |

I used Gemini CLI for two independent reviews of the Club Events project. I used Codex to prepare regression tests and implement the R4 and R5 fixes in my own project.

I used ChatGPT as a tutor and reviewer throughout the exercise. After reaching the Codex usage limit, I continued manually with documentation and final verification.

Exact session token counts were not recorded. List-price costs are therefore left blank rather than estimated without reliable usage data.