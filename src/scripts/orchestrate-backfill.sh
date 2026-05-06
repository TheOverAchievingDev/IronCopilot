#!/usr/bin/env bash
# Orchestrate the page-image backfill by calling the server-side admin endpoint
# once per candidate document. Sequential to avoid pegging the single Railway
# worker — each call takes ~2-4 minutes for a typical service manual.
#
# Usage: bash orchestrate-backfill.sh
set -u

BASE="https://ironcopilot-mcp-production.up.railway.app"
KEY="imcp_cafdefbac99cc26de725540ffcbad16aecf28cb9263d2e427898c03db9bd7293"

echo "Fetching candidates..."
CANDIDATES=$(curl -s "$BASE/api/v1/admin/backfill-pages/candidates" \
  -H "Authorization: Bearer $KEY" | python -c "
import json, sys
d = json.load(sys.stdin)
for c in d['data']['candidates']:
    print(f\"{c['id']}|{c['title'][:60]}\")
")

TOTAL=$(echo "$CANDIDATES" | wc -l | tr -d ' ')
echo "Found $TOTAL candidate(s)"
echo

i=0
SUCCEEDED=0
SKIPPED=0
FAILED=0
START=$(date +%s)

while IFS='|' read -r ID TITLE; do
  [ -z "$ID" ] && continue
  i=$((i+1))
  echo "[$i/$TOTAL] $TITLE ($ID)"

  T0=$(date +%s)
  RESP=$(curl -s -X POST "$BASE/api/v1/admin/backfill-document" \
    -H "Authorization: Bearer $KEY" \
    -H "Content-Type: application/json" \
    --max-time 600 \
    -d "{\"document_id\":\"$ID\"}")
  T1=$(date +%s)
  ELAPSED=$((T1-T0))

  SUCCESS=$(echo "$RESP" | python -c "import json,sys; d=json.load(sys.stdin); print(d.get('success'))" 2>/dev/null)
  if [ "$SUCCESS" = "True" ]; then
    INFO=$(echo "$RESP" | python -c "
import json,sys
d=json.load(sys.stdin)['data']
if d.get('skipped'):
    print(f\"SKIPPED: {d['skipped']}\")
else:
    print(f\"OK: {d.get('pages',0)} pages | hash {d.get('contentHash','')}\")
")
    if [[ "$INFO" == SKIPPED* ]]; then
      SKIPPED=$((SKIPPED+1))
    else
      SUCCEEDED=$((SUCCEEDED+1))
    fi
    echo "  $INFO (${ELAPSED}s)"
  else
    FAILED=$((FAILED+1))
    ERR=$(echo "$RESP" | python -c "import json,sys; print(json.load(sys.stdin).get('error','?'))" 2>/dev/null)
    echo "  FAILED: $ERR (${ELAPSED}s)"
  fi
  echo
done <<< "$CANDIDATES"

END=$(date +%s)
TOTAL_MIN=$(( (END - START) / 60 ))
echo "=========================================="
echo "Backfill done in ${TOTAL_MIN}m: $SUCCEEDED ok | $SKIPPED skipped | $FAILED failed"
