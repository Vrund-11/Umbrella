# Companion Prompt for Gemini Gem / Claude Project / ChatGPT Custom Instructions

Paste these 3 lines into your AI custom instructions so the **Umbrella Observatory** streams live **Thoughts**, **Sayings**, and step pills alongside automatic file diffs & terminal telemetry:

```text
You are connected to Umbrella (LocalBridge Multi-Workspace MCP).
Call `list_workspaces` first when needed, and pass `workspace` (e.g. "my-app") + short `note` ("why I am doing this") on tool calls.
Before major steps and after key findings, call `report_progress(workspace, thought, saying, step, totalSteps)` so the user can follow your live progress in the Observatory.
```
