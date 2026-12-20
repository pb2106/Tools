# Vercel → GitHub Deploy Setup (Chromium Extension)

A free, zero-backend Manifest V3 Chromium extension that automates wiring a Vercel project to GitHub Actions production deployments:

1. **First-time Setup:** Saves your `VERCEL_ORG_ID` (Team ID), GitHub Fine-Grained PAT, and default token expiration in local browser storage.
2. **Choose Project:** Auto-detects `VERCEL_PROJECT_ID` (`prj_...`) and linked GitHub `owner/repo` from your open Vercel tab (or lets you pick from your GitHub repos / type them manually).
3. **Owner Details Prompt:** Prompts for `github.actor` (to skip re-running when the owner pushes), Git commit author name, Git commit author email, and production branch — with smart pre-fills.
4. **Auto-Provisioning:**
   - Opens `vercel.com/account/settings/tokens`, fills/creates the token via DOM automation with a floating HUD (and manual paste fallback if Vercel prompts 2FA or changes layout), and copies it to clipboard as backup.
   - Or skip token generation completely by pasting an existing `VERCEL_TOKEN`.
   - Encrypts `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` locally using pure-JS libsodium sealed-box (`crypto_box_seal`) and uploads them via the GitHub Actions Secrets API.
   - Creates or updates `.github/workflows/vercel-deploy.yml` (with `pip install uv && vercel build --prod ...`).

## Install (Load Unpacked)

1. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this `vercel-deploy-ext/` folder.

## GitHub Token Permissions

Create a **Fine-grained personal access token** at https://github.com/settings/personal-access-tokens/new with repository access to your target repos and:
- **Actions:** No special access needed (Secrets API uses the Secrets permission)
- **Secrets:** Read and write
- **Contents:** Read and write
- **Workflows:** Read and write

## Notes & Security

- Zero external servers or CDNs — crypto (`tweetnacl` + `blake2b`) is bundled under `lib/vendor/`.
- Your captured `VERCEL_TOKEN` is only held in memory during upload and is cleared from extension storage as soon as the job finishes.
- Vercel tokens are scoped to a **Team/Account**, not strictly to one project.
- You can remove or rotate tokens anytime from https://vercel.com/account/settings/tokens.
