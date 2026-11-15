# The votes API (40-vote-on-proposals, with step 60's routes) for Cloud Run. Built from the context
# 20-deploy-the-api.sh stages: this file at its root, the API's Python files in their numbered folders.
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.8.14 /uv /bin/uv
WORKDIR /app
COPY requirements.txt .
RUN uv pip install --system --no-cache -r requirements.txt
COPY 00-set-up/05-find-numbered-modules.py 00-set-up/
COPY 40-vote-on-proposals 40-vote-on-proposals
COPY 60-describe-hotspots 60-describe-hotspots
# the voice indexes POST /api/decide/place walks (65-speak-to-the-map/data/[<area>/]voice-index.json)
COPY 65-speak-to-the-map 65-speak-to-the-map
# The numbered-module import hook, as 00-start-everything.sh installs it in the venv: `import serve_the_votes`
# finds 40-vote-on-proposals/50-serve-the-votes.py.
RUN echo "import runpy; runpy.run_path('/app/00-set-up/05-find-numbered-modules.py')" \
      > "$(python -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')/purpose-tree-numbered-modules.pth"
ENV PYTHONPATH=/app/40-vote-on-proposals:/app/60-describe-hotspots PYTHONUNBUFFERED=1
# Behind Cloud Run's front end: trust its X-Forwarded-For so the ip hash sees the participant, not the proxy. The live
# socket (/api/live) runs on the websockets library, named so a missing one fails at start rather than refusing upgrades.
CMD exec uvicorn serve_the_votes:app --host 0.0.0.0 --port "${PORT:-8080}" --proxy-headers --forwarded-allow-ips='*' --ws websockets
