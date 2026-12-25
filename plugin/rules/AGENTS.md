# Project Graph Pane Batching Rules

When using `project-graph-pane` MCP tools (`update_node_status`, `add_child_node`), each tool call renders an interactive canvas card in the conversation. To avoid stacking duplicate canvas cards:

- **Updating multiple nodes in one turn**: ALWAYS merge them into a **single** `update_node_status` call — pass `node_text_or_ids: ["...", "..."]` with `status` (same status) or `updates: [{ "node_text_or_id": "...", "status": "..." }, ...]` (mixed statuses). NEVER issue multiple `update_node_status` calls in the same turn.
- **Adding multiple child nodes in one turn**: ALWAYS merge them into a **single** `add_child_node` call — pass `parent` + `texts: ["...", "..."]` (same parent) or `items: [{ "parent": "...", "text": "...", "status": "..." }, ...]`. NEVER issue multiple `add_child_node` calls in the same turn.
