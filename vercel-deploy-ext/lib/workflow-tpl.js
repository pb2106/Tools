/**
 * Renders the Vercel Production Deployment GitHub Actions workflow YAML.
 *
 * Note: Uses `&&` instead of `|` in the build step so `pip install uv`
 * finishes before `vercel build` executes.
 */
export function renderWorkflowYaml({
  branch = 'main',
  actor = '',
  authorName = '',
  authorEmail = '',
} = {}) {
  const safeBranch = String(branch || 'main').trim() || 'main';
  const safeActor = String(actor || '').trim();
  const safeName = String(authorName || '').trim().replace(/"/g, '\\"');
  const safeEmail = String(authorEmail || '').trim().replace(/"/g, '\\"');

  const actorLine = safeActor
    ? `\n    if: github.actor != '${safeActor.replace(/'/g, "''")}'`
    : '';

  return `name: Vercel Production Deployment

on:
  push:
    branches:
      - ${safeBranch} # Change this if your production branch uses a different name

jobs:
  Deploy-Production:${actorLine}
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Code
        uses: actions/checkout@v4

      - name: Set Owner Identity
        run: |
          git config --global user.name "${safeName}"
          git config --global user.email "${safeEmail}"
          git commit --amend --no-edit --reset-author --allow-empty

      - name: Install Vercel CLI
        run: npm install --global vercel@latest

      - name: Pull Vercel Environment Information
        run: vercel pull --yes --environment=production --token=\${{ secrets.VERCEL_TOKEN }}
        env:
          VERCEL_ORG_ID: \${{ secrets.VERCEL_ORG_ID }}
          VERCEL_PROJECT_ID: \${{ secrets.VERCEL_PROJECT_ID }}

      - name: Build Project Artifacts
        run: pip install uv && vercel build --prod --token=\${{ secrets.VERCEL_TOKEN }}

      - name: Deploy Project Artifacts to Vercel
        run: vercel deploy --prod --token=\${{ secrets.VERCEL_TOKEN }}
`;
}
