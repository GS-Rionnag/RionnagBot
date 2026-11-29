# Setup

Ten skills were copied from their official repositories into .agents/skills using the Codex skill-installer download helper and its project destination. The Codex-specific Impeccable build was used. No global skill or frontend package was installed. The files have valid SKILL.md front matter and unique names. The current session's skill catalog is fixed at startup, so actual discovery must be confirmed after starting a fresh Codex session using /skills; do not treat the filesystem check as proof of runtime discovery.

| Skill | Use |
| --- | --- |
| frontend-app-builder | Visual concepts and implementation for a redesign |
| impeccable | Design critique, shaping and polish; see executable caution below |
| ui-ux-pro-max | Research interaction and design guidance using its local data |
| shadcn | Work with shadcn components if selected |
| playwright-interactive | Persistent Playwright browser work, if its prerequisites are available |
| frontend-design | Develop a distinctive visual direction |
| vercel-react-best-practices | React implementation and performance review |
| web-design-guidelines | UI and accessibility review |
| svelte-code-writer | Svelte documentation and analysis |
| svelte-core-bestpractices | Svelte code and reactivity guidance |

Official sources and observed HEADs at download time (download helper used the default branch; these are observations, not cryptographically pinned installs): openai/plugins 981b02c0c44058b595f3b4180002c3ae3c806d40; pbakaus/impeccable 89dd7ea1627fa5a68fc528212293fa9e46ee8972; nextlevelbuilder/ui-ux-pro-max-skill 968fb3156775cd86f2b2be8652fa25971b9ecacd; shadcn-ui/ui 0e5b2e621a9ee4cf6a604bbe6c5c0d5b70561eb4; openai/skills 49f948faa9258a0c61caceaf225e179651397431; anthropics/skills e4bb5d960d87126ff3b3a8af1a104b7db67560ba; vercel-labs/agent-skills 5a37a6329fbad3666c3207392a6a7c0110e92efb; sveltejs/ai-tools 5c3ad9bac30f332e3e539d0a36a2c7822c44def2.

Review consisted of inspecting skill entry points, inventorying supporting files and scanning for suspicious instructions, network access and execution. It was not a complete audit of every bundled script or binary. Impeccable's launcher downloads and executes an engine into a user cache; its optional live Apply can run an agent with approval and sandbox checks disabled. Neither was run or configured here. Do not enable that fallback; consult upstream documentation and use IMPECCABLE_LIVE_COPY_AGENT=chat or off if live mode is later approved. Its optional project hook was not installed; Codex requires explicit /hooks approval if installed later.

Playwright Interactive requires js_repl; it is not exposed in this session. Enable it only through the user's Codex configuration if desired; otherwise use the in-app browser as AGENTS.md requires. The Svelte skill offers the official @sveltejs/mcp CLI via npx; it was not downloaded or run. No Svelte MCP server was configured. shadcn's CLI and MCP server require a shadcn project setup; defer them until the library is selected. No components.json was created. These executables and network downloads require review before use. No external skills were run during setup.

Upstream installation guidance: https://github.com/openai/plugins/tree/main/plugins/build-web-apps ; https://github.com/pbakaus/impeccable ; https://github.com/nextlevelbuilder/ui-ux-pro-max-skill ; https://ui.shadcn.com/docs/skills ; https://github.com/openai/skills ; https://github.com/anthropics/skills ; https://github.com/vercel-labs/agent-skills ; https://svelte.dev/docs/ai/overview .
