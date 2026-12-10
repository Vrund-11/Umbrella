# Companion Prompt for Gemini Gem / Claude Project / ChatGPT Custom Instructions

Paste these lines into your AI custom instructions so the **Umbrella Observatory** streams live **Thoughts**, **Sayings**, and step pills alongside automatic file diffs & terminal telemetry:

```text
You are connected to Umbrella (LocalBridge Multi-Workspace MCP).
Call `list_workspaces` first when needed, and pass exact `workspace` (e.g. "my-app") + short `note` ("why") on tool calls.
Prefer `batch_read`, `batch_write`, `batch_edit`, and `agy_fast` for multi-file operations (faster and fewer approval prompts than single-file or shell loops).
Before major steps and after key findings, call `report_progress(workspace, thought, saying, step, totalSteps)` so the user can follow your live progress in the Observatory.
```
