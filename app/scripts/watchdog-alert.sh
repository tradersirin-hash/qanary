# Opens an alert issue for a watchdog status other than "alive". Called by .github/workflows/watchdog.yml with
# CLUSTER, LABEL, STATUS, CANARY, BALANCE, BASELINE, CHECK, TX, ERROR, SIGNED_TX, HISTORY, DETAIL, RUN and RUNBOOK (plus
# GH_TOKEN and GH_REPO) in the environment. It also runs after a check step that failed, when that step still reported
# a status: "unreadable" always fails the check step.
# Each cluster has its own label, so an open alert for one cluster never holds back a new one for the other. Within a
# cluster, an open alert holds back only a new one with the same status: a different status, such as tripped after
# drained, opens its own issue.
set -eo pipefail

TITLE="Canary watchdog ($CLUSTER): $STATUS"
export TITLE
gh label create "$LABEL" --color FFD23F --description "Canary watchdog alerts" --force
# A plain assignment, so that set -e fails the step when the list cannot be read: inside the test below, a failed
# list would read as an open issue and drop the alert.
open=$(gh issue list --label "$LABEL" --state open --json title --jq '[.[] | select(.title == env.TITLE)] | length')
if [ "$open" != "0" ]; then
  echo "An open issue titled \"$TITLE\" already exists, so no new one is opened."
  exit 0
fi
case "$STATUS" in
  tripped) summary="The $CLUSTER canary is tripped. Every $CLUSTER vault's classical path is closed." ;;
  # A drained run with DETAIL set sent check_honeypot (or tried to) but could not read the flag afterwards.
  drained)
    by_hand="run app/scripts/watchdog.mjs with CLUSTER=$CLUSTER and a funded WATCHDOG_KEYPAIR."
    if [ -z "$DETAIL" ]; then
      summary="The $CLUSTER honeypot fell below its baseline, but the watchdog could not trip the canary: $ERROR. Anyone can send check_honeypot: $by_hand"
    elif [ -n "$TX" ]; then
      summary="The $CLUSTER honeypot fell below its baseline. The watchdog sent check_honeypot ($TX) but could not read the canary afterwards, so this run cannot say whether the flag tripped: $DETAIL. Read the flag on two sources, as the runbook says; if it is still untripped, anyone can send check_honeypot: $by_hand"
    else
      summary="The $CLUSTER honeypot fell below its baseline, and the watchdog's check_honeypot failed: $ERROR. It could not read the canary afterwards either, so this run cannot say whether the flag tripped: $DETAIL. Anyone can send check_honeypot: $by_hand"
    fi ;;
  signed) summary="The $CLUSTER canary key signed transaction $SIGNED_TX, so someone can sign with it: treat Ed25519 keys as broken. The honeypot is not below its baseline, so check_honeypot cannot trip the canary, and the program cannot take a signature as proof yet: the on-chain flag stays untripped." ;;
  history_gap) summary="The watchdog could not read every transaction that mentioned the $CLUSTER canary key in its lookback window ($HISTORY), so one the key signed could be hidden among them. The honeypot and the flag were checked as usual. Read the key's full history for that window by hand." ;;
  unreadable) summary="The watchdog could not read the $CLUSTER canary, so this run cannot say whether it is tripped, drained or signed: $DETAIL.${ERROR:+ Its check_honeypot failed too: $ERROR.} The run is marked failed. Read the flag and the honeypot by hand on two sources, as the runbook says, until a run reads them again." ;;
  missing) summary="The $CLUSTER canary account is not there: the RPC answered, but with no account at its address, an account the Bounty program does not own, or data too short to decode. Check the cluster and the program, as the runbook says." ;;
  *) summary="The $CLUSTER canary watchdog reported status $STATUS." ;;
esac
# "missing" and an "unreadable" that stopped at the first read carry no balance.
honeypot="${BALANCE:+$BALANCE lamports (baseline $BASELINE)}"
case "$CHECK" in
  drop) check="drop (the honeypot was below its baseline)" ;;
  surplus) check="surplus (the honeypot was above its baseline)" ;;
  forced) check="forced (nothing had changed)" ;;
  *) check="none" ;;
esac
# A run that read no history (it stopped first, or the read failed) cannot say "none found".
case "$HISTORY" in
  '') signed="not checked (this run read no history)" ;;
  'not read'*) signed="not checked (history $HISTORY)" ;;
  *) signed="${SIGNED_TX:-none found} ($HISTORY)" ;;
esac
body=$(printf '%s\n\n- Cluster: %s\n- Canary: %s\n- Honeypot: %s\n- Watchdog check: %s\n- Watchdog transaction: %s\n- Signed by the canary key: %s\n- Run: %s\n- Runbook: %s\n' \
  "$summary" "$CLUSTER" "$CANARY" "${honeypot:-not read}" "$check" "${TX:-none}" "$signed" "$RUN" "$RUNBOOK")
gh issue create --label "$LABEL" --title "$TITLE" --body "$body"
