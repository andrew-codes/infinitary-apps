# What the MCP sign-ins select

`src/core/integrations/providers/mcp/mcpSignIns.ts` holds the MCP binding's sign-ins, and only the binding, `mcpIntegration.ts` beside it, imports it.
An edit to it selects the tests the binding selects.
The tests that build the binding reach what it imports only through both files, one import past what the reach counts.
So a link in `scripts/unit-reach-links.ts` gives each module it imports, such as `ownApp.ts` and `src/core/secrets/httpBroker.ts`, those tests, and `tests/unit-reach.test.ts` holds it.
