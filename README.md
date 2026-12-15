# SocialPrune

SocialPrune lets you go through old X posts and Instagram comments on your own computer

Not affiliated with X Corp. or Meta

## Try it without your account

Look for `demo_quokka` in the [expected import result](fixtures/synthetic/demo/x/expected.json). Thats the made-up account in the sample export

Use Node.js 24.15 or newer and pnpm 10.33.0 on Windows. Open PowerShell in a fresh checkout with no `socialprune-demo` folder next to it

Run the local CLI since `npx` could pick up somebody else's package. The install also sets up a Git hook to catch export data before a commit

```powershell
pnpm install --frozen-lockfile
pnpm -s socialprune import ./fixtures/synthetic/demo/x --workspace ../socialprune-demo --dry-run
```

Look for `Would import 300 entries, 300 new, 0 conflicts.` The preview doesnt save a workspace

For the [next steps](AGENTS.md#commands), keep your own export and workspace outside the repo

## Before you use your export

You can keep a post, leave it for later or mark it. Marking it doesnt delete it

You cant undo a deletion on the platform. Make a backup first and keep media separately

A remote model gets the text you send it. Browser actions contact X or Instagram and can get your account suspended. You can review the export without either

## Contributing

Use [generated examples](fixtures/synthetic/demo/) in bug reports and pull requests. Never attach your export. [Apache 2.0](LICENSE)
