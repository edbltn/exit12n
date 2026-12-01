# The votes API (40-vote-on-proposals, with step 60's routes) for Cloud Run. Built from the context
# 20-deploy-the-api.sh stages: this file at its root, the API's Python files in their numbered folders.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
COPY --from=ghcr.io/astral-sh/uv:0.8.14@sha256:f3660c56d5b08d6c516360981bedc439f499b9bf37f46a216018da3777a74011 /uv /bin/uv
WORKDIR /app
COPY requirements.txt .
RUN uv pip install --system --no-cache -r requirements.txt
COPY 00-set-up/05-find-numbered-modules.py 00-set-up/
COPY 40-vote-on-proposals 40-vote-on-proposals
# the voice indexes POST /api/decide/place walks (65-speak-to-the-map/data/[<area>/]voice-index.json)
COPY 65-speak-to-the-map 65-speak-to-the-map
# every area's own types, which the voice index of kinds (40-vote-on-proposals/58) reads beside the catalogue
COPY 10-fetch-the-ground 10-fetch-the-ground
# The numbered-module import hook, as 00-start-everything.sh installs it in the venv: `import serve_the_votes`
# finds 40-vote-on-proposals/50-serve-the-votes.py.
RUN echo "import runpy; runpy.run_path('/app/00-set-up/05-find-numbered-modules.py')" \
      > "$(python -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')/purpose-tree-numbered-modules.pth"
ENV PYTHONPATH=/app/40-vote-on-proposals PYTHONUNBUFFERED=1
# The start: these files as they are, or, when the revision names a bundle (the fast lane), newer ones fetched, checked
# against the hash the revision names, and run in their place (25-start-the-api.py; it runs uvicorn behind Cloud Run's
# front end, its WebSockets on the websockets library).
COPY 25-start-the-api.py /app/start-the-api.py
CMD ["python", "/app/start-the-api.py"]
