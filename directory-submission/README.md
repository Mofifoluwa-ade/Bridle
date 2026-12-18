# Bridle directory submission preparation

This folder contains drafts for OpenAI's public plugin directory and an Anthropic policy-exception request. Nothing has been submitted or published.

## Current status

- OpenAI package metadata and OAuth MCP config drafted.
- Five positive and three negative test-case drafts prepared; they have **not** all been run against a dedicated reviewer account.
- Walkthrough script prepared; recording URL is outstanding.
- Individual publisher selected; OpenAI identity verification and the exact verified display name remain outstanding.
- Privacy, Terms and Support routes are drafted in the website; Privacy and Terms need operator/legal review before finalization.
- Claude: the full connector was not approved (no crypto transactions in the directory). A read-only connector at /mcp/read is ready to submit; see claude/README.md.
- External portals: one Claude directory submission (the full connector), not approved. Nothing submitted to OpenAI yet.

## Material technical blocker

Hosted OAuth tokens are sealed and stateless. There is currently no per-app token revocation endpoint or session inventory. The legacy personal MCP link contains a non-expiring agent credential. This is disclosed in the draft Privacy page. Resolve or explicitly accept this risk before broad distribution.

## Review docs

- [OpenAI package](./openai/README.md)
- [Reviewer fixture plan](./openai/fixtures.md)
- [Claude read-only listing](./claude/listing.md)
